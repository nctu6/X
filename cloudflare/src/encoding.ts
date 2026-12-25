export interface Encoded {
  raw: Uint8Array;
  gzip: Uint8Array | null;
  br: Uint8Array | null;
  etag_raw: string;
  etag_gzip: string;
  etag_br: string;
}

export function cacheControl(secs: number): string {
  return secs === 0 ? "private, no-cache" : `private, max-age=${secs}`;
}

export async function encodeBody(raw: Uint8Array): Promise<Encoded> {
  const hash = fnv1a64(raw);
  const gzip = await compress(raw, "gzip");
  const br = await compressBrotli(raw);
  return {
    raw,
    gzip: gzip && gzip.byteLength < raw.byteLength ? gzip : null,
    br: br && br.byteLength < raw.byteLength ? br : null,
    etag_raw: `"${hash}"`,
    etag_gzip: `"${hash}-gzip"`,
    etag_br: `"${hash}-br"`,
  };
}

export function fnv1a64(data: Uint8Array): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of data) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}

async function compress(data: Uint8Array, format: "gzip" | "deflate"): Promise<Uint8Array | null> {
  try {
    const stream = new Blob([data]).stream().pipeThrough(new CompressionStream(format));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

async function compressBrotli(data: Uint8Array): Promise<Uint8Array | null> {
  try {
    const { brotliCompress } = await import("node:zlib");
    const { promisify } = await import("node:util");
    const compressed = await promisify(brotliCompress)(data);
    return new Uint8Array(compressed);
  } catch {
    try {
      const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("br" as "gzip"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
      return null;
    }
  }
}

export type Coding = "br" | "gzip" | "identity";

export function chooseEncoding(header: string | null): Coding {
  if (!header) return "identity";
  let br: number | null = null;
  let gzip: number | null = null;
  let star: number | null = null;
  for (const part of header.split(",")) {
    const pieces = part.trim().split(";");
    const name = (pieces[0] ?? "").trim().toLowerCase();
    if (!name) continue;
    let quality = 1000;
    for (const piece of pieces.slice(1)) {
      const trimmed = piece.trim();
      if (trimmed.startsWith("q=")) quality = parseQ(trimmed.slice(2));
    }
    if (name === "br") br = quality;
    else if (name === "gzip") gzip = quality;
    else if (name === "*") star = quality;
  }
  const brQ = br ?? star ?? 0;
  const gzipQ = gzip ?? star ?? 0;
  if ((br !== null || star !== null) && brQ > 0 && brQ >= gzipQ) return "br";
  if (gzipQ > 0) return "gzip";
  return "identity";
}

function parseQ(value: string): number {
  const text = value.trim();
  if (text === "1" || text === "1.0" || text === "1.00" || text === "1.000") return 1000;
  const [wholeRaw, frac = ""] = text.split(".");
  const whole = Number(wholeRaw ?? "0");
  if (!Number.isFinite(whole) || whole >= 1) return whole >= 1 ? 1000 : 0;
  let quality = 0;
  for (let index = 0; index < Math.min(3, frac.length); index++) {
    const ch = frac[index] ?? "";
    if (ch < "0" || ch > "9") return 0;
    quality += (ch.charCodeAt(0) - 48) * 10 ** (2 - index);
  }
  return quality;
}

export function ifNoneMatch(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some((part) => {
    const value = part.trim();
    return value === "*" || value === etag;
  });
}
