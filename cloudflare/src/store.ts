import type { SiteConfig } from "./config";
import { findTab, handles } from "./config";
import { cacheImages } from "./images";
import {
  emptyMetrics,
  isSnowflake,
  type Media,
  type Post,
  type PublicMetrics,
  type TabView,
  type User,
} from "./model";
import { sameSlot } from "./slot";
import {
  fetchX,
  parseUserTweets,
  parseUsers,
  requestedPosts,
  shortError,
  tweetsPath,
  usersPath,
} from "./xapi";

export interface Runtime {
  env: Env;
  config: SiteConfig;
  now: () => number;
  token: string;
  apiBase: string;
}

interface AccountRow {
  handle: string;
  display_handle: string;
  user_id: string | null;
  name: string | null;
  avatar: string | null;
  last_success_unix: number | null;
  newest_id: string | null;
  last_error: string | null;
}

interface PostRow {
  id: string;
  account: string;
  name: string;
  username: string;
  avatar: string | null;
  text: string;
  created_at: number;
  entities_json: string;
  media_json: string;
  like_count: number;
  retweet_count: number;
  reply_count: number;
  bookmark_count: number;
}

export async function ensureAccounts(runtime: Runtime): Promise<void> {
  const stmts = handles(runtime.config).map((handle) =>
    runtime.env.DB.prepare(
      "INSERT OR IGNORE INTO accounts (handle, display_handle) VALUES (?, ?)",
    ).bind(handle.toLowerCase(), handle),
  );
  if (stmts.length > 0) await runtime.env.DB.batch(stmts);
}

export async function prepareTab(runtime: Runtime, name: string, force: boolean): Promise<TabView | null> {
  const tab = findTab(runtime.config, name);
  if (!tab) return null;
  await ensureAccounts(runtime);
  const notes: string[] = [];
  for (const handle of tab.accounts) {
    const stub = runtime.env.ACCOUNT_LOCK.getByName(handle.toLowerCase());
    const result = await stub.ensure({
      handle,
      hours: tab.refresh_hours,
      force,
      now: runtime.now(),
    });
    if (result.error) notes.push(`@${handle}: ${result.error}`);
  }

  const posts: Post[] = [];
  let updated: number | null = null;
  const savedNotes: string[] = [];
  for (const handle of tab.accounts) {
    const account = await loadAccount(runtime.env.DB, handle.toLowerCase());
    if (!account) continue;
    posts.push(...(await loadPosts(runtime.env.DB, handle.toLowerCase())));
    if (account.last_success_unix !== null) {
      updated = updated === null ? account.last_success_unix : Math.max(updated, account.last_success_unix);
    }
    if (account.last_error) savedNotes.push(`@${account.display_handle}: ${account.last_error}`);
  }
  const merged = mergePosts(posts, [], runtime.config.posts_per_tab);
  const messages = notes.length > 0 ? notes : savedNotes;
  let message: string | null = null;
  if (messages.length > 0) {
    message = updated !== null ? `Showing saved posts. ${messages.join(" ")}` : messages.join(" ");
  }
  return { id: tab.id, label: tab.label, posts: merged, updated_at: updated, message };
}

export async function fetchAccount(runtime: Runtime, handle: string): Promise<void> {
  const key = handle.toLowerCase();
  await ensureAccounts(runtime);
  const account = (await loadAccount(runtime.env.DB, key)) ?? {
    handle: key,
    display_handle: handle,
    user_id: null,
    name: null,
    avatar: null,
    last_success_unix: null,
    newest_id: null,
    last_error: null,
  };

  let userId = account.user_id;
  if (!userId) {
    try {
      const user = await lookupUser(runtime, account.display_handle);
      if (!user) {
        await mark(runtime, key, runtime.now(), "account not found");
        await cacheSaved(runtime, key);
        throw new Error("account not found");
      }
      await rememberUser(runtime, key, user);
      userId = user.id;
      account.display_handle = user.username;
      account.name = user.name;
      account.avatar = user.avatar;
    } catch (err) {
      if (err instanceof Error && err.message === "account not found") throw err;
      const message = shortError(err);
      await mark(runtime, key, null, message);
      await cacheSaved(runtime, key);
      throw new Error(message);
    }
  }

  const path = tweetsPath(
    userId,
    requestedPosts(runtime.config.posts_per_tab),
    runtime.config.exclude_replies,
    runtime.config.exclude_retweets,
    account.newest_id,
  );
  let body: string;
  try {
    body = await fetchX(runtime.apiBase, runtime.token, path);
  } catch (err) {
    const message = shortError(err);
    console.error(JSON.stringify({ message: "fetch failed", account: account.display_handle, error: message }));
    await mark(runtime, key, null, message);
    await cacheSaved(runtime, key);
    throw new Error(message);
  }

  const fallback: User = {
    id: userId,
    name: account.name ?? account.display_handle,
    username: account.display_handle,
    avatar: account.avatar,
  };
  let incoming: Post[];
  try {
    incoming = parseUserTweets(body, fallback);
  } catch (err) {
    const message = err instanceof Error ? err.message : "tweets parse failed";
    await mark(runtime, key, null, message);
    await cacheSaved(runtime, key);
    throw new Error(message);
  }
  await commit(runtime, key, incoming);
  console.log(JSON.stringify({ message: "fetched", account: account.display_handle, added: incoming.length }));
}

export async function accountFresh(
  db: D1Database,
  key: string,
  now: number,
  hours: number,
  timeZone: string,
): Promise<boolean> {
  const account = await loadAccount(db, key);
  return account?.last_success_unix != null && sameSlot(account.last_success_unix, now, timeZone, hours);
}

async function lookupUser(runtime: Runtime, handle: string): Promise<User | null> {
  const body = await fetchX(runtime.apiBase, runtime.token, usersPath([handle]));
  const batch = parseUsers(body);
  return batch.users.find((user) => user.username.toLowerCase() === handle.toLowerCase()) ?? null;
}

async function rememberUser(runtime: Runtime, key: string, user: User): Promise<void> {
  await runtime.env.DB.prepare(
    "UPDATE accounts SET user_id = ?, name = ?, avatar = ?, display_handle = ? WHERE handle = ?",
  )
    .bind(user.id, user.name, user.avatar, user.username, key)
    .run();
}

async function commit(runtime: Runtime, key: string, incoming: Post[]): Promise<void> {
  const account = await loadAccount(runtime.env.DB, key);
  if (!account) throw new Error("unknown account");
  const existing = await loadPosts(runtime.env.DB, key);
  const merged = mergePosts(existing, incoming, runtime.config.max_stored_posts);
  await cacheImages(runtime.env.MEDIA, account.display_handle, merged, runtime.config.max_image_bytes);
  const newest = newestId(merged);
  const keep = new Set(merged.map((post) => post.id));
  const stmts: D1PreparedStatement[] = [];
  for (const post of merged) {
    stmts.push(upsertPost(runtime.env.DB, key, post));
  }
  const current = await runtime.env.DB.prepare("SELECT id FROM posts WHERE account = ?")
    .bind(key)
    .all<{ id: string }>();
  for (const row of current.results ?? []) {
    if (!keep.has(row.id)) {
      stmts.push(runtime.env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(row.id));
    }
  }
  stmts.push(
    runtime.env.DB.prepare(
      "UPDATE accounts SET newest_id = ?, last_success_unix = ?, last_error = NULL WHERE handle = ?",
    ).bind(newest, runtime.now(), key),
  );
  await runtime.env.DB.batch(stmts);
}

async function cacheSaved(runtime: Runtime, key: string): Promise<void> {
  const account = await loadAccount(runtime.env.DB, key);
  if (!account) return;
  const posts = await loadPosts(runtime.env.DB, key);
  if (posts.length === 0) return;
  await cacheImages(runtime.env.MEDIA, account.display_handle, posts, runtime.config.max_image_bytes);
  const stmts = posts.map((post) => upsertPost(runtime.env.DB, key, post));
  if (stmts.length > 0) await runtime.env.DB.batch(stmts);
}

async function mark(runtime: Runtime, key: string, success: number | null, error: string | null): Promise<void> {
  if (success !== null) {
    await runtime.env.DB.prepare("UPDATE accounts SET last_success_unix = ?, last_error = ? WHERE handle = ?")
      .bind(success, error, key)
      .run();
    return;
  }
  await runtime.env.DB.prepare("UPDATE accounts SET last_error = ? WHERE handle = ?").bind(error, key).run();
}

export async function loadAccount(db: D1Database, key: string): Promise<AccountRow | null> {
  return db.prepare("SELECT * FROM accounts WHERE handle = ?").bind(key).first<AccountRow>();
}

export async function loadPosts(db: D1Database, key: string): Promise<Post[]> {
  const rows = await db
    .prepare("SELECT * FROM posts WHERE account = ? ORDER BY created_at DESC, id DESC")
    .bind(key)
    .all<PostRow>();
  return (rows.results ?? []).map(rowToPost);
}

function upsertPost(db: D1Database, account: string, post: Post): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO posts (
        id, account, name, username, avatar, text, created_at, entities_json, media_json,
        like_count, retweet_count, reply_count, bookmark_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        account = excluded.account,
        name = excluded.name,
        username = excluded.username,
        avatar = excluded.avatar,
        text = excluded.text,
        created_at = excluded.created_at,
        entities_json = excluded.entities_json,
        media_json = excluded.media_json,
        like_count = excluded.like_count,
        retweet_count = excluded.retweet_count,
        reply_count = excluded.reply_count,
        bookmark_count = excluded.bookmark_count`,
    )
    .bind(
      post.id,
      account,
      post.name,
      post.username,
      post.avatar,
      post.text,
      post.created_at,
      JSON.stringify(post.entities),
      JSON.stringify(post.media),
      post.public_metrics.like_count,
      post.public_metrics.retweet_count,
      post.public_metrics.reply_count,
      post.public_metrics.bookmark_count,
    );
}

function rowToPost(row: PostRow): Post {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    avatar: row.avatar,
    text: row.text,
    created_at: row.created_at,
    entities: JSON.parse(row.entities_json) as Post["entities"],
    media: JSON.parse(row.media_json) as Post["media"],
    public_metrics: {
      like_count: row.like_count,
      retweet_count: row.retweet_count,
      reply_count: row.reply_count,
      bookmark_count: row.bookmark_count,
    },
  };
}

export function mergePosts(existing: Post[], incoming: Post[], limit: number): Post[] {
  const byId = new Map<string, Post>();
  for (const post of existing) byId.set(post.id, post);
  for (const post of incoming) {
    const prev = byId.get(post.id);
    const next = { ...post, media: post.media.map((item) => ({ ...item })), public_metrics: { ...post.public_metrics } };
    if (prev) next.media = mergeMedia(prev.media, next.media);
    byId.set(post.id, next);
  }
  const posts = [...byId.values()].sort((left, right) => {
    if (right.created_at !== left.created_at) return right.created_at - left.created_at;
    return idNum(right.id) > idNum(left.id) ? 1 : idNum(right.id) < idNum(left.id) ? -1 : 0;
  });
  const seen = new Set<string>();
  const deduped = posts.filter((post) => {
    if (seen.has(post.id)) return false;
    seen.add(post.id);
    return true;
  });
  return limit > 0 && deduped.length > limit ? deduped.slice(0, limit) : deduped;
}

function mergeMedia(previous: Media[], incoming: Media[]): Media[] {
  return incoming.map((item) => {
    if (item.local_path) return item;
    const prev = previous.find(
      (candidate) =>
        (item.media_key && candidate.media_key === item.media_key) || (item.url && candidate.url === item.url),
    );
    return prev?.local_path ? { ...item, local_path: prev.local_path } : item;
  });
}

function newestId(posts: Post[]): string | null {
  let best: string | null = null;
  for (const post of posts) {
    if (!isSnowflake(post.id)) continue;
    if (best === null || idNum(post.id) > idNum(best)) best = post.id;
  }
  return best;
}

function idNum(id: string): bigint {
  try {
    return BigInt(id);
  } catch {
    return 0n;
  }
}

export function heatScore(metrics: PublicMetrics): number {
  return metrics.like_count + metrics.retweet_count + metrics.reply_count + metrics.bookmark_count;
}

/** Hottest recent post among the given account handles, using stored public_metrics. */
export async function hottestRecentPost(
  db: D1Database,
  accounts: string[],
  sinceUnix: number,
): Promise<(Post & { account: string; heat: number }) | null> {
  if (accounts.length === 0) return null;
  const keys = accounts.map((handle) => handle.toLowerCase());
  const placeholders = keys.map(() => "?").join(", ");
  const row = await db
    .prepare(
      `SELECT *, (like_count + retweet_count + reply_count + bookmark_count) AS heat
       FROM posts
       WHERE account IN (${placeholders}) AND created_at >= ?
       ORDER BY heat DESC, created_at DESC, id DESC
       LIMIT 1`,
    )
    .bind(...keys, sinceUnix)
    .first<PostRow & { heat: number }>();
  if (!row) return null;
  return { ...rowToPost(row), account: row.account, heat: row.heat };
}

export { emptyMetrics };
