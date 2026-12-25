import type { Footer, SiteConfig } from "./config";
import { encodeBody, type Encoded } from "./encoding";
import { displaySrc } from "./images";
import {
  formatLocal,
  formatRfc3339,
  profileUrl,
  statusUrl,
  type DisplayZone,
  type Entity,
  type Post,
  type TabView,
} from "./model";
import { escapeHtml, utf16Len, utf16Slice } from "./utf16";

export async function renderPage(config: SiteConfig, view: TabView): Promise<Encoded> {
  return encodeBody(new TextEncoder().encode(pageHtml(config, view)));
}

export async function renderFragment(config: SiteConfig, view: TabView): Promise<Encoded> {
  return encodeBody(new TextEncoder().encode(fragmentHtml(config.base_path, displayZone(config), view)));
}

export async function renderTabJson(base: string, view: TabView): Promise<Encoded> {
  return encodeBody(new TextEncoder().encode(JSON.stringify(tabJson(base, view))));
}

export function renderHealth(config: SiteConfig): string {
  return JSON.stringify({ ok: true, timezone: config.timezone, data_dir: config.data_dir });
}

function displayZone(config: SiteConfig): DisplayZone {
  return { timeZone: config.timezone, label: config.timezone_label };
}

function tabJson(base: string, view: TabView) {
  return {
    id: view.id,
    label: view.label,
    updated_at: view.updated_at === null ? null : formatRfc3339(view.updated_at),
    stale: view.message !== null,
    error: view.message,
    posts: view.posts.map((post) => ({
      id: post.id,
      username: post.username,
      name: post.name,
      avatar: post.avatar,
      text: post.text,
      created_at: formatRfc3339(post.created_at),
      url: statusUrl(post.username, post.id),
      public_metrics: post.public_metrics,
      media: post.media.map((item) => ({
        type: item.kind,
        url: displaySrc(base, item),
        remote_url: item.remote_url || item.url,
        local_path: item.local_path,
        video_url: item.video_url,
        alt: item.alt,
        width: item.width,
        height: item.height,
      })),
    })),
  };
}

function pageHtml(config: SiteConfig, view: TabView): string {
  let html = "";
  html += "<!DOCTYPE html><html lang=\"zh-Hant\"><head><meta charset=\"utf-8\">";
  html += "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">";
  html += "<meta name=\"color-scheme\" content=\"light dark\">";
  html +=
    "<meta name=\"description\" content=\"彙整台灣新聞與 X 公開貼文。分辨發文與本站更新時間，查停班停課請核對各縣市政府公告。\">";
  html +=
    "<link rel=\"icon\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='2' fill='%23b8421a'/%3E%3Cpath stroke='white' stroke-width='1.6' d='M4.5 4.5l7 7M11.5 4.5l-7 7'/%3E%3C/svg%3E\">";
  html += "<link rel=\"canonical\" href=\"https://x.0x6.ai/\">";
  html += "<title>台灣新聞與停班停課查詢｜X 動態新聞</title><style>";
  html += CSS;
  html += "</style></head><body data-base=\"";
  html += escapeHtml(config.base_path);
  html += "\" data-first=\"";
  html += escapeHtml(view.id);
  html += "\"><header><h1><a class=\"brand\" href=\"#";
  html += view.id;
  html += "\">X 動態新聞</a></h1></header><nav aria-label=\"主題\">";
  for (const tab of config.tabs) {
    html += "<a href=\"#";
    html += tab.id;
    html += "\"";
    if (tab.id === view.id) html += " aria-current=\"page\"";
    html += ">";
    html += escapeHtml(tab.label);
    html += "</a>";
  }
  html += "</nav><main>";
  html +=
    "<details class=\"guide\"><summary>貼文怎麼選？如何查證新聞？</summary>" +
    "<p>每個主題各有一份 X 公開帳號清單。本站合併這些帳號的貼文，同一則只列一次，按發文時間由新到舊排列。排在前面只表示發得較晚。</p>" +
    "<h2>看到轉傳的消息，先核對三件事</h2>" +
    "<ol><li>看作者。點帳號確認發文者，再點「貼文發布」的時間，查看原文和後續更正。</li>" +
    "<li>看日期。「本站更新」是這個分頁更新的時間。遇到舊聞重傳，請回到原文找事件發生的日期。</li>" +
    "<li>看範圍。例如新北某條路施工，先核對路名、路段和時段，再到<a href=\"https://atc.0x6.ai/\" target=\"_blank\" rel=\"noopener noreferrer\">巷口有動靜</a>對照核准施工資料。</li></ol>" +
    "<p>想找藝人或女團的 X 官方帳號，可以查<a href=\"https://galaxy.0x6.ai/\" target=\"_blank\" rel=\"noopener noreferrer\">白月光的藝人名錄</a>。想跟著步驟試跑模型，請看<a href=\"https://blog.0x6.ai/\" target=\"_blank\" rel=\"noopener noreferrer\">AI 實作筆記</a>。</p></details>";
  for (const tab of config.tabs) {
    html += "<section class=\"panel\" id=\"";
    html += tab.id;
    html += "\"";
    if (tab.id !== view.id) html += " hidden";
    html += ">";
    if (tab.id === view.id) html += fragmentHtml(config.base_path, displayZone(config), view);
    else html += "<p class=\"empty\">Open this tab to load posts.</p>";
    html += "</section>";
  }
  html += "</main>";
  if (config.footer) {
    html += "<footer>";
    html += footerHtml(config.footer);
    html += "</footer>";
  }
  html += "<script>";
  html += SCRIPT;
  html += "</script></body></html>";
  return html;
}

function footerHtml(footer: Footer): string {
  let html = "";
  if (footer.text || footer.links.length > 0) html += creditsHtml(footer);
  if (footer.note) html += `<p class="note">${escapeHtml(footer.note)}</p>`;
  return html;
}

function creditsHtml(footer: Footer): string {
  let html = "<p class=\"credits\">";
  if (footer.text) {
    html += "<span>";
    html += footer.url ? extLink(footer.url, footer.text) : escapeHtml(footer.text);
    html += "</span>";
  }
  if (footer.links.length > 0) {
    if (footer.text) html += " ";
    html += "<span class=\"footer-links\">";
    footer.links.forEach((link, index) => {
      if (index > 0) html += " · ";
      html += extLink(link.url, link.label);
    });
    html += "</span>";
  }
  html += "</p>";
  return html;
}

function extLink(url: string, label: string): string {
  const extra = url.startsWith("mailto:") ? "\">" : "\" target=\"_blank\" rel=\"noopener noreferrer\">";
  return `<a href="${escapeHtml(url)}${extra}${escapeHtml(label)}</a>`;
}

function timeHtml(secs: number, zone: DisplayZone): string {
  return `<time datetime="${formatRfc3339(secs)}">${escapeHtml(formatLocal(secs, zone))}</time>`;
}

export function fragmentHtml(base: string, zone: DisplayZone, view: TabView): string {
  let html = "";
  if (view.id === "news") {
    html +=
      "<aside class=\"notice\"><strong>台灣停班停課</strong>　" +
      "<a href=\"https://www.dgpa.gov.tw/typh/daily/nds.html\" target=\"_blank\" rel=\"noopener noreferrer\">查人事行政總處公告 ↗</a>" +
      "<p>先選對日期，再看縣市政府公布的鄉鎮、時段與適用對象。上班和上課可能有不同安排。天氣提醒不能當作停班停課公告。</p>" +
      "<p>下方時間分別是本站更新這個分頁、作者在 X 發布貼文的時間。點發布時間可看原帖。</p></aside>";
  }
  if (view.message) html += `<p class="banner" role="status">${escapeHtml(view.message)}</p>`;
  if (view.updated_at !== null) html += `<p class="meta">本站更新 ${timeHtml(view.updated_at, zone)}</p>`;
  else html += "<p class=\"meta\">本站尚未更新這個分頁</p>";
  if (view.posts.length === 0) html += "<p class=\"empty\">No recent posts.</p>";
  for (const post of view.posts) html += postHtml(post, base, zone);
  return html;
}

function postHtml(post: Post, base: string, zone: DisplayZone): string {
  let html = "<article><div class=\"by\">";
  if (post.avatar) {
    html += `<img class="avatar" alt="" width="36" height="36" src="${escapeHtml(post.avatar)}">`;
  }
  const profile = profileUrl(post.username);
  if (profile) {
    html += `<a class="name" href="${escapeHtml(profile)}" target="_blank" rel="noopener noreferrer">${escapeHtml(post.name)}</a>`;
    html += `<a class="handle" href="${escapeHtml(profile)}" target="_blank" rel="noopener noreferrer">@${escapeHtml(post.username)}</a>`;
  } else {
    html += `<span class="name">${escapeHtml(post.name)}</span>`;
  }
  const permalink = statusUrl(post.username, post.id);
  html += `<a class="when" href="${escapeHtml(permalink)}" target="_blank" rel="noopener noreferrer">貼文發布 ${timeHtml(post.created_at, zone)}</a></div>`;
  if (post.text) html += `<p class="text">${linkedHtml(post.text, post.entities)}</p>`;
  if (post.media.length > 0) {
    html += `<div class="media${post.media.length > 1 ? " multi" : ""}">`;
    for (const item of post.media) {
      html += `<a href="${escapeHtml(permalink)}" target="_blank" rel="noopener noreferrer"><img loading="lazy" decoding="async" src="${escapeHtml(displaySrc(base, item))}"`;
      html += item.alt ? ` alt="${escapeHtml(item.alt)}"` : " alt=\"\"";
      if (item.width !== null) html += ` width="${item.width}"`;
      if (item.height !== null) html += ` height="${item.height}"`;
      html += "></a>";
    }
    html += "</div>";
  }
  html += "</article>";
  return html;
}

export function linkedHtml(text: string, entities: Entity[]): string {
  const total = utf16Len(text);
  const ordered = entities
    .filter((entity) => entity.start < entity.end && entity.end <= total)
    .sort((left, right) => left.start - right.start || right.end - left.end);
  let html = "";
  let cursor = 0;
  let units = 0;
  let entityIndex = 0;
  const chars: Array<{ at: number; ch: string }> = [];
  let at = 0;
  for (const ch of text) {
    chars.push({ at, ch });
    at += ch.length;
  }
  let charIndex = 0;
  while (charIndex < chars.length || entityIndex < ordered.length) {
    const entity = ordered[entityIndex];
    if (entity && entity.start < cursor) {
      entityIndex += 1;
      continue;
    }
    if (entity && entity.start === cursor) {
      const label = entity.label ?? utf16Slice(text, entity.start, entity.end);
      html += `<a href="${escapeHtml(entity.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
      cursor = entity.end;
      entityIndex += 1;
      while (charIndex < chars.length && (chars[charIndex]?.at ?? 0) < cursor) charIndex += 1;
      units = cursor;
      continue;
    }
    const item = chars[charIndex];
    if (!item) break;
    if (item.at >= units) {
      html += escapeHtml(item.ch);
      units = item.at + item.ch.length;
    }
    charIndex += 1;
    cursor = units;
  }
  return html;
}

const CSS =
  ":root{--bg:#f6f4ef;--ink:#1c1915;--muted:#6b645b;--line:#e4dfd6;--accent:#b8421a;--banner:#f3e1d4;--card:#fffdf9}" +
  "@media (prefers-color-scheme:dark){:root{--bg:#141311;--ink:#f3efe7;--muted:#a39c92;--line:#2c2925;--accent:#f0a080;--banner:#3a2a22;--card:#1c1b18}}" +
  "*{box-sizing:border-box}body{margin:0 auto;max-width:38rem;padding:1.1rem 1rem 2.5rem;background:var(--bg);color:var(--ink);" +
  "font:15px/1.45 ui-sans-serif,system-ui,-apple-system,\"Segoe UI\",Roboto,Helvetica,Arial,sans-serif}" +
  "a{color:inherit}header{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;margin-bottom:.8rem}" +
  "h1{margin:0;font:inherit}.guide{font-size:.9rem;line-height:1.7;margin:.8rem 0;color:var(--ink)}" +
  ".guide summary{font-weight:650;cursor:pointer}.guide h2{font-size:.95rem;margin:1rem 0 .3rem}" +
  ".guide p,.guide ol{margin:.5rem 0}.guide ol{padding-left:1.5em}.guide li+li{margin-top:.4em}" +
  ".guide a{color:var(--accent);text-underline-offset:.18em}" +
  ".brand{font-weight:720;letter-spacing:.04em;text-decoration:none;font-size:1.15rem}" +
  ".notice{padding:.85rem 1rem;margin:.8rem 0;background:var(--banner);border-radius:8px;line-height:1.65}" +
  ".notice p{margin:.4rem 0 0;font-size:.9rem}.notice a{text-underline-offset:.2em}.notice p:last-child{color:var(--muted);font-size:.85rem}" +
  ".meta{margin:0;color:var(--muted);font-variant-numeric:tabular-nums;font-size:.85rem}" +
  ".meta{margin:.2rem 0 .4rem}" +
  ".banner{margin:0 0 .9rem;padding:.55rem .7rem;background:var(--banner);border-radius:6px}" +
  "nav{display:flex;gap:.15rem;position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);margin:0 -1rem .4rem;padding:0 1rem}" +
  "nav a{padding:.65rem .75rem;color:var(--muted);text-decoration:none}" +
  "nav a:hover{color:var(--ink)}" +
  "nav a[aria-current=page]{color:var(--ink);box-shadow:inset 0 -2px 0 var(--accent)}" +
  ".panel{display:block}.panel[hidden]{display:none}" +
  "article{padding:.95rem 0;border-bottom:1px solid var(--line)}" +
  ".by{display:flex;flex-wrap:wrap;align-items:baseline;gap:.35rem .5rem}" +
  ".avatar{width:36px;height:36px;border-radius:50%;object-fit:cover;background:var(--line)}" +
  ".name{font-weight:650;text-decoration:none}.handle,.when{color:var(--muted);text-decoration:none;font-size:.85rem}" +
  ".when{margin-left:auto;font-variant-numeric:tabular-nums}" +
  ".handle:hover,.when:hover,.name:hover{text-decoration:underline}" +
  ".text{margin:.45rem 0 0;white-space:pre-wrap;overflow-wrap:anywhere}" +
  ".text a{color:var(--accent)}" +
  ".media{display:grid;gap:.4rem;margin-top:.6rem}.media.multi{grid-template-columns:1fr 1fr}" +
  ".media img{width:100%;height:auto;max-height:280px;object-fit:cover;border-radius:6px;background:var(--line)}" +
  ".empty{color:var(--muted)}footer{margin-top:1.2rem;color:var(--muted);font-size:.8rem}" +
  "footer a{color:var(--muted)}footer .credits,footer .note{margin:0 0 .35rem}a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}" +
  "::selection{background:#f0c2b0;color:#1c1915}";

const SCRIPT = `(function(){
var root=document.body.getAttribute("data-base")||"";
var first=document.body.getAttribute("data-first");
var links=document.querySelectorAll("nav a");
function mark(id){var i,a;for(i=0;i<links.length;i++){a=links[i];if(a.getAttribute("href")==="#"+id){a.setAttribute("aria-current","page");document.title=id==="news"?"台灣新聞與停班停課查詢｜X 動態新聞":a.textContent+"｜X 動態新聞";}else a.removeAttribute("aria-current");}}
function show(id){var nodes=document.querySelectorAll("main .panel"),i;for(i=0;i<nodes.length;i++)nodes[i].hidden=nodes[i].id!==id;mark(id);}
function load(id){show(id);var el=document.getElementById(id);if(!el)return;history.replaceState(null,"",location.pathname+location.search+"#"+id);fetch(root+"/tab/"+encodeURIComponent(id),{cache:"no-store",headers:{accept:"text/html"}}).then(function(r){if(!r.ok)throw new Error("bad");return r.text();}).then(function(html){el.innerHTML=html;}).catch(function(){el.innerHTML="<p class=\\"empty\\">Could not load this tab.</p>";});}
document.querySelector("nav").addEventListener("click",function(ev){var t=ev.target,a=t.closest?t.closest("a"):null;if(!a)return;ev.preventDefault();load(a.getAttribute("href").slice(1));});
var hash=location.hash.slice(1);
if(hash&&hash!==first&&document.getElementById(hash))load(hash);else mark(first);
})();`;
