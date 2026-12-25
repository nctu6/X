import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { hottestRecentPost } from "../src/store";
import { resetDb } from "./helpers";

describe("public_metrics helper", () => {
  beforeEach(resetDb);

  it("finds the hottest recent post in a tab", async () => {
    await env.DB.prepare(
      `INSERT INTO posts (id, account, name, username, avatar, text, created_at, entities_json, media_json, like_count, retweet_count, reply_count, bookmark_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind("1", "bbcworld", "BBC", "BBCWorld", null, "quiet", 100, "[]", "[]", 1, 0, 0, 0)
      .run();
    await env.DB.prepare(
      `INSERT INTO posts (id, account, name, username, avatar, text, created_at, entities_json, media_json, like_count, retweet_count, reply_count, bookmark_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind("2", "reuters", "Reuters", "Reuters", null, "hot", 200, "[]", "[]", 50, 10, 4, 6)
      .run();
    const hottest = await hottestRecentPost(env.DB, ["BBCWorld", "Reuters"], 0);
    expect(hottest?.id).toBe("2");
    expect(hottest?.heat).toBe(70);
  });
});
