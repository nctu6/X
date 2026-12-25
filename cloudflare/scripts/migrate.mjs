#!/usr/bin/env node
/**
 * Import historical xfeed data into D1 and R2.
 *
 *   node scripts/migrate.mjs --data ../data --sql /tmp/xfeed-migrate.sql
 *   wrangler d1 execute DB --remote --file /tmp/xfeed-migrate.sql
 *
 * Add --upload-r2 to push data/media/{account}/{file} to the MEDIA bucket
 * with `wrangler r2 object put`.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { emitSql, loadDataDir } from "./migrate-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const dataDir = resolve(args.data ?? "../data");
const loaded = loadDataDir(dataDir);
const sql = emitSql(loaded);
const sqlPath = resolve(args.sql ?? "migrate.sql");
writeFileSync(sqlPath, sql);
console.log(
  JSON.stringify({
    accounts: loaded.accounts.length,
    posts: loaded.posts.length,
    pageview_days: Object.keys(loaded.pageviews).length,
    media: loaded.mediaFiles.length,
    sql: sqlPath,
  }),
);

if (args["upload-r2"]) {
  const bucket = args.bucket ?? "xfeed-media";
  for (const file of loaded.mediaFiles) {
    const result = spawnSync(
      "npx",
      ["wrangler", "r2", "object", "put", `${bucket}/${file.key}`, "--file", file.path, "--remote"],
      { stdio: "inherit" },
    );
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--upload-r2") out["upload-r2"] = true;
    else if (arg.startsWith("--")) {
      out[arg.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return out;
}
