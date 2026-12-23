import type { LiteOperationalPhase, LiteState } from "./types";
import {
  LITE_OPERATIONAL_CLOSE_WEEKDAY,
  LITE_RECEPTION_CUTOFF_HOUR,
  LITE_RECEPTION_CUTOFF_WEEKDAY,
} from "./constants";

export function liteNow(state: LiteState, fallback = new Date()): Date {
  if (state.demoNowIso) {
    const parsed = new Date(state.demoNowIso);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return fallback;
}

function madridParts(now: Date): { weekday: number; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Madrid",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const weekdayLabel = parts.find((part) => part.type === "weekday")?.value ?? "Mon";
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  const map: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return { weekday: map[weekdayLabel] ?? 1, hour, minute };
}

export function operationalPhase(now: Date): LiteOperationalPhase {
  const { weekday, hour, minute } = madridParts(now);
  void minute;
  if (weekday >= LITE_OPERATIONAL_CLOSE_WEEKDAY) return "cierre_operativo";
  if (weekday > LITE_RECEPTION_CUTOFF_WEEKDAY) return "corte_recepcion";
  if (weekday === LITE_RECEPTION_CUTOFF_WEEKDAY && hour >= LITE_RECEPTION_CUTOFF_HOUR) return "corte_recepcion";
  return "abierto";
}

export function operationalPhaseLabel(phase: LiteOperationalPhase): string {
  if (phase === "corte_recepcion") return "Corte de recepción (miércoles 13:00)";
  if (phase === "cierre_operativo") return "Cierre operativo del jueves (revisión, llamadas y partes)";
  return "Recepción abierta";
}

export function madridIsoForDemo(weekday: "miercoles" | "jueves", hour: number, minute = 0, from = new Date()): string {
  const parts = madridParts(from);
  const target = weekday === "miercoles" ? 3 : 4;
  const delta = target - parts.weekday;
  const cursor = new Date(from);
  cursor.setDate(cursor.getDate() + delta);
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(cursor);
  const hh = hour.toString().padStart(2, "0");
  const mm = minute.toString().padStart(2, "0");
  return new Date(`${ymd}T${hh}:${mm}:00+01:00`).toISOString();
}
