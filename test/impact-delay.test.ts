import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { impactDelayDays, averageImpactDelayDays } from "@/lib/impact-delay";

describe("impactDelayDays", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("returns null when impactDueDate is missing", () => {
    expect(impactDelayDays({ impactDueDate: null, impactActual: null })).toBeNull();
  });

  it("returns null when impactActual is already set", () => {
    expect(
      impactDelayDays({
        impactDueDate: new Date("2026-06-01T00:00:00Z"),
        impactActual: "10% lift",
      }),
    ).toBeNull();
  });

  it("returns null when impactDueDate is in the future", () => {
    expect(
      impactDelayDays({
        impactDueDate: new Date("2026-06-20T00:00:00Z"),
        impactActual: null,
      }),
    ).toBeNull();
  });

  it("returns floored delay days when overdue", () => {
    expect(
      impactDelayDays({
        impactDueDate: new Date("2026-06-10T00:00:00Z"),
        impactActual: null,
      }),
    ).toBe(5);
  });
});

describe("averageImpactDelayDays", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("returns null when no overdue requests", () => {
    expect(averageImpactDelayDays([])).toBeNull();
  });

  it("averages the delays of overdue requests", () => {
    const result = averageImpactDelayDays([
      { impactDueDate: new Date("2026-06-10T00:00:00Z"), impactActual: null }, // 5
      { impactDueDate: new Date("2026-06-05T00:00:00Z"), impactActual: null }, // 10
      { impactDueDate: new Date("2026-06-20T00:00:00Z"), impactActual: null }, // null
      { impactDueDate: new Date("2026-06-01T00:00:00Z"), impactActual: "done" }, // null
    ]);
    expect(result).toBe(7.5);
  });
});
