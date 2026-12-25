#!/usr/bin/env node
/**
 * Convert the Rust service's config.yml into cloudflare/src/site.json.
 * The bearer token is never copied; set X_BEARER_TOKEN as a Worker secret.
 *
 * Usage:
 *   node scripts/sync-config.mjs [path/to/config.yml]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const input = resolve(process.argv[2] ?? resolve(root, "../config.yml"));
const output = resolve(root, "src/site.json");

const raw = parse(readFileSync(input, "utf8"));
if (!raw || typeof raw !== "object") {
  console.error(`could not parse ${input}`);
  process.exit(1);
}

const site = {
  base_path: raw.base_path ?? "/",
  cache_max_age_secs: raw.cache_max_age_secs ?? 0,
  posts_per_tab: raw.posts_per_tab ?? 20,
  max_stored_posts: raw.max_stored_posts ?? 400,
  max_image_bytes: raw.max_image_bytes ?? 8_000_000,
  exclude_replies: raw.exclude_replies ?? true,
  exclude_retweets: raw.exclude_retweets ?? true,
  api_base: raw.api_base ?? "https://api.x.com",
  data_dir: "d1",
  timezone: raw.timezone ?? "Asia/Taipei",
  timezone_label: raw.timezone_label ?? null,
  tabs: raw.tabs ?? [],
  footer: raw.footer ?? null,
};

writeFileSync(output, `${JSON.stringify(site, null, 2)}\n`);
console.log(`wrote ${output} from ${input} (token omitted)`);
