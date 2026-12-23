import { getWeekDays, getWeekStart, toISODate } from "@/lib/utils";
import type { LiteShift } from "./types";
import { shiftStartClock } from "./constants";

export function liteWeekStart(now = new Date()): Date {
  return getWeekStart(now);
}

export function liteNextWeekStart(now = new Date()): Date {
  const monday = getWeekStart(now);
  const next = new Date(monday);
  next.setDate(monday.getDate() + 7);
  return next;
}

export function liteWeekDates(weekStart: Date): string[] {
  return getWeekDays(weekStart).map((day) => toISODate(day));
}

export function addDaysIso(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00`);
  date.setDate(date.getDate() + days);
  return toISODate(date);
}

export function weekdayIndex(iso: string): number {
  const date = new Date(`${iso}T12:00:00`);
  const day = date.getDay();
  return day === 0 ? 6 : day - 1;
}

export function formatLiteDate(iso: string): string {
  return new Intl.DateTimeFormat("es-ES", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  }).format(new Date(`${iso}T12:00:00`));
}

export function shiftOffsetFromClock(shift: LiteShift, clock: string): number | null {
  const start = shiftStartClock(shift);
  const [startHours, startMinutes] = start.split(":").map(Number);
  const [hours, minutes] = clock.split(":").map(Number);
  if (![startHours, startMinutes, hours, minutes].every((value) => Number.isFinite(value))) return null;
  return hours * 60 + minutes - (startHours * 60 + startMinutes);
}

export function clockFromShiftOffset(shift: LiteShift, startMinute: number): string {
  const start = shiftStartClock(shift);
  const [hours, minutes] = start.split(":").map(Number);
  const total = hours * 60 + minutes + startMinute;
  const hh = Math.floor(total / 60)
    .toString()
    .padStart(2, "0");
  const mm = (total % 60).toString().padStart(2, "0");
  return `${hh}:${mm}`;
}

export function nearestPreopSlot(surgeryDate: string): string {
  const surgery = new Date(`${surgeryDate}T12:00:00`);
  const cursor = new Date(surgery);
  cursor.setDate(cursor.getDate() - 1);
  for (let i = 0; i < 14; i += 1) {
    const day = cursor.getDay();
    if (day === 1 || day === 4) {
      const ymd = toISODate(cursor);
      return `${ymd}T09:00:00`;
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return `${surgeryDate}T09:00:00`;
}
