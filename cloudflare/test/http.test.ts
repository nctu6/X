import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { BROWSER, JPEG, resetDb } from "./helpers";

let tweetCalls = 0;
let hold: Promise<void> | null = null;
let releaseHold: (() => void) | null = null;
const originalFetch = globalThis.fetch;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://x.0x6.ai${path}`, init),
    env as unknown as Env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

describe("HTTP parity", () => {
  beforeEach(async () => {
    await resetDb();
    tweetCalls = 0;
    hold = null;
    releaseHold = null;
    globalThis.fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/2/users/by")) {
        const users = [];
        if (url.includes("BBCWorld") || url.includes("bbcworld")) {
          users.push({ id: "2", name: "BBC", username: "BBCWorld" });
        }
        if (url.includes("Reuters") || url.includes("reuters")) {
          users.push({ id: "3", name: "Reuters", username: "Reuters" });
        }
        if (url.includes("github")) users.push({ id: "1", name: "GitHub", username: "github" });
        return json({ data: users.length ? users : [{ id: "2", name: "example", username: "example" }] });
      }
      if (url.includes("/tweets")) {
        tweetCalls += 1;
        if (hold) await hold;
        if (url.includes("since_id=")) return json({ meta: { result_count: 0 } });
        const id = url.includes("/users/1/") ? "10" : url.includes("/users/3/") ? "12" : "11";
        const text = url.includes("/users/1/") ? "from github" : "from example";
        return json({
          data: [
            {
              id,
              text,
              created_at: "2024-01-01T00:00:00Z",
              author_id: url.includes("/users/1/") ? "1" : "2",
              public_metrics: { like_count: 9, retweet_count: 2, reply_count: 1, bookmark_count: 3 },
              attachments: url.includes("media") ? { media_keys: ["3_1"] } : undefined,
            },
          ],
          includes: {
            users: [
              {
                id: url.includes("/users/1/") ? "1" : "2",
                name: url.includes("/users/1/") ? "github" : "example",
                username: url.includes("/users/1/") ? "github" : "BBCWorld",
              },
            ],
            media: [{ media_key: "3_1", type: "photo", url: "https://pbs.twimg.com/media/abc.jpg" }],
          },
        });
      }
      if (url.includes("pbs.twimg.com")) return new Response(JPEG);
      return originalFetch(input);
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("serves health, home, tab, api, etag 304, and popularity", async () => {
    const health = await call("/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, timezone: "Asia/Taipei" });

    const page = await call("/", { headers: { "User-Agent": BROWSER } });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("from example");
    expect(html).toContain("Open this tab to load posts.");
    expect(html).not.toContain("test-token");
    const etag = page.headers.get("ETag");
    expect(etag).toBeTruthy();
    const callsAfterHome = tweetCalls;

    const cached = await call("/", { headers: { "If-None-Match": etag!, "User-Agent": BROWSER } });
    expect(cached.status).toBe(304);
    expect(tweetCalls).toBe(callsAfterHome);

    const fragment = await call("/tab/tech", { headers: { "User-Agent": BROWSER } });
    expect(fragment.status).toBe(200);
    expect(await fragment.text()).toContain("from github");

    const api = await call("/api/tech.json");
    expect(api.status).toBe(200);
    const payload = (await api.json()) as { label: string; posts: Array<{ public_metrics: { like_count: number } }> };
    expect(payload.label).toBe("Tech");
    expect(payload.posts[0]?.public_metrics.like_count).toBe(9);

    const popularity = await call("/popularity.json");
    expect(popularity.status).toBe(200);
    expect(popularity.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const body = await popularity.text();
    expect(body.startsWith('{"version":1,"id":"x-feed","metric":"pageviews_30d","score":')).toBe(true);

    const preflight = await call("/popularity.json", { method: "OPTIONS" });
    expect(preflight.status).toBe(204);
  });

  it("single-flights concurrent home requests", async () => {
    hold = new Promise((resolve) => {
      releaseHold = resolve;
    });
    const first = call("/", { headers: { "User-Agent": BROWSER } });
    const second = call("/", { headers: { "User-Agent": BROWSER } });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(tweetCalls).toBe(1);
    releaseHold?.();
    const [a, b] = await Promise.all([first, second]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(tweetCalls).toBe(2); // News tab has BBCWorld and Reuters
  });

  it("retries a failed fetch in the same slot", async () => {
    let failOnce = true;
    const inner = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/tweets") && failOnce) {
        failOnce = false;
        tweetCalls += 1;
        return new Response("nope", { status: 500 });
      }
      return inner(input, init);
    };
    const first = await call("/");
    expect(first.status).toBe(200);
    expect(await first.text()).toContain("Showing saved posts");
    const second = await call("/");
    expect(await second.text()).toContain("from example");
    expect(tweetCalls).toBeGreaterThanOrEqual(2);
  });

  it("serves stored media with an immutable cache", async () => {
    await env.MEDIA.put("bbcworld/3_1.jpg", JPEG);
    const image = await call("/media/bbcworld/3_1.jpg");
    expect(image.status).toBe(200);
    expect(image.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(image.headers.get("Content-Type")).toBe("image/jpeg");
    const missing = await call("/media/bbcworld/nope.txt");
    expect(missing.status).toBe(404);
  });
});
