import { zonedParts } from "./model";

export const DEFAULT_REFRESH_HOURS = 24;

export function validRefreshHours(hours: number): boolean {
  return hours > 0 && 24 % hours === 0;
}

export interface Slot {
  year: number;
  month: number;
  day: number;
  window: number;
}

export function slotAt(unix: number, timeZone: string, hours: number): Slot | null {
  if (!Number.isFinite(unix)) return null;
  const parts = zonedParts(new Date(unix * 1000), timeZone);
  const length = validRefreshHours(hours) ? hours : DEFAULT_REFRESH_HOURS;
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    window: Math.floor(parts.hour / length),
  };
}

export function sameSlot(left: number, right: number, timeZone: string, hours: number): boolean {
  const a = slotAt(left, timeZone, hours);
  const b = slotAt(right, timeZone, hours);
  return (
    a !== null &&
    b !== null &&
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.window === b.window
  );
}
