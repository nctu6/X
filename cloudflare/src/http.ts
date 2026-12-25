import { loadSiteConfig, resolveBearerToken, type SiteConfig } from "./config";
import {
  cacheControl,
  chooseEncoding,
  ifNoneMatch,
  type Encoded,
} from "./encoding";
import { contentTypeFor, MEDIA_CACHE, mediaObjectKey } from "./images";
import { isHumanAgent, popularityBody, recordView } from "./pageviews";
import { renderFragment, renderHealth, renderPage, renderTabJson } from "./render";
import { prepareTab, type Runtime } from "./store";

const HTML = "text/html; charset=utf-8";
const JSON_TYPE = "application/json; charset=utf-8";
const POPULARITY_CACHE = "public, max-age=3600";
const UNKNOWN_TAB = "{\"error\":\"unknown tab\"}";
const CSP =
  "default-src 'none'; connect-src 'self'; img-src 'self' https://pbs.twimg.com https://ton.twimg.com; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export async function handleRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const config = loadSiteConfig();
  const url = new URL(request.url);
  const path = stripBase(url.pathname, config.base_path);
  if (path === null) return text(404, "not found");

  if (config.base_path && url.pathname === config.base_path && request.method === "GET") {
    return new Response(null, { status: 308, headers: { Location: `${config.base_path}/` } });
  }

  if (path === "/health" && (request.method === "GET" || request.method === "HEAD")) {
    return new Response(request.method === "HEAD" ? null : renderHealth(config), {
      status: 200,
      headers: {
        "Content-Type": JSON_TYPE,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (path === "/popularity.json") {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Max-Age": "86400",
          "Cache-Control": POPULARITY_CACHE,
        },
      });
    }
    if (request.method === "GET" || request.method === "HEAD") {
      const body = await popularityBody(env.DB, nowUnix(env), config.timezone);
      return new Response(request.method === "HEAD" ? null : body, {
        status: 200,
        headers: {
          "Content-Type": JSON_TYPE,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": POPULARITY_CACHE,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
  }

  const media = path.match(/^\/media\/([^/]+)\/([^/]+)$/);
  if (media && (request.method === "GET" || request.method === "HEAD")) {
    return serveMedia(env, decodeURIComponent(media[1] ?? ""), decodeURIComponent(media[2] ?? ""), request.method);
  }

  if (request.method !== "GET" && request.method !== "HEAD") return text(404, "not found");

  const runtime = makeRuntime(env, config);

  if (path === "/" || path === "") {
    const first = config.tabs[0];
    if (!first) return text(404, "not found");
    const view = await prepareTab(runtime, first.id, false);
    if (!view) return text(404, "not found");
    const page = await renderPage(config, view);
    const response = serve(page, HTML, request, cacheControl(config.cache_max_age_secs), true);
    countView(env, ctx, request, response, config.timezone);
    return maybeHead(request, response);
  }

  const tabMatch = path.match(/^\/tab\/([^/]+)$/);
  if (tabMatch) {
    const view = await prepareTab(runtime, decodeURIComponent(tabMatch[1] ?? ""), false);
    if (!view) return text(404, "not found");
    const body = await renderFragment(config, view);
    const response = serve(body, HTML, request, cacheControl(config.cache_max_age_secs), true);
    countView(env, ctx, request, response, config.timezone);
    return maybeHead(request, response);
  }

  const apiMatch = path.match(/^\/api\/([^/]+)$/);
  if (apiMatch) {
    const raw = decodeURIComponent(apiMatch[1] ?? "");
    const id = raw.endsWith(".json") ? raw.slice(0, -5) : raw;
    const view = await prepareTab(runtime, id, false);
    if (!view) {
      return new Response(UNKNOWN_TAB, {
        status: 404,
        headers: {
          "Content-Type": JSON_TYPE,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const body = await renderTabJson(config.base_path, view);
    return maybeHead(request, serve(body, JSON_TYPE, request, cacheControl(config.cache_max_age_secs), true));
  }

  return text(404, "not found");
}

function makeRuntime(env: Env, config: SiteConfig): Runtime {
  return {
    env,
    config,
    now: () => nowUnix(env),
    token: resolveBearerToken(env.X_BEARER_TOKEN),
    apiBase: env.API_BASE || config.api_base,
  };
}

export function nowUnix(env: Env): number {
  const override = Reflect.get(env, "TEST_NOW");
  if (typeof override === "string" && override.trim()) {
    const parsed = Number(override);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof override === "number" && Number.isFinite(override)) return override;
  return Math.floor(Date.now() / 1000);
}

function stripBase(pathname: string, base: string): string | null {
  if (!base) return pathname;
  if (pathname === base) return "";
  if (pathname.startsWith(`${base}/`)) return pathname.slice(base.length);
  return null;
}

async function serveMedia(env: Env, account: string, file: string, method: string): Promise<Response> {
  const key = mediaObjectKey(account, file);
  if (!key) return text(404, "not found");
  const object = await env.MEDIA.get(key);
  if (!object) return text(404, "not found");
  return new Response(method === "HEAD" ? null : object.body, {
    status: 200,
    headers: {
      "Content-Type": contentTypeFor(file),
      "Cache-Control": MEDIA_CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function countView(
  env: Env,
  ctx: ExecutionContext,
  request: Request,
  response: Response,
  timeZone: string,
): void {
  if (request.method !== "GET") return;
  if (response.status !== 200 && response.status !== 304) return;
  if (!isHumanAgent(request.headers.get("User-Agent"))) return;
  ctx.waitUntil(recordView(env.DB, nowUnix(env), timeZone));
}

function serve(
  doc: Encoded,
  contentType: string,
  request: Request,
  cache: string,
  security: boolean,
): Response {
  const choice = chooseEncoding(request.headers.get("Accept-Encoding"));
  let body = doc.raw;
  let etag = doc.etag_raw;
  let coding: string | null = null;
  if (choice === "br" && doc.br) {
    body = doc.br;
    etag = doc.etag_br;
    coding = "br";
  } else if (choice === "gzip" && doc.gzip) {
    body = doc.gzip;
    etag = doc.etag_gzip;
    coding = "gzip";
  } else if (choice === "br" && doc.gzip) {
    body = doc.gzip;
    etag = doc.etag_gzip;
    coding = "gzip";
  }
  const headers = new Headers({
    ETag: etag,
    Vary: "Accept-Encoding",
    "Cache-Control": cache,
  });
  if (ifNoneMatch(request.headers.get("If-None-Match"), etag)) {
    return new Response(null, { status: 304, headers });
  }
  headers.set("Content-Type", contentType);
  headers.set("Server", "xfeed");
  if (coding) headers.set("Content-Encoding", coding);
  if (security) {
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Content-Security-Policy", CSP);
  }
  return new Response(body, { status: 200, headers });
}

function maybeHead(request: Request, response: Response): Response {
  if (request.method !== "HEAD") return response;
  return new Response(null, { status: response.status, headers: response.headers });
}

function text(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
