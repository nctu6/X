import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { isHumanAgent, popularityBody, recordView, shiftDate } from "../src/pageviews";
import { resetDb, taipei } from "./helpers";

describe("popularity.json", () => {
  beforeEach(resetDb);

  it("filters bots and scripts the same way as pageviews.rs", () => {
    expect(
      isHumanAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
      ),
    ).toBe(true);
    for (const agent of [
      null,
      "",
      "curl/8.5.0",
      "python-requests/2.32",
      "node",
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/130.0.0.0 Safari/537.36",
    ]) {
      expect(isHumanAgent(agent)).toBe(false);
    }
  });

  it("publishes a daily snapshot of the 30 complete Taipei days before today", async () => {
    await recordView(env.DB, taipei(2026, 9, 20, 12), "Asia/Taipei");
    for (let i = 0; i < 5; i++) await recordView(env.DB, taipei(2026, 9, 21, 12), "Asia/Taipei");
    for (let i = 0; i < 3; i++) await recordView(env.DB, taipei(2026, 10, 1, 12), "Asia/Taipei");
    for (let i = 0; i < 2; i++) await recordView(env.DB, taipei(2026, 10, 20, 12), "Asia/Taipei");
    await recordView(env.DB, taipei(2026, 10, 21, 12), "Asia/Taipei");

    const first = await popularityBody(env.DB, taipei(2026, 10, 21, 9), "Asia/Taipei");
    expect(first).toBe(
      '{"version":1,"id":"x-feed","metric":"pageviews_30d","score":10,"window_days":30,"updated":"2026-10-21T01:00:00Z"}',
    );
    await recordView(env.DB, taipei(2026, 10, 21, 23), "Asia/Taipei");
    expect(await popularityBody(env.DB, taipei(2026, 10, 21, 23), "Asia/Taipei")).toBe(first);
    const next = await popularityBody(env.DB, taipei(2026, 10, 22, 8), "Asia/Taipei");
    expect(next).toContain('"score":7');
    expect(shiftDate("2026-10-21", -30)).toBe("2026-09-21");
  });
});
