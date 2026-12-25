import { isHandle, safeMediaKey, type Media, type Post } from "./model";
import { allowedTwimg } from "./xapi";

export const FETCH_LIMIT = 4;
export const MEDIA_CACHE = "public, max-age=31536000, immutable";

export function displaySrc(base: string, item: Media): string {
  if (item.local_path && isPublicMediaPath(item.local_path)) {
    return base ? `${base}/${item.local_path}` : `/${item.local_path}`;
  }
  return item.url;
}

export function isPublicMediaPath(path: string): boolean {
  const parts = path.split("/");
  return (
    parts.length === 3 &&
    parts[0] === "media" &&
    isHandle(parts[1] ?? "") &&
    safeMediaFile(parts[2] ?? "")
  );
}

export function safeMediaFile(file: string): boolean {
  const dot = file.lastIndexOf(".");
  if (dot <= 0) return false;
  const stem = file.slice(0, dot);
  const ext = file.slice(dot + 1);
  return ["jpg", "jpeg", "png", "webp", "gif"].includes(ext) && safeMediaKey(stem);
}

export function mediaObjectKey(account: string, file: string): string | null {
  if (!isHandle(account) || !safeMediaFile(file)) return null;
  return `${account.toLowerCase()}/${file}`;
}

export function contentTypeFor(file: string): string {
  if (file.endsWith(".png")) return "image/png";
  if (file.endsWith(".gif")) return "image/gif";
  if (file.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

export function imageExt(bytes: Uint8Array): "jpg" | "png" | "gif" | "webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "webp";
  }
  return null;
}

export async function existingRel(
  bucket: R2Bucket,
  account: string,
  key: string,
): Promise<string | null> {
  if (!safeMediaKey(key)) return null;
  for (const ext of ["jpg", "jpeg", "png", "webp", "gif"]) {
    const objectKey = `${account}/${key}.${ext}`;
    const head = await bucket.head(objectKey);
    if (head) return `media/${account}/${key}.${ext}`;
  }
  return null;
}

export async function cacheImages(
  bucket: R2Bucket,
  accountRaw: string,
  posts: Post[],
  maxBytes: number,
): Promise<void> {
  if (maxBytes === 0 || posts.length === 0) return;
  const account = accountRaw.trim().replace(/^@/, "").toLowerCase();
  if (!isHandle(account)) return;

  for (const post of posts) {
    for (const media of post.media) {
      media.local_path = await existingRel(bucket, account, media.media_key);
    }
  }

  const jobs: Array<{ key: string; url: string }> = [];
  const seen = new Set<string>();
  for (const post of posts) {
    for (const media of post.media) {
      if (media.local_path || !safeMediaKey(media.media_key)) continue;
      const url = media.remote_url || media.url;
      if (!allowedTwimg(url) || seen.has(media.media_key)) continue;
      seen.add(media.media_key);
      jobs.push({ key: media.media_key, url });
    }
  }
  if (jobs.length === 0) return;

  const saved = new Map<string, string>();
  let index = 0;
  async function worker(): Promise<void> {
    while (index < jobs.length) {
      const job = jobs[index++];
      if (!job) return;
      try {
        const rel = await downloadAndStore(bucket, account, job.key, job.url, maxBytes);
        if (rel) saved.set(job.key, rel);
      } catch (err) {
        console.error(JSON.stringify({ message: "image download failed", media: job.key, error: String(err) }));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(FETCH_LIMIT, jobs.length) }, () => worker()));

  for (const post of posts) {
    for (const media of post.media) {
      const rel = saved.get(media.media_key);
      if (rel) media.local_path = rel;
    }
  }
}

export async function downloadAndStore(
  bucket: R2Bucket,
  account: string,
  key: string,
  url: string,
  maxBytes: number,
): Promise<string | null> {
  if (!allowedTwimg(url)) throw new Error("image host is not allowed");
  const existing = await existingRel(bucket, account, key);
  if (existing) return existing;

  const response = await fetch(url, {
    headers: { Accept: "image/*" },
    redirect: "manual",
  });
  if (!response.ok || !response.body) {
    throw new Error(`image download failed (${response.status})`);
  }
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error("image is larger than max_image_bytes");
  }

  const bytes = await readLimited(response.body, maxBytes);
  const ext = imageExt(bytes);
  if (!ext) throw new Error("image is not a jpeg, png, gif, or webp");
  const objectKey = `${account}/${key}.${ext}`;
  await bucket.put(objectKey, bytes, {
    httpMetadata: { contentType: contentTypeFor(`x.${ext}`), cacheControl: MEDIA_CACHE },
  });
  return `media/${account}/${key}.${ext}`;
}

async function readLimited(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("image is larger than max_image_bytes");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
