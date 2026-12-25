import { describe, expect, it } from "vitest";
import { loadSiteConfig } from "../src/config";
import { parseUserTweets } from "../src/xapi";
import { linkedHtml, renderFragment, renderPage } from "../src/render";
import { utf16Slice } from "../src/utf16";

describe("UTF-16 entity rendering and XSS", () => {
  it("slices UTF-16 ranges without splitting emoji", () => {
    const text = "hi 👋 #Rust";
    expect(utf16Slice(text, 0, 3)).toBe("hi ");
    expect(text.length).toBeGreaterThan([...text].length);
  });

  it("escapes HTML after slicing entities, including emoji hashtags", async () => {
    const wave = "hi 👋 #Rust <script>";
    const hashStart = "hi 👋 ".length;
    const body = JSON.stringify({
      data: [
        {
          id: "103",
          author_id: "42",
          text: wave,
          created_at: "2024-05-04T00:00:00Z",
          entities: { hashtags: [{ start: hashStart, end: hashStart + 5, tag: "Rust" }] },
        },
        {
          id: "100",
          author_id: "42",
          text: "Hello <script> @alice",
          created_at: "2024-05-01T12:34:56.000Z",
          entities: { mentions: [{ start: 15, end: 21, username: "alice" }] },
        },
      ],
      includes: {
        users: [{ id: "42", name: "</a><script>alert(1)</script>", username: "example" }],
      },
    });
    const posts = parseUserTweets(body, {
      id: "42",
      name: "fallback",
      username: "example",
      avatar: null,
    });
    expect(posts[0]?.entities[0]?.href).toContain("/hashtag/Rust");
    const html = linkedHtml(posts[0]!.text, posts[0]!.entities);
    expect(html).toContain("👋");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");

    const config = loadSiteConfig({
      tabs: [{ label: "News", accounts: ["example"] }],
    });
    const page = await renderPage(config, {
      id: "news",
      label: "News",
      posts,
      updated_at: 1_700_000_000,
      message: null,
    });
    const rendered = new TextDecoder().decode(page.raw);
    expect(rendered).toContain("&lt;/a&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(rendered).not.toContain("<script>alert");
    const fragment = await renderFragment(config, {
      id: "news",
      label: "News",
      posts,
      updated_at: 1_700_000_000,
      message: null,
    });
    expect(new TextDecoder().decode(fragment.raw)).not.toContain("<html");
  });
});
