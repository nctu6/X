import { env } from "cloudflare:workers";

export const BROWSER =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

export const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x01]);

export async function resetDb(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM posts"),
    env.DB.prepare("DELETE FROM accounts"),
    env.DB.prepare("DELETE FROM pageviews"),
    env.DB.prepare("DELETE FROM popularity_snapshot"),
  ]);
}

export function taipei(year: number, month: number, day: number, hour: number, minute = 0): number {
  return Math.floor(Date.UTC(year, month - 1, day, hour - 8, minute, 0) / 1000);
}
