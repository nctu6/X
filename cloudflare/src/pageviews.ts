import { localDate } from "./model";

export const WINDOW_DAYS = 30;
export const KEEP_DAYS = 60;
export const VERSION = 1;
export const ID = "x-feed";
export const METRIC = "pageviews_30d";

const BOT_TOKENS = [
  "bot",
  "crawl",
  "spider",
  "slurp",
  "scrape",
  "archiver",
  "compatible;",
  "headless",
  "preview",
  "inspection",
  "lighthouse",
  "pagespeed",
  "monitor",
  "uptime",
  "pingdom",
  "check",
  "probe",
  "scan",
  "curl",
  "wget",
  "python",
  "go-http",
  "java/",
  "okhttp",
  "httpclient",
  "http-client",
  "libwww",
  "perl",
  "ruby",
  "php",
  "axios",
  "node",
  "undici",
  "fetch",
  "postman",
  "insomnia",
  "phantomjs",
  "selenium",
  "puppeteer",
  "playwright",
  "facebookexternalhit",
  "embedly",
  "whatsapp",
  "telegram",
  "discord",
  "slack",
  "skype",
  "vkshare",
  "quora",
  "pinterest",
  "redditbot",
  "feed",
  "rss",
];

export function isHumanAgent(userAgent: string | null): boolean {
  if (userAgent === null) return false;
  const agent = userAgent.trim();
  if (agent.length > 512 || !agent.startsWith("Mozilla/")) return false;
  const lower = agent.toLowerCase();
  return !BOT_TOKENS.some((token) => lower.includes(token));
}

export async function recordView(db: D1Database, unix: number, timeZone: string): Promise<void> {
  const day = localDate(unix, timeZone);
  await db
    .prepare(
      `INSERT INTO pageviews (day, count) VALUES (?, 1)
       ON CONFLICT(day) DO UPDATE SET count = count + 1`,
    )
    .bind(day)
    .run();
  await dropOldDays(db, unix, timeZone);
}

async function dropOldDays(db: D1Database, unix: number, timeZone: string): Promise<void> {
  const today = localDate(unix, timeZone);
  const cutoff = shiftDate(today, -(KEEP_DAYS - 1));
  await db.prepare("DELETE FROM pageviews WHERE day < ?").bind(cutoff).run();
}

export async function popularityBody(db: D1Database, unix: number, timeZone: string): Promise<string> {
  const today = localDate(unix, timeZone);
  const existing = await db
    .prepare("SELECT day, body FROM popularity_snapshot WHERE id = 1")
    .first<{ day: string; body: string }>();
  if (existing && existing.day === today) return existing.body;

  const score = await scoreAt(db, today);
  const updated = new Date(unix * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const body = `{"version":${VERSION},"id":"${ID}","metric":"${METRIC}","score":${score},"window_days":${WINDOW_DAYS},"updated":"${updated}"}`;
  await db
    .prepare(
      `INSERT INTO popularity_snapshot (id, day, body) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET day = excluded.day, body = excluded.body`,
    )
    .bind(today, body)
    .run();
  return body;
}

async function scoreAt(db: D1Database, today: string): Promise<number> {
  const from = shiftDate(today, -WINDOW_DAYS);
  const to = shiftDate(today, -1);
  const row = await db
    .prepare("SELECT COALESCE(SUM(count), 0) AS total FROM pageviews WHERE day >= ? AND day <= ?")
    .bind(from, to)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

export function shiftDate(day: string, delta: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const utc = Date.UTC(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + delta);
  const next = new Date(utc);
  const y = next.getUTCFullYear();
  const m = String(next.getUTCMonth() + 1).padStart(2, "0");
  const d = String(next.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
