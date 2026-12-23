import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { liteWeekDates } from "../src/lib/lite/dates";
import {
  addWeeksIso,
  buildMonthWeekRows,
  formatIsoWeekLabel,
  formatMonthTitle,
  formatWeekRangeLabel,
  isoWeekNumber,
  jumpToWeekFromDay,
  weekStartIso,
} from "../src/lib/lite/weekPicker";
import { parseIsoDate } from "../src/lib/lite/weekPicker";

test("month calendar starts on Monday and labels ISO weeks", () => {
  const rows = buildMonthWeekRows(2026, 11);
  assert.equal(formatMonthTitle(2026, 11), "Diciembre 2026");
  assert.ok(rows.length >= 4);
  assert.equal(rows[0]?.days.length, 7);
  assert.equal(parseIsoDate(rows[0]!.weekStart).getDay(), 1);
  assert.equal(isoWeekNumber("2026-12-21"), 52);
  assert.equal(formatIsoWeekLabel(52), "S52");
  assert.equal(formatIsoWeekLabel(1), "S01");
  assert.ok(rows.some((row) => row.isoWeekLabel === "S52"));
});

test("clicking any day jumps to that week's Monday and the weekly view can open an empty future week", () => {
  assert.equal(jumpToWeekFromDay("2026-12-23"), "2026-12-21");
  assert.equal(jumpToWeekFromDay("2027-01-03"), "2026-12-28");
  assert.equal(weekStartIso("2027-03-18"), "2027-03-15");
  assert.equal(addWeeksIso("2026-12-21", 2), "2027-01-04");
  assert.equal(formatWeekRangeLabel("2026-12-21"), "21–25 dic 2026");
  const future = liteWeekDates(parseIsoDate("2027-06-14"));
  assert.deepEqual(future, ["2027-06-14", "2027-06-15", "2027-06-16", "2027-06-17", "2027-06-18"]);
});

test("lite week picker UI exposes monthly popover, week arrows and this-week shortcut", () => {
  const picker = readFileSync("src/components/lite/WeekPicker.tsx", "utf8");
  const app = readFileSync("src/components/lite/LiteApp.tsx", "utf8");
  assert.match(picker, /Calendario mensual/);
  assert.match(picker, /Esta semana/);
  assert.match(picker, /Escape/);
  assert.match(picker, /S\$\{|isoWeekLabel/);
  assert.match(app, /WeekPicker/);
  assert.equal(app.includes("Semana siguiente"), false);
  assert.equal(app.includes("EKON"), false);
  assert.equal(app.includes("PRP"), false);
});
