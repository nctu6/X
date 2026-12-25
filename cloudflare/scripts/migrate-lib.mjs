import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

export function parseJsonl(text) {
  const posts = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const post = JSON.parse(trimmed);
      if (post && typeof post.id === "string" && /^[0-9]+$/.test(post.id) && post.id.length <= 30) {
        posts.push(normalizePost(post));
      }
    } catch {
      posts.push({ skipped: true, line: index + 1 });
    }
  }
  return posts.filter((post) => !post.skipped);
}

export function parseState(text) {
  const value = JSON.parse(text);
  return {
    last_success_unix: value.last_success_unix ?? null,
    newest_id: value.newest_id ?? null,
    user_id: value.user_id ?? null,
    name: value.name ?? null,
    avatar: value.avatar ?? null,
    last_error: value.last_error ?? null,
  };
}

export function parsePageviews(text) {
  const value = JSON.parse(text);
  const days = value?.days && typeof value.days === "object" ? value.days : {};
  const out = {};
  for (const [day, count] of Object.entries(days)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Number(count))) {
      out[day] = Number(count);
    }
  }
  return out;
}

export function sqlString(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function emitSql({ accounts, posts, pageviews }) {
  const lines = ["BEGIN;"];
  for (const account of accounts) {
    lines.push(
      `INSERT INTO accounts (handle, display_handle, user_id, name, avatar, last_success_unix, newest_id, last_error) VALUES (${sqlString(account.handle)}, ${sqlString(account.display_handle)}, ${sqlString(account.user_id)}, ${sqlString(account.name)}, ${sqlString(account.avatar)}, ${account.last_success_unix ?? "NULL"}, ${sqlString(account.newest_id)}, ${sqlString(account.last_error)}) ON CONFLICT(handle) DO UPDATE SET display_handle=excluded.display_handle, user_id=excluded.user_id, name=excluded.name, avatar=excluded.avatar, last_success_unix=excluded.last_success_unix, newest_id=excluded.newest_id, last_error=excluded.last_error;`,
    );
  }
  for (const post of posts) {
    const metrics = post.public_metrics ?? {};
    lines.push(
      `INSERT INTO posts (id, account, name, username, avatar, text, created_at, entities_json, media_json, like_count, retweet_count, reply_count, bookmark_count) VALUES (${sqlString(post.id)}, ${sqlString(post.account)}, ${sqlString(post.name)}, ${sqlString(post.username)}, ${sqlString(post.avatar)}, ${sqlString(post.text)}, ${Number(post.created_at) || 0}, ${sqlString(JSON.stringify(post.entities ?? []))}, ${sqlString(JSON.stringify(post.media ?? []))}, ${Number(metrics.like_count) || 0}, ${Number(metrics.retweet_count) || 0}, ${Number(metrics.reply_count) || 0}, ${Number(metrics.bookmark_count) || 0}) ON CONFLICT(id) DO UPDATE SET account=excluded.account, name=excluded.name, username=excluded.username, avatar=excluded.avatar, text=excluded.text, created_at=excluded.created_at, entities_json=excluded.entities_json, media_json=excluded.media_json, like_count=excluded.like_count, retweet_count=excluded.retweet_count, reply_count=excluded.reply_count, bookmark_count=excluded.bookmark_count;`,
    );
  }
  for (const [day, count] of Object.entries(pageviews)) {
    lines.push(
      `INSERT INTO pageviews (day, count) VALUES (${sqlString(day)}, ${Number(count) || 0}) ON CONFLICT(day) DO UPDATE SET count=excluded.count;`,
    );
  }
  lines.push("COMMIT;");
  return `${lines.join("\n")}\n`;
}

export function loadDataDir(dataDir) {
  const accounts = [];
  const posts = [];
  const mediaFiles = [];
  if (!existsSync(dataDir)) {
    throw new Error(`data dir not found: ${dataDir}`);
  }
  for (const name of readdirSync(dataDir)) {
    const path = join(dataDir, name);
    if (name.endsWith(".jsonl") && statSync(path).isFile()) {
      const handle = name.slice(0, -".jsonl".length).toLowerCase();
      const parsed = parseJsonl(readFileSync(path, "utf8"));
      for (const post of parsed) {
        posts.push({ ...post, account: handle });
      }
      const statePath = join(dataDir, `${handle}.state.json`);
      const state = existsSync(statePath) ? parseState(readFileSync(statePath, "utf8")) : {};
      accounts.push({
        handle,
        display_handle: parsed[0]?.username || handle,
        user_id: state.user_id ?? null,
        name: state.name ?? parsed[0]?.name ?? null,
        avatar: state.avatar ?? parsed[0]?.avatar ?? null,
        last_success_unix: state.last_success_unix ?? null,
        newest_id: state.newest_id ?? newestId(parsed),
        last_error: state.last_error ?? null,
      });
    }
  }
  const pageviewsPath = join(dataDir, "pageviews.json");
  const pageviews = existsSync(pageviewsPath) ? parsePageviews(readFileSync(pageviewsPath, "utf8")) : {};
  const mediaRoot = join(dataDir, "media");
  if (existsSync(mediaRoot) && statSync(mediaRoot).isDirectory()) {
    for (const account of readdirSync(mediaRoot)) {
      const dir = join(mediaRoot, account);
      if (!statSync(dir).isDirectory()) continue;
      for (const file of readdirSync(dir)) {
        const full = join(dir, file);
        if (statSync(full).isFile()) mediaFiles.push({ account, file, path: full, key: `${account}/${file}` });
      }
    }
  }
  return { accounts, posts, pageviews, mediaFiles };
}

function newestId(posts) {
  let best = null;
  for (const post of posts) {
    if (!best || BigInt(post.id) > BigInt(best)) best = post.id;
  }
  return best;
}

function normalizePost(post) {
  return {
    id: String(post.id),
    name: String(post.name ?? ""),
    username: String(post.username ?? ""),
    avatar: post.avatar ?? null,
    text: String(post.text ?? ""),
    created_at: Number(post.created_at) || 0,
    entities: Array.isArray(post.entities) ? post.entities : [],
    media: Array.isArray(post.media) ? post.media : [],
    public_metrics: post.public_metrics ?? {
      like_count: 0,
      retweet_count: 0,
      reply_count: 0,
      bookmark_count: 0,
    },
  };
}
