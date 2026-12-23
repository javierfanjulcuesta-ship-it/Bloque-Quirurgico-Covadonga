import { getWeekStart, toISODate } from "@/lib/utils";
import { liteWeekDates } from "./dates";

export const LITE_MONTH_WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"] as const;

export function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T12:00:00`);
}

export function weekStartIso(isoOrDate: string | Date): string {
  const date = typeof isoOrDate === "string" ? parseIsoDate(isoOrDate) : isoOrDate;
  return toISODate(getWeekStart(date));
}

export function addWeeksIso(weekStart: string, weeks: number): string {
  const date = parseIsoDate(weekStartIso(weekStart));
  date.setDate(date.getDate() + weeks * 7);
  return toISODate(date);
}

export function isoWeekNumber(iso: string): number {
  const date = parseIsoDate(iso);
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  return Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

export function formatIsoWeekLabel(weekNumber: number): string {
  return `S${String(weekNumber).padStart(2, "0")}`;
}

export function formatWeekRangeLabel(weekStart: string): string {
  const dates = liteWeekDates(parseIsoDate(weekStartIso(weekStart)));
  const start = parseIsoDate(dates[0]!);
  const end = parseIsoDate(dates[4]!);
  const startDay = start.getDate();
  const endDay = end.getDate();
  const month = new Intl.DateTimeFormat("es-ES", { month: "short" }).format(end).replace(".", "");
  const year = end.getFullYear();
  if (start.getMonth() === end.getMonth()) {
    return `${startDay}–${endDay} ${month} ${year}`;
  }
  const startMonth = new Intl.DateTimeFormat("es-ES", { month: "short" }).format(start).replace(".", "");
  return `${startDay} ${startMonth}–${endDay} ${month} ${year}`;
}

export function formatMonthTitle(year: number, monthIndex: number): string {
  const month = new Intl.DateTimeFormat("es-ES", { month: "long" }).format(new Date(year, monthIndex, 1));
  return `${month.charAt(0).toUpperCase()}${month.slice(1)} ${year}`;
}

export interface LiteMonthWeekRow {
  weekStart: string;
  isoWeek: number;
  isoWeekLabel: string;
  days: Array<{ iso: string; day: number; inMonth: boolean }>;
}

export function buildMonthWeekRows(year: number, monthIndex: number): LiteMonthWeekRow[] {
  const first = new Date(year, monthIndex, 1);
  const cursor = getWeekStart(first);
  const rows: LiteMonthWeekRow[] = [];
  for (let week = 0; week < 6; week += 1) {
    const days = Array.from({ length: 7 }, (_, index) => {
      const day = new Date(cursor);
      day.setDate(cursor.getDate() + index);
      return {
        iso: toISODate(day),
        day: day.getDate(),
        inMonth: day.getMonth() === monthIndex,
      };
    });
    const monday = days[0]!.iso;
    rows.push({
      weekStart: monday,
      isoWeek: isoWeekNumber(monday),
      isoWeekLabel: formatIsoWeekLabel(isoWeekNumber(monday)),
      days,
    });
    cursor.setDate(cursor.getDate() + 7);
    if (week >= 3 && days.every((item) => !item.inMonth)) break;
  }
  return rows;
}

export function jumpToWeekFromDay(iso: string): string {
  return weekStartIso(iso);
}
