import { DEFAULT_REFRESH_HOURS, validRefreshHours } from "./slot";
import siteJson from "./site.json";

export interface FooterLink {
  label: string;
  url: string;
}

export interface Footer {
  text: string | null;
  url: string | null;
  links: FooterLink[];
  note: string | null;
}

export interface Tab {
  id: string;
  label: string;
  accounts: string[];
  refresh_hours: number;
}

export interface SiteConfig {
  base_path: string;
  cache_max_age_secs: number;
  posts_per_tab: number;
  max_stored_posts: number;
  max_image_bytes: number;
  exclude_replies: boolean;
  exclude_retweets: boolean;
  api_base: string;
  data_dir: string;
  timezone: string;
  timezone_label: string | null;
  tabs: Tab[];
  footer: Footer | null;
}

export class ConfigError extends Error {}

export function loadSiteConfig(raw: unknown = siteJson): SiteConfig {
  return normalize(raw);
}

export function findTab(config: SiteConfig, name: string): Tab | undefined {
  const needle = name.toLowerCase();
  return config.tabs.find((tab) => tab.id.toLowerCase() === needle || tab.label.toLowerCase() === needle);
}

export function handles(config: SiteConfig): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tab of config.tabs) {
    for (const account of tab.accounts) {
      const key = account.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(account);
      }
    }
  }
  return out;
}

export function resolveBearerToken(raw: string | undefined): string {
  const token = stripBearerPrefix((raw ?? "").trim());
  if (!token) {
    throw new ConfigError("no X bearer token: set the X_BEARER_TOKEN Worker secret");
  }
  if (token.length > 4096 || /[\s\u0000-\u001f]/.test(token)) {
    throw new ConfigError("X bearer token must be a single line without spaces");
  }
  return token;
}

function stripBearerPrefix(token: string): string {
  if (token.length > 7 && token.slice(0, 7).toLowerCase() === "bearer ") {
    return token.slice(7).trim();
  }
  return token;
}

function normalize(raw: unknown): SiteConfig {
  if (!raw || typeof raw !== "object") throw new ConfigError("config: expected an object");
  const value = raw as Record<string, unknown>;
  const cache = numberOr(value.cache_max_age_secs, 0);
  const posts = numberOr(value.posts_per_tab, 20);
  const stored = numberOr(value.max_stored_posts, 400);
  const images = numberOr(value.max_image_bytes, 8_000_000);
  if (cache < 0 || cache > 86_400) throw new ConfigError("config: cache_max_age_secs must be between 0 and 86400");
  if (posts < 1 || posts > 100) throw new ConfigError("config: posts_per_tab must be between 1 and 100");
  if (stored < 1 || stored > 5_000) throw new ConfigError("config: max_stored_posts must be between 1 and 5000");
  if (images < 0 || images > 50_000_000) throw new ConfigError("config: max_image_bytes must be between 0 and 50000000");
  if (stored < posts) throw new ConfigError("config: max_stored_posts must be at least posts_per_tab");

  const timezone = stringOr(value.timezone, "Asia/Taipei").trim();
  try {
    Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date());
  } catch {
    throw new ConfigError(`config: timezone "${timezone}" is not an IANA time zone`);
  }

  let timezoneLabel: string | null = null;
  if (typeof value.timezone_label === "string") {
    const label = value.timezone_label.trim();
    if (label) {
      if ([...label].length > 32 || [...label].some((ch) => ch < " ")) {
        throw new ConfigError("config: timezone_label must be at most 32 printable characters");
      }
      timezoneLabel = label;
    }
  }

  if (!Array.isArray(value.tabs) || value.tabs.length === 0) {
    throw new ConfigError("config: at least one tab is required");
  }
  if (value.tabs.length > 30) throw new ConfigError("config: at most 30 tabs");

  const tabs: Tab[] = [];
  const ids = new Set<string>();
  const accountsTotal = new Set<string>();
  value.tabs.forEach((item, index) => {
    if (!item || typeof item !== "object") throw new ConfigError("config: each tab must be an object");
    const tab = item as Record<string, unknown>;
    const label = String(tab.label ?? "").trim();
    if (!label || [...label].length > 40) throw new ConfigError("config: each tab label must be 1–40 characters");
    if (!Array.isArray(tab.accounts) || tab.accounts.length === 0) {
      throw new ConfigError(`config: tab "${label}" needs at least one account`);
    }
    if (tab.accounts.length > 25) throw new ConfigError(`config: tab "${label}" has more than 25 accounts`);
    const refresh = tab.refresh_hours === undefined ? DEFAULT_REFRESH_HOURS : Number(tab.refresh_hours);
    if (!validRefreshHours(refresh)) {
      throw new ConfigError(
        `config: tab "${label}" refresh_hours must divide 24 (1, 2, 3, 4, 6, 8, 12 or 24)`,
      );
    }
    let id = slug(label);
    if (!id) id = `tab-${index + 1}`;
    if (/^[0-9]/.test(id)) id = `t-${id}`;
    if (ids.has(id)) throw new ConfigError(`config: two tabs share the id "${id}"`);
    ids.add(id);
    const accounts: string[] = [];
    const seen = new Set<string>();
    for (const account of tab.accounts) {
      const handle = normalizeHandle(String(account));
      accountsTotal.add(handle.toLowerCase());
      if (!seen.has(handle.toLowerCase())) {
        seen.add(handle.toLowerCase());
        accounts.push(handle);
      }
    }
    tabs.push({ id, label, accounts, refresh_hours: refresh });
  });
  if (accountsTotal.size > 100) throw new ConfigError("config: at most 100 distinct accounts");

  return {
    base_path: normalizeBase(stringOr(value.base_path, "")),
    cache_max_age_secs: cache,
    posts_per_tab: posts,
    max_stored_posts: stored,
    max_image_bytes: images,
    exclude_replies: value.exclude_replies !== false,
    exclude_retweets: value.exclude_retweets !== false,
    api_base: normalizeApi(stringOr(value.api_base, "https://api.x.com")),
    data_dir: stringOr(value.data_dir, "d1").trim() || "d1",
    timezone,
    timezone_label: timezoneLabel,
    tabs,
    footer: normalizeFooter(value.footer),
  };
}

function normalizeFooter(raw: unknown): Footer | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object") throw new ConfigError("config: footer must be an object");
  const value = raw as Record<string, unknown>;
  let text: string | null = null;
  if (typeof value.text === "string" && value.text.trim()) {
    text = value.text.trim();
    if ([...text].length > 200 || [...text].some((ch) => ch < " ")) {
      throw new ConfigError("config: footer.text must be at most 200 printable characters");
    }
  }
  let url: string | null = null;
  if (typeof value.url === "string" && value.url.trim()) {
    url = normalizeLinkUrl(value.url.trim(), "footer.url");
  }
  const links: FooterLink[] = [];
  if (value.links !== undefined) {
    if (!Array.isArray(value.links)) throw new ConfigError("config: footer.links must be a list");
    if (value.links.length > 20) throw new ConfigError("config: footer.links allows at most 20 links");
    for (const item of value.links) {
      if (!item || typeof item !== "object") throw new ConfigError("config: each footer link must be an object");
      const link = item as Record<string, unknown>;
      const label = String(link.label ?? "").trim();
      if (!label || [...label].length > 60 || [...label].some((ch) => ch < " ")) {
        throw new ConfigError("config: each footer link label must be 1–60 printable characters");
      }
      links.push({ label, url: normalizeFooterLink(String(link.url ?? "").trim()) });
    }
  }
  let note: string | null = null;
  if (typeof value.note === "string" && value.note.trim()) {
    note = value.note.trim();
    if ([...note].length > 300 || [...note].some((ch) => ch < " ")) {
      throw new ConfigError("config: footer.note must be at most 300 printable characters");
    }
  }
  if (!text && url) text = url;
  if (!text && links.length === 0 && !note) return null;
  return { text, url, links, note };
}

function normalizeFooterLink(url: string): string {
  if (url.startsWith("mailto:")) {
    if (isPlainEmail(url.slice("mailto:".length))) return url;
    throw new ConfigError(
      "config: footer link mailto: needs one plain address like name@example.com (no ?, spaces, or extra recipients)",
    );
  }
  try {
    return normalizeLinkUrl(url, "footer link url");
  } catch {
    throw new ConfigError("config: footer link url must be http://, https://, or mailto:");
  }
}

function isPlainEmail(address: string): boolean {
  if (!address || address.length > 254) return false;
  const at = address.indexOf("@");
  if (at <= 0) return false;
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);
  const localOk =
    local.length > 0 &&
    local.length <= 64 &&
    !local.startsWith(".") &&
    !local.endsWith(".") &&
    !local.includes("..") &&
    /^[A-Za-z0-9._+-]+$/.test(local);
  const labels = domain.split(".");
  const domainOk =
    labels.length >= 2 &&
    labels.every(
      (label) =>
        label.length > 0 &&
        label.length <= 63 &&
        !label.startsWith("-") &&
        !label.endsWith("-") &&
        /^[A-Za-z0-9-]+$/.test(label),
    ) &&
    /^[A-Za-z]+$/.test(labels[labels.length - 1] ?? "");
  return localOk && domainOk;
}

function normalizeLinkUrl(url: string, field: string): string {
  const rest = url.startsWith("https://") ? url.slice(8) : url.startsWith("http://") ? url.slice(7) : null;
  const host = rest?.split(/[/?#]/)[0] ?? "";
  if (!rest || !host || url.length > 2048 || /[\s\u0000-\u001f]/.test(url)) {
    throw new ConfigError(`config: ${field} must be an http:// or https:// URL`);
  }
  return url;
}

function normalizeHandle(raw: string): string {
  const name = raw.trim().replace(/^@/, "");
  if (name.length >= 1 && name.length <= 15 && /^[A-Za-z0-9_]+$/.test(name)) return name;
  throw new ConfigError(`config: "${raw}" is not an X username`);
}

function slug(label: string): string {
  let out = "";
  let hyphen = false;
  for (const ch of label) {
    if (/[A-Za-z0-9]/.test(ch)) {
      out += ch.toLowerCase();
      hyphen = false;
    } else if (!hyphen && out) {
      out += "-";
      hyphen = true;
    }
  }
  if (out.endsWith("-")) out = out.slice(0, -1);
  if (out.length > 40) {
    out = out.slice(0, 40);
    if (out.endsWith("-")) out = out.slice(0, -1);
  }
  return out;
}

function normalizeBase(raw: string): string {
  const value = raw.trim();
  if (!value || value === "/") return "";
  const trimmed = value.replace(/\/+$/, "");
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.length > 64) {
    throw new ConfigError("config: base_path must be empty or an absolute path like /x");
  }
  for (const segment of trimmed.slice(1).split("/")) {
    if (!segment || segment === "." || segment === "..") {
      throw new ConfigError("config: base_path has an empty or relative segment");
    }
    if (!/^[A-Za-z0-9._~-]+$/.test(segment)) {
      throw new ConfigError("config: base_path has a character that is not allowed");
    }
  }
  return trimmed;
}

function normalizeApi(raw: string): string {
  const value = raw.trim().replace(/\/+$/, "");
  const https = value.startsWith("https://") ? value.slice(8) : null;
  const http = value.startsWith("http://") ? value.slice(7) : null;
  const rest = https ?? http;
  if (rest === null) throw new ConfigError("config: api_base must start with https:// or http://");
  if (!rest || rest.includes("/") || rest.includes("@") || rest.includes("\\") || /\s/.test(rest)) {
    throw new ConfigError("config: api_base must be an origin without a path or userinfo");
  }
  if (http && !localHttpHost(rest)) {
    throw new ConfigError("config: plain http api_base is only allowed for localhost");
  }
  return value;
}

function localHttpHost(host: string): boolean {
  return (
    host === "localhost" ||
    host.startsWith("localhost:") ||
    host === "127.0.0.1" ||
    host.startsWith("127.0.0.1:") ||
    host === "[::1]" ||
    host.startsWith("[::1]:")
  );
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
