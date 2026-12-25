import { describe, expect, it } from "vitest";
import { sameSlot, slotAt, validRefreshHours } from "../src/slot";
import { taipei } from "./helpers";

describe("slot math", () => {
  it("follows Asia/Taipei local days", () => {
    const day = (hour: number, minute: number) => taipei(2026, 10, 9, hour, minute);
    expect(sameSlot(day(0, 0), day(23, 59), "Asia/Taipei", 24)).toBe(true);
    expect(sameSlot(day(23, 59), taipei(2026, 10, 10, 0, 0), "Asia/Taipei", 24)).toBe(false);
  });

  it("splits six-hour windows", () => {
    const day = (hour: number, minute: number) => taipei(2026, 10, 9, hour, minute);
    expect(sameSlot(day(0, 0), day(5, 59), "Asia/Taipei", 6)).toBe(true);
    expect(sameSlot(day(5, 59), day(6, 0), "Asia/Taipei", 6)).toBe(false);
    expect(slotAt(day(13, 0), "Asia/Taipei", 6)?.window).toBe(2);
  });

  it("accepts only divisors of 24", () => {
    for (const hours of [1, 2, 3, 4, 6, 8, 12, 24]) expect(validRefreshHours(hours)).toBe(true);
    for (const hours of [0, 5, 7, 9, 10, 25, 48]) expect(validRefreshHours(hours)).toBe(false);
  });
});
