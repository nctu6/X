export function utf16Len(text: string): number {
  return text.length;
}

export function utf16Slice(text: string, start: number, end: number): string {
  let out = "";
  let units = 0;
  for (const ch of text) {
    const len = ch.length;
    if (units >= end) break;
    if (units >= start && units + len <= end) out += ch;
    units += len;
  }
  return out;
}

export function escapeHtml(value: string): string {
  let out = "";
  for (const ch of value) out += escapeHtmlChar(ch);
  return out;
}

export function escapeHtmlChar(ch: string): string {
  switch (ch) {
    case "&":
      return "&amp;";
    case "<":
      return "&lt;";
    case ">":
      return "&gt;";
    case '"':
      return "&quot;";
    case "'":
      return "&#39;";
    default:
      return ch;
  }
}
