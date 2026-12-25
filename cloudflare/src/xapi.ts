import {
  emptyMetrics,
  isHandle,
  isSnowflake,
  parseRfc3339,
  safeMediaKey,
  type Entity,
  type Media,
  type Post,
  type PublicMetrics,
  type User,
} from "./model";
import { utf16Len, utf16Slice } from "./utf16";

export class XError extends Error {
  constructor(
    message: string,
    readonly kind: "rate" | "status" | "network",
    readonly code?: number,
  ) {
    super(message);
  }
}

export function shortError(err: unknown): string {
  if (err instanceof XError) {
    if (err.kind === "rate") return "rate limited";
    if (err.code === 401 || err.code === 403) return "bearer token was rejected";
    if (err.kind === "network") return "network error";
    return err.message;
  }
  return err instanceof Error ? err.message : "request failed";
}

export function usersPath(names: string[]): string {
  return `/2/users/by?usernames=${names.join(",")}&user.fields=id,name,username,profile_image_url`;
}

export function tweetsPath(
  id: string,
  maxResults: number,
  excludeReplies: boolean,
  excludeRetweets: boolean,
  sinceId: string | null,
): string {
  let exclude = "";
  if (excludeReplies && excludeRetweets) exclude = "&exclude=replies,retweets";
  else if (excludeReplies) exclude = "&exclude=replies";
  else if (excludeRetweets) exclude = "&exclude=retweets";
  const since = sinceId && isSnowflake(sinceId) ? `&since_id=${sinceId}` : "";
  return `/2/users/${id}/tweets?max_results=${maxResults}&tweet.fields=author_id,created_at,entities,attachments,note_tweet,display_text_range,public_metrics&expansions=attachments.media_keys,author_id&media.fields=media_key,type,url,preview_image_url,alt_text,width,height&user.fields=id,name,username,profile_image_url${exclude}${since}`;
}

export function requestedPosts(postsPerTab: number): number {
  return Math.min(100, Math.max(5, postsPerTab));
}

export async function fetchX(base: string, token: string, path: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      redirect: "manual",
    });
  } catch (err) {
    throw new XError(err instanceof Error ? err.message : "network error", "network");
  }
  if (response.status === 429) {
    throw new XError("rate limited", "rate", 429);
  }
  const body = await response.text();
  if (!response.ok) {
    throw new XError(summarizeStatus(response.status, body), "status", response.status);
  }
  return body;
}

function summarizeStatus(code: number, body: string): string {
  if (code === 401 || code === 403) return "bearer token was rejected";
  try {
    const value = JSON.parse(body) as Record<string, unknown>;
    const detail =
      (typeof value.detail === "string" && value.detail) ||
      (typeof value.title === "string" && value.title) ||
      firstErrorDetail(value);
    if (detail) return cleanDetail(detail);
  } catch {
    // fall through
  }
  return `HTTP ${code}`;
}

function firstErrorDetail(value: Record<string, unknown>): string | null {
  const errors = value.errors;
  if (!Array.isArray(errors) || errors.length === 0) return null;
  const first = errors[0];
  if (first && typeof first === "object" && "detail" in first && typeof first.detail === "string") {
    return first.detail;
  }
  return null;
}

export function cleanDetail(value: string): string {
  let out = "";
  for (const ch of value) {
    if (out.length >= 160) break;
    out += ch < " " ? " " : ch;
  }
  const trimmed = out.trim();
  return trimmed || "request failed";
}

export interface UserBatch {
  users: User[];
  missing: string[];
}

export function parseUsers(body: string): UserBatch {
  let parsed: { data?: UserDto[]; errors?: Array<{ value?: string }> };
  try {
    parsed = JSON.parse(body) as typeof parsed;
  } catch (err) {
    throw new Error(`users: ${err instanceof Error ? err.message : "invalid json"}`);
  }
  const users: User[] = [];
  for (const user of parsed.data ?? []) {
    if (!isSnowflake(user.id) || !isHandle(user.username)) continue;
    users.push({
      id: user.id,
      name: user.name,
      username: user.username,
      avatar: user.profile_image_url && allowedTwimg(user.profile_image_url) ? user.profile_image_url : null,
    });
  }
  const missing = (parsed.errors ?? [])
    .map((item) => item.value?.trim().replace(/^@/, "") ?? "")
    .filter((value) => isHandle(value));
  return { users, missing };
}

export function parseUserTweets(body: string, fallback: User): Post[] {
  let parsed: TweetsBody;
  try {
    parsed = JSON.parse(body) as TweetsBody;
  } catch (err) {
    throw new Error(`tweets: ${err instanceof Error ? err.message : "invalid json"}`);
  }
  if (!parsed.data) {
    if (parsed.errors && parsed.errors.length > 0) {
      const detail =
        parsed.errors.map((item) => item.detail ?? item.title).find((item) => item) ?? "request failed";
      throw new Error(cleanDetail(detail));
    }
    return [];
  }
  const includes = parsed.includes ?? { users: [], media: [] };
  const users = new Map((includes.users ?? []).map((user) => [user.id, user]));
  const media = new Map((includes.media ?? []).map((item) => [item.media_key, item]));
  const posts: Post[] = [];
  for (const tweet of parsed.data) {
    const post = tweetToPost(tweet, fallback, users, media);
    if (post) posts.push(post);
  }
  return posts;
}

function tweetToPost(
  tweet: TweetDto,
  fallback: User,
  users: Map<string, UserDto>,
  media: Map<string, MediaDto>,
): Post | null {
  if (!isSnowflake(tweet.id) || !tweet.created_at) return null;
  const created = parseRfc3339(tweet.created_at);
  if (created === null) return null;
  const authorDto = tweet.author_id ? users.get(tweet.author_id) : undefined;
  const author: User = authorDto
    ? {
        id: authorDto.id,
        name: authorDto.name,
        username: authorDto.username,
        avatar:
          authorDto.profile_image_url && allowedTwimg(authorDto.profile_image_url)
            ? authorDto.profile_image_url
            : null,
      }
    : fallback;

  let text = tweet.text;
  let entities = tweet.entities ?? emptyEntities();
  let fromNote = false;
  if (tweet.note_tweet && tweet.note_tweet.text) {
    text = tweet.note_tweet.text;
    entities = tweet.note_tweet.entities ?? emptyEntities();
    fromNote = true;
  }
  if (!fromNote && tweet.display_text_range && tweet.display_text_range.length === 2) {
    const start = tweet.display_text_range[0] ?? 0;
    const end = tweet.display_text_range[1] ?? 0;
    if (end >= start) {
      const sliced = sliceUtf16(text, entities, start, end);
      text = sliced.text;
      entities = sliced.entities;
    }
  }
  if ([...text].length > 25_000) text = [...text].slice(0, 25_000).join("");
  const finalized = finalizeText(text, entitiesFrom(entities));

  const images: Media[] = [];
  for (const key of tweet.attachments?.media_keys ?? []) {
    const item = media.get(key);
    if (!item) continue;
    const imageUrl =
      item.type === "photo" ? (item.url ?? item.preview_image_url) : item.preview_image_url;
    if (!imageUrl || !allowedTwimg(imageUrl)) continue;
    const videoUrl =
      item.type === "video" || item.type === "animated_gif"
        ? item.url && allowedVideo(item.url)
          ? item.url
          : null
        : null;
    images.push({
      kind: mediaKind(item.type),
      url: imageUrl,
      remote_url: imageUrl,
      local_path: null,
      video_url: videoUrl,
      media_key: safeMediaKey(item.media_key) ? item.media_key : "",
      alt: item.alt_text ? [...item.alt_text].slice(0, 300).join("") : null,
      width: item.width && item.width >= 1 && item.width < 20_000 ? item.width : null,
      height: item.height && item.height >= 1 && item.height < 20_000 ? item.height : null,
    });
    if (images.length === 4) break;
  }

  return {
    id: tweet.id,
    name: author.name,
    username: author.username,
    avatar: author.avatar,
    text: finalized.text,
    created_at: created,
    entities: finalized.entities,
    media: images,
    public_metrics: metricsFrom(tweet.public_metrics),
  };
}

function metricsFrom(raw: TweetDto["public_metrics"]): PublicMetrics {
  const metrics = emptyMetrics();
  if (!raw) return metrics;
  metrics.like_count = nonNeg(raw.like_count);
  metrics.retweet_count = nonNeg(raw.retweet_count);
  metrics.reply_count = nonNeg(raw.reply_count);
  metrics.bookmark_count = nonNeg(raw.bookmark_count);
  return metrics;
}

function nonNeg(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function mediaKind(kind: string): string {
  return kind && kind.length <= 20 && /^[a-z_]+$/.test(kind) ? kind : "media";
}

interface RawEntity {
  start: number;
  end: number;
  data: { hidden: true } | { hidden: false; href: string; label: string | null };
}

function entitiesFrom(entities: EntitiesDto): RawEntity[] {
  const out: RawEntity[] = [];
  for (const url of entities.urls ?? []) {
    if (url.media_key) {
      out.push({ start: url.start, end: url.end, data: { hidden: true } });
      continue;
    }
    let href: string | null = null;
    if (url.expanded_url) href = safeHttpUrl(url.expanded_url) ? url.expanded_url : null;
    else if (url.url && safeHttpUrl(url.url)) href = url.url;
    if (!href) continue;
    out.push({
      start: url.start,
      end: url.end,
      data: { hidden: false, href, label: url.display_url ? url.display_url : null },
    });
  }
  for (const mention of entities.mentions ?? []) {
    if (isHandle(mention.username)) {
      out.push({
        start: mention.start,
        end: mention.end,
        data: { hidden: false, href: `https://x.com/${mention.username}`, label: null },
      });
    }
  }
  for (const tag of entities.hashtags ?? []) {
    if (validTag(tag.tag)) {
      out.push({
        start: tag.start,
        end: tag.end,
        data: { hidden: false, href: `https://x.com/hashtag/${pathEncode(tag.tag)}`, label: null },
      });
    }
  }
  for (const tag of entities.cashtags ?? []) {
    if (validTag(tag.tag)) {
      out.push({
        start: tag.start,
        end: tag.end,
        data: {
          hidden: false,
          href: `https://x.com/search?q=%24${pathEncode(tag.tag)}`,
          label: null,
        },
      });
    }
  }
  return out;
}

function validTag(tag: string): boolean {
  return tag.length > 0 && tag.length <= 80 && /^[A-Za-z0-9_]+$/.test(tag);
}

function pathEncode(value: string): string {
  let out = "";
  for (const byte of new TextEncoder().encode(value)) {
    if (
      (byte >= 48 && byte <= 57) ||
      (byte >= 65 && byte <= 90) ||
      (byte >= 97 && byte <= 122) ||
      byte === 95 ||
      byte === 45
    ) {
      out += String.fromCharCode(byte);
    } else {
      out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return out;
}

function sliceUtf16(
  text: string,
  entities: EntitiesDto,
  start: number,
  end: number,
): { text: string; entities: EntitiesDto } {
  const total = utf16Len(text);
  const from = Math.min(start, total);
  const to = Math.max(from, Math.min(end, total));
  const keep = (entityStart: number, entityEnd: number) =>
    entityStart >= from && entityEnd <= to && entityStart < entityEnd;
  const shifted: EntitiesDto = {
    hashtags: (entities.hashtags ?? []).filter((item) => keep(item.start, item.end)).map(shift(from)),
    mentions: (entities.mentions ?? []).filter((item) => keep(item.start, item.end)).map(shift(from)),
    urls: (entities.urls ?? []).filter((item) => keep(item.start, item.end)).map(shift(from)),
    cashtags: (entities.cashtags ?? []).filter((item) => keep(item.start, item.end)).map(shift(from)),
  };
  return { text: utf16Slice(text, from, to), entities: shifted };
}

function shift<T extends { start: number; end: number }>(from: number): (item: T) => T {
  return (item) => ({ ...item, start: item.start - from, end: item.end - from });
}

function finalizeText(text: string, entities: RawEntity[]): { text: string; entities: Entity[] } {
  const total = utf16Len(text);
  let hidden: Array<[number, number]> = [];
  for (const entity of entities) {
    if (entity.data.hidden && entity.start < entity.end) {
      hidden.push([Math.min(entity.start, total), Math.min(entity.end, total)]);
    }
  }
  hidden.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  hidden = mergeRanges(hidden);
  const last = hidden[hidden.length - 1];
  if (last && utf16OnlyWs(text, last[1], total)) {
    hidden.pop();
    hidden.push([trimWsBefore(text, last[0]), total]);
    hidden = mergeRanges(hidden);
  }

  const map = new Array<number>(total + 1).fill(0);
  let newText = "";
  let newUnits = 0;
  let oldUnits = 0;
  for (const ch of text) {
    const len = ch.length;
    const hiddenChar = rangesOverlap(hidden, oldUnits, oldUnits + len);
    for (let step = 0; step < len; step++) map[oldUnits + step] = newUnits;
    if (!hiddenChar) {
      newText += ch;
      newUnits += len;
    }
    oldUnits += len;
  }
  map[total] = newUnits;

  const links: Entity[] = [];
  for (const entity of entities) {
    if (entity.data.hidden) continue;
    if (entity.start >= entity.end || entity.end > total) continue;
    if (rangesOverlap(hidden, entity.start, entity.end)) continue;
    const start = map[entity.start] ?? 0;
    const end = map[entity.end] ?? 0;
    if (start < end) {
      links.push({ start, end, href: entity.data.href, label: entity.data.label });
    }
  }
  return { text: newText, entities: links };
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [start, end] of ranges) {
    const last = out[out.length - 1];
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
      continue;
    }
    out.push([start, end]);
  }
  return out;
}

function rangesOverlap(ranges: Array<[number, number]>, start: number, end: number): boolean {
  return ranges.some(([left, right]) => start < right && end > left);
}

function utf16OnlyWs(text: string, start: number, end: number): boolean {
  let units = 0;
  for (const ch of text) {
    const len = ch.length;
    if (units >= end) break;
    if (units >= start && !/\s/.test(ch)) return false;
    units += len;
  }
  return true;
}

function trimWsBefore(text: string, start: number): number {
  let units = 0;
  let lastSolid = 0;
  for (const ch of text) {
    const len = ch.length;
    if (units >= start) break;
    if (!/\s/.test(ch)) lastSolid = units + len;
    units += len;
  }
  return lastSolid;
}

export function allowedVideo(url: string): boolean {
  if (!url.startsWith("https://")) return false;
  const rest = url.slice(8);
  const slash = rest.indexOf("/");
  if (slash < 0) return false;
  const host = rest.slice(0, slash);
  const path = rest.slice(slash + 1);
  if (host !== "video.twimg.com" && host !== "pbs.twimg.com" && host !== "ton.twimg.com") return false;
  return path.length > 0 && !path.includes("..") && safeGraphic(url);
}

export function allowedTwimg(url: string): boolean {
  if (!url.startsWith("https://")) return false;
  const rest = url.slice(8);
  const slash = rest.indexOf("/");
  if (slash < 0) return false;
  const host = rest.slice(0, slash);
  const path = rest.slice(slash + 1);
  if (host !== "pbs.twimg.com" && host !== "ton.twimg.com") return false;
  if (!path || path.includes("..")) return false;
  return safeGraphic(url);
}

export function safeHttpUrl(url: string): boolean {
  const rest = url.startsWith("https://") ? url.slice(8) : url.startsWith("http://") ? url.slice(7) : null;
  if (!rest || rest.startsWith("/") || rest.startsWith(".")) return false;
  return safeGraphic(url);
}

function safeGraphic(url: string): boolean {
  for (let i = 0; i < url.length; i++) {
    const code = url.charCodeAt(i);
    if (code < 0x21 || code > 0x7e) return false;
    const ch = url[i];
    if (ch === '"' || ch === "'" || ch === "<" || ch === ">" || ch === "\\" || ch === "`") return false;
  }
  return true;
}

function emptyEntities(): EntitiesDto {
  return { hashtags: [], mentions: [], urls: [], cashtags: [] };
}

interface UserDto {
  id: string;
  name: string;
  username: string;
  profile_image_url?: string;
}

interface TweetsBody {
  data?: TweetDto[];
  includes?: { users?: UserDto[]; media?: MediaDto[] };
  errors?: Array<{ detail?: string; title?: string }>;
}

interface TweetDto {
  id: string;
  text: string;
  created_at?: string;
  author_id?: string;
  entities?: EntitiesDto;
  attachments?: { media_keys?: string[] };
  note_tweet?: { text: string; entities?: EntitiesDto };
  display_text_range?: number[];
  public_metrics?: {
    like_count?: number;
    retweet_count?: number;
    reply_count?: number;
    bookmark_count?: number;
  };
}

interface EntitiesDto {
  hashtags?: Array<{ start: number; end: number; tag: string }>;
  mentions?: Array<{ start: number; end: number; username: string }>;
  urls?: Array<{
    start: number;
    end: number;
    url?: string;
    expanded_url?: string;
    display_url?: string;
    media_key?: string;
  }>;
  cashtags?: Array<{ start: number; end: number; tag: string }>;
}

interface MediaDto {
  media_key: string;
  type: string;
  url?: string;
  preview_image_url?: string;
  alt_text?: string;
  width?: number;
  height?: number;
}
