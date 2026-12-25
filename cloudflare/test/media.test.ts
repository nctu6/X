import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { downloadAndStore, imageExt, mediaObjectKey, safeMediaFile } from "../src/images";
import { JPEG } from "./helpers";

describe("media validation and serving", () => {
  it("accepts jpeg/png/gif/webp magic and rejects other names", () => {
    expect(imageExt(JPEG)).toBe("jpg");
    expect(imageExt(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("png");
    expect(imageExt(new TextEncoder().encode("GIF89a...."))).toBe("gif");
    const webp = new Uint8Array(12);
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    expect(imageExt(webp)).toBe("webp");
    expect(imageExt(new TextEncoder().encode("not an image"))).toBeNull();
    expect(safeMediaFile("3_1.jpg")).toBe(true);
    expect(safeMediaFile("../secret")).toBe(false);
    expect(mediaObjectKey("bbcworld", "3_1.jpg")).toBe("bbcworld/3_1.jpg");
    expect(mediaObjectKey("bbcworld", "..%2Fsecret")).toBeNull();
  });

  it("stores a valid image in R2 and rejects oversized or non-image bodies", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("too-big")) {
        return new Response(JPEG, { headers: { "content-length": "9000000" } });
      }
      if (url.includes("evil")) return new Response("not an image");
      return new Response(JPEG);
    };
    try {
      const rel = await downloadAndStore(
        env.MEDIA,
        "example",
        "3_1",
        "https://pbs.twimg.com/media/abc.jpg",
        8_000_000,
      );
      expect(rel).toBe("media/example/3_1.jpg");
      const stored = await env.MEDIA.get("example/3_1.jpg");
      expect(stored).not.toBeNull();
      await expect(
        downloadAndStore(env.MEDIA, "example", "3_2", "https://pbs.twimg.com/media/too-big.jpg", 8_000_000),
      ).rejects.toThrow(/max_image_bytes/);
      await expect(
        downloadAndStore(env.MEDIA, "example", "3_3", "https://pbs.twimg.com/media/evil.jpg", 8_000_000),
      ).rejects.toThrow(/jpeg, png, gif, or webp/);
    } finally {
      globalThis.fetch = original;
    }
  });
});
