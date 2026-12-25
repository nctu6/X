export interface User {
  id: string;
  name: string;
  username: string;
  avatar: string | null;
}

export interface Entity {
  start: number;
  end: number;
  href: string;
  label: string | null;
}

export interface Media {
  kind: string;
  url: string;
  remote_url: string;
  local_path: string | null;
  video_url: string | null;
  media_key: string;
  alt: string | null;
  width: number | null;
  height: number | null;
}

export interface PublicMetrics {
  like_count: number;
  retweet_count: number;
  reply_count: number;
  bookmark_count: number;
}

export interface Post {
  id: string;
  name: string;
  username: string;
  avatar: string | null;
  text: string;
  created_at: number;
  entities: Entity[];
  media: Media[];
  public_metrics: PublicMetrics;
}

export interface TabView {
  id: string;
  label: string;
  posts: Post[];
  updated_at: number | null;
  message: string | null;
}

export function emptyMetrics(): PublicMetrics {
  return { like_count: 0, retweet_count: 0, reply_count: 0, bookmark_count: 0 };
}

export function safeMediaKey(key: string): boolean {
  return (
    key.length >= 1 &&
    key.length <= 64 &&
    /^[A-Za-z0-9_]+$/.test(key)
  );
}

export function isHandle(username: string): boolean {
  return username.length >= 1 && username.length <= 15 && /^[A-Za-z0-9_]+$/.test(username);
}

export function isSnowflake(id: string): boolean {
  return id.length >= 1 && id.length <= 30 && /^[0-9]+$/.test(id);
}

export function statusUrl(username: string, id: string): string {
  return isHandle(username)
    ? `https://x.com/${username}/status/${id}`
    : `https://x.com/i/status/${id}`;
}

export function profileUrl(username: string): string | null {
  return isHandle(username) ? `https://x.com/${username}` : null;
}

export function parseRfc3339(value: string): number | null {
  if (value.length < 20) return null;
  if (
    value[4] !== "-" ||
    value[7] !== "-" ||
    (value[10] !== "T" && value[10] !== "t") ||
    value[13] !== ":" ||
    value[16] !== ":"
  ) {
    return null;
  }
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const hour = Number(value.slice(11, 13));
  const minute = Number(value.slice(14, 16));
  const second = Number(value.slice(17, 19));
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    hour < 0 ||
    hour >= 24 ||
    minute < 0 ||
    minute >= 60 ||
    second < 0 ||
    second > 60
  ) {
    return null;
  }
  if (!rfc3339Suffix(value.slice(19))) return null;
  const days = daysFromCivil(year, month, day);
  if (days === null) return null;
  return days * 86400 + hour * 3600 + minute * 60 + Math.min(second, 59);
}

function rfc3339Suffix(rest: string): boolean {
  if (rest === "Z" || rest === "z") return true;
  if (!rest.startsWith(".")) return false;
  const digits = rest.endsWith("Z") || rest.endsWith("z") ? rest.slice(1, -1) : "";
  return digits.length > 0 && /^[0-9]+$/.test(digits);
}

export function formatRfc3339(secs: number): string {
  if (secs < 0) return "1970-01-01T00:00:00Z";
  const days = Math.floor(secs / 86400);
  const rem = secs % 86400;
  const [year, month, day] = civilFromDays(days);
  const hour = Math.floor(rem / 3600);
  const minute = Math.floor((rem % 3600) / 60);
  const second = rem % 60;
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}T${pad(hour, 2)}:${pad(minute, 2)}:${pad(second, 2)}Z`;
}

export interface DisplayZone {
  timeZone: string;
  label: string | null;
}

export function formatLocal(secs: number, zone: DisplayZone): string {
  const date = new Date(Math.max(secs, 0) * 1000);
  const parts = zonedParts(date, zone.timeZone);
  const stamp = `${pad(parts.year, 4)}-${pad(parts.month, 2)}-${pad(parts.day, 2)} ${pad(parts.hour, 2)}:${pad(parts.minute, 2)}`;
  if (zone.label) return `${stamp} ${zone.label}`;
  return `${stamp} UTC${offsetLabel(date, zone.timeZone)}`;
}

export function zonedParts(
  date: Date,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const bag: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour: Number(bag.hour),
    minute: Number(bag.minute),
    second: Number(bag.second),
  };
}

export function localDate(unix: number, timeZone: string): string {
  const parts = zonedParts(new Date(unix * 1000), timeZone);
  return `${pad(parts.year, 4)}-${pad(parts.month, 2)}-${pad(parts.day, 2)}`;
}

function offsetLabel(date: Date, timeZone: string): string {
  const utc = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
  );
  const parts = zonedParts(date, timeZone);
  const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const minutes = Math.round((local - utc) / 60000);
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `${sign}${pad(Math.floor(abs / 60), 2)}:${pad(abs % 60, 2)}`;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

function monthLen(year: number, month: number): number {
  switch (month) {
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      return 31;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 2:
      return isLeap(year) ? 29 : 28;
    default:
      return 0;
  }
}

function isLeap(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysFromCivil(year: number, month: number, day: number): number | null {
  if (year < 1970 || year > 9999 || month < 1 || month > 12 || day < 1 || day > monthLen(year, month)) {
    return null;
  }
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const monthPrime = month > 2 ? month - 3 : month + 9;
  const dayOfYear = Math.floor((153 * monthPrime + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

function civilFromDays(z0: number): [number, number, number] {
  let z = z0 + 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const dayOfEra = z - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365,
  );
  const y = yearOfEra + era * 400;
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthPrime = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthPrime + 2) / 5) + 1;
  const month = monthPrime < 10 ? monthPrime + 3 : monthPrime - 9;
  const year = month <= 2 ? y + 1 : y;
  return [year, month, day];
}
