import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { emitSql, loadDataDir, parseJsonl, parsePageviews, parseState } from "../scripts/migrate-lib.mjs";

test("parses jsonl, state, and pageviews", () => {
  const posts = parseJsonl(
    '{"id":"11","name":"A","username":"alice","text":"hi","created_at":1,"entities":[],"media":[]}\nnot-json\n{"id":"bad","text":"x"}\n',
  );
  assert.equal(posts.length, 1);
  assert.equal(posts[0].id, "11");
  const state = parseState('{"last_success_unix":1700000000,"newest_id":"11","user_id":"2"}');
  assert.equal(state.newest_id, "11");
  const views = parsePageviews('{"days":{"2026-10-20":4,"nope":1}}');
  assert.deepEqual(views, { "2026-10-20": 4 });
});

test("loads a data directory and emits SQL", () => {
  const dir = mkdtempSync(join(tmpdir(), "xfeed-migrate-"));
  writeFileSync(
    join(dir, "alice.jsonl"),
    '{"id":"11","name":"Alice","username":"alice","text":"hello","created_at":10,"entities":[],"media":[{"kind":"photo","url":"https://pbs.twimg.com/media/a.jpg","local_path":"media/alice/3_1.jpg"}]}\n',
  );
  writeFileSync(join(dir, "alice.state.json"), '{"last_success_unix":1700000000,"newest_id":"11","user_id":"2"}');
  writeFileSync(join(dir, "pageviews.json"), '{"days":{"2026-10-20":7}}');
  mkdirSync(join(dir, "media", "alice"), { recursive: true });
  writeFileSync(join(dir, "media", "alice", "3_1.jpg"), "jpeg");
  const loaded = loadDataDir(dir);
  assert.equal(loaded.accounts[0].handle, "alice");
  assert.equal(loaded.posts.length, 1);
  assert.equal(loaded.pageviews["2026-10-20"], 7);
  assert.equal(loaded.mediaFiles[0].key, "alice/3_1.jpg");
  const sql = emitSql(loaded);
  assert.match(sql, /INSERT INTO posts/);
  assert.match(sql, /2026-10-20/);
});
