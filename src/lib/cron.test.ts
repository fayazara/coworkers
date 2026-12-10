import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { describeCron, nextRun, parseCron, runsBetween } from "./cron"
import type { Cron } from "./cron"

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

function cron(expr: string): Cron {
  const c = parseCron(expr)
  if (!c) throw new Error(`did not parse: ${expr}`)
  return c
}

const utc = (iso: string) => Date.parse(iso)
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())
const sorted = (s: Set<number>) => [...s].sort((a, b) => a - b)

describe("parseCron", () => {
  it.each([
    "* * * * *",
    "*/15 * * * *",
    "0 9 * * 1-5",
    "0,30 8-18/2 1,15 * 0",
    "  0  9 *  * *  ",
    "0 0 1 1 *",
    "59 23 31 12 6",
    "0 9 * * 7",
  ])("accepts %j", (expr) => {
    expect(parseCron(expr)).not.toBeNull()
  })

  it.each([
    ["too few fields", "* * * *"],
    ["too many fields", "* * * * * *"],
    ["empty", ""],
    ["whitespace", "   "],
    ["zero step", "*/0 * * * *"],
    ["negative step", "*/-1 * * * *"],
    ["fractional step", "*/1.5 * * * *"],
    ["word", "every * * * *"],
    ["named month", "0 0 1 JAN *"],
    ["named day", "0 0 * * MON"],
    ["open range end", "1-x * * * *"],
    ["question mark", "0 0 ? * *"],
  ])("rejects %s", (_name, expr) => {
    expect(parseCron(expr)).toBeNull()
  })

  it("expands lists, ranges and steps", () => {
    const c = cron("0,30 8-18/2 1,15 */3 1-5")
    expect(sorted(c.minute.values)).toEqual([0, 30])
    expect(sorted(c.hour.values)).toEqual([8, 10, 12, 14, 16, 18])
    expect(sorted(c.dom.values)).toEqual([1, 15])
    expect(sorted(c.month.values)).toEqual([1, 4, 7, 10])
    expect(sorted(c.dow.values)).toEqual([1, 2, 3, 4, 5])
  })

  it("runs a stepped single value to the end of the field", () => {
    // "5/20" in minutes means 5, 25, 45, as in Vixie cron.
    expect(sorted(cron("5/20 * * * *").minute.values)).toEqual([5, 25, 45])
  })

  it("marks only a bare * as unrestricted", () => {
    const c = cron("* * * * */1")
    expect(c.minute.any).toBe(true)
    expect(c.dow.any).toBe(false)
    expect(c.dow.values.size).toBe(7)
  })

  it("reads day 7 as Sunday", () => {
    expect(sorted(cron("0 0 * * 7").dow.values)).toEqual([0])
    expect(sorted(cron("0 0 * * 5,7").dow.values)).toEqual([0, 5])
    // Only a whole 7, not a digit of a longer number.
    expect(cron("0 17 * * *").hour.values.has(17)).toBe(true)
  })

  it("keeps the raw fields for describing", () => {
    expect(cron(" */5  * * * * ").raw).toEqual(["*/5", "*", "*", "*", "*"])
  })

  // Regression, fixed (was src/lib/cron.ts:50): "7" is rewritten to "0" before the range is
  // expanded, so "1-7" (Monday through Sunday) becomes "1-0", an empty range,
  // and the routine never runs. Same for "5-7" (Fri-Sun).
  it("reads a range ending in 7 as running through Sunday", () => {
    expect(sorted(cron("0 9 * * 1-7").dow.values)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(sorted(cron("0 9 * * 5-7").dow.values)).toEqual([0, 5, 6])
  })

  // Regression, fixed (was src/lib/cron.ts:12-30): values are never checked against the
  // field's range, so "60 * * * *", "0 24 * * *" or "0 0 32 * *" parse as
  // valid and then silently never run.
  it.each([
    "60 * * * *",
    "0 24 * * *",
    "0 0 0 * *",
    "0 0 32 * *",
    "0 0 * 13 *",
    "0 0 * * 8",
  ])("rejects out-of-range value %j", (expr) => {
    expect(parseCron(expr)).toBeNull()
  })

  // Regression, fixed (was src/lib/cron.ts:15-24): a reversed range ("30-10") or an empty list
  // item ("1,,2", Number("") === 0) is accepted instead of rejected.
  it.each(["30-10 * * * *", "1,,2 * * * *", "1, * * * *"])(
    "rejects malformed list or range %j",
    (expr) => {
      expect(parseCron(expr)).toBeNull()
    }
  )
})

describe("runsBetween", () => {
  it("lists runs in UTC within the window, starting at the next whole minute", () => {
    const from = utc("2026-03-01T08:59:30Z")
    const runs = runsBetween(cron("*/30 9 * * *"), from, 2 * HOUR)
    expect(runs.map(iso)).toEqual([
      "2026-03-01T09:00:00.000Z",
      "2026-03-01T09:30:00.000Z",
    ])
  })

  it("includes a run exactly at `from` and excludes one at the window end", () => {
    const from = utc("2026-03-01T09:00:00Z")
    expect(runsBetween(cron("0 * * * *"), from, HOUR).map(iso)).toEqual([
      "2026-03-01T09:00:00.000Z",
    ])
  })

  it("stops at the limit", () => {
    const runs = runsBetween(cron("* * * * *"), utc("2026-03-01T00:00:00Z"), DAY, 5)
    expect(runs).toHaveLength(5)
    expect(runs[4] - runs[0]).toBe(4 * MIN)
  })

  it("returns nothing for an empty window", () => {
    expect(runsBetween(cron("* * * * *"), utc("2026-03-01T00:00:00Z"), 0)).toEqual([])
  })

  it("matches either day field when both are restricted (standard cron)", () => {
    // The 13th, or any Friday. March 2026: Fridays are 6, 13, 20, 27.
    const from = utc("2026-03-01T00:00:00Z")
    const runs = runsBetween(cron("0 0 13 * 5"), from, 31 * DAY)
    expect(runs.map((t) => new Date(t).getUTCDate())).toEqual([6, 13, 20, 27])
    const runs2 = runsBetween(cron("0 0 1 * 5"), from, 31 * DAY)
    expect(runs2.map((t) => new Date(t).getUTCDate())).toEqual([1, 6, 13, 20, 27])
  })

  it("needs both when only one day field is restricted", () => {
    const from = utc("2026-03-01T00:00:00Z")
    // Weekdays only, every day of month.
    const runs = runsBetween(cron("0 0 * * 1-5"), from, 7 * DAY)
    expect(runs.map((t) => new Date(t).getUTCDay())).toEqual([1, 2, 3, 4, 5])
  })

  it("is unaffected by daylight saving, since it works in UTC", () => {
    // US clocks spring forward on 2026-03-08; Europe on 2026-03-29.
    const from = utc("2026-03-07T00:00:00Z")
    const runs = runsBetween(cron("30 2 * * *"), from, 3 * DAY)
    expect(runs.map(iso)).toEqual([
      "2026-03-07T02:30:00.000Z",
      "2026-03-08T02:30:00.000Z",
      "2026-03-09T02:30:00.000Z",
    ])
    for (let i = 1; i < runs.length; i++) expect(runs[i] - runs[i - 1]).toBe(DAY)
  })
})

describe("nextRun", () => {
  it.each([
    ["every minute", "* * * * *", "2026-12-09T10:00:10Z", "2026-12-09T10:01:00.000Z"],
    ["later today", "0 18 * * *", "2026-12-09T10:00:00Z", "2026-12-09T18:00:00.000Z"],
    ["tomorrow", "0 6 * * *", "2026-12-09T10:00:00Z", "2026-12-10T06:00:00.000Z"],
    ["across the year end", "0 0 1 1 *", "2026-12-09T10:00:00Z", "2027-01-01T00:00:00.000Z"],
    ["31st skips short months", "0 0 31 * *", "2027-01-31T01:00:00Z", "2027-03-31T00:00:00.000Z"],
    ["30th skips February", "0 12 30 * *", "2027-01-30T13:00:00Z", "2027-03-30T12:00:00.000Z"],
    ["next Monday", "0 9 * * 1", "2026-12-09T10:00:00Z", "2026-12-14T09:00:00.000Z"],
    ["Sunday as 7", "0 9 * * 7", "2026-12-09T10:00:00Z", "2026-12-13T09:00:00.000Z"],
    ["leap day within a year", "0 0 29 2 *", "2027-06-01T00:00:00Z", "2028-02-29T00:00:00.000Z"],
  ])("%s", (_name, expr, from, want) => {
    expect(iso(nextRun(cron(expr), utc(from)))).toBe(want)
  })

  it("returns null when nothing runs within a year", () => {
    // Next Feb 29 after 2026-12-09 is in 2028, more than 366 days out.
    expect(nextRun(cron("0 0 29 2 *"), utc("2026-12-09T00:00:00Z"))).toBeNull()
    // February never has a 30th.
    expect(nextRun(cron("0 0 30 2 *"), utc("2026-12-09T00:00:00Z"))).toBeNull()
  })

  it("is the first of runsBetween", () => {
    const c = cron("*/7 3,15 * * *")
    const from = utc("2026-06-15T15:59:00Z")
    expect(nextRun(c, from)).toBe(runsBetween(c, from, 2 * DAY, 1)[0])
  })
})

describe("describeCron", () => {
  let tz: string | undefined
  beforeEach(() => {
    tz = process.env.TZ
    process.env.TZ = "UTC"
  })
  afterEach(() => {
    if (tz === undefined) delete process.env.TZ
    else process.env.TZ = tz
  })

  // Times are localized; ICU puts a narrow no-break space before AM/PM.
  const norm = (s: string | null) => s?.replace(/\s/g, " ") ?? null

  it.each([
    ["* * * * *", "Every minute"],
    ["*/10 * * * *", "Every 10 minutes"],
    ["0 * * * *", "Every hour"],
    ["5 * * * *", "Every hour at :05"],
    ["45 * * * *", "Every hour at :45"],
    ["0 */2 * * *", "Every 2 hours"],
    ["30 */2 * * *", "Every 2 hours at :30"],
    ["0 8 * * *", "Every day at 8:00 AM"],
    ["30 14 * * *", "Every day at 2:30 PM"],
    ["0 8 * * 1-5", "Weekdays at 8:00 AM"],
    ["0 8 * * 5,4,3,2,1", "Weekdays at 8:00 AM"],
    ["0 10 * * 0,6", "Weekends at 10:00 AM"],
    ["0 10 * * 6,7", "Weekends at 10:00 AM"],
    ["0 9 * * 1", "Every Monday at 9:00 AM"],
    ["0 9 * * 7", "Every Sunday at 9:00 AM"],
    ["0 9 * * 1,3,5", "Mon, Wed, Fri at 9:00 AM"],
    ["0 9,17 * * *", "Every day at 9:00 AM, 5:00 PM"],
  ])("%j reads %j", (expr, want) => {
    expect(norm(describeCron(cron(expr)))).toBe(want)
  })

  it.each([
    ["a day of the month", "0 9 1 * *"],
    ["a month", "0 9 * 6 *"],
    ["several minutes in fixed hours", "0,30 9 * * *"],
    ["every hour of the day", "0 * * * 1"],
    ["more than three hours", "0 6,9,12,15 * * *"],
    ["a minute step within hours", "*/15 9-17 * * *"],
  ])("is null for %s", (_name, expr) => {
    expect(describeCron(cron(expr))).toBeNull()
  })

  // Regression, fixed (was src/lib/cron.ts:101-140): the time is converted to the viewer's
  // zone but the day is not. In India (UTC+5:30), "0 23 * * 1" runs on
  // Tuesday at 4:30 AM local, yet it is described as "Every Monday at 4:30 AM".
  it("names the viewer's own day when the time crosses midnight", () => {
    process.env.TZ = "Asia/Kolkata"
    expect(norm(describeCron(cron("0 23 * * 1")))).toBe("Every Tuesday at 4:30 AM")
  })
})
