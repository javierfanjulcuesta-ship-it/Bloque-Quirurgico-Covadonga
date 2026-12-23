import { shiftTotalMinutes } from "./constants";
import type {
  LiteCapacityRule,
  LiteCase,
  LiteCaseStatus,
  LiteMinuteSummary,
  LiteResourceId,
  LiteShift,
  LiteSlotVisualStatus,
} from "./types";

export function intervalsOverlap(
  aStart: number,
  aDuration: number,
  bStart: number,
  bDuration: number,
): boolean {
  return aStart < bStart + bDuration && bStart < aStart + aDuration;
}

export function activeCases(cases: LiteCase[]): LiteCase[] {
  return cases.filter((item) => !item.cancelled);
}

export function casesInSlot(
  cases: LiteCase[],
  date: string,
  resourceId: LiteResourceId,
  shift: LiteShift,
): LiteCase[] {
  return activeCases(cases)
    .filter((item) => item.date === date && item.resourceId === resourceId && item.shift === shift)
    .sort((a, b) => a.startMinute - b.startMinute);
}

/**
 * Un privado o una mutua/aseguradora pendiente de autorización nunca se muestra
 * como confirmado, aunque alguien hubiera marcado el caso como tal.
 */
export function effectiveCaseStatus(item: LiteCase): LiteCaseStatus {
  if (item.status === "incidencia") return "incidencia";
  if (item.authorization !== "aprobada") return "provisional";
  if (item.preop !== "apto" && item.preop !== "exento_documentado") return "provisional";
  if (item.status === "confirmado" && item.authorization === "aprobada") return "confirmado";
  return item.status === "confirmado" ? "provisional" : item.status;
}

export function canMarkConfirmed(item: LiteCase): { ok: boolean; reason?: string } {
  if (item.cancelled) return { ok: false, reason: "El caso está cancelado." };
  if (item.status === "incidencia") return { ok: false, reason: "Hay una incidencia bloqueante." };
  if (item.authorization !== "aprobada") {
    return { ok: false, reason: "La financiación/autorización sigue pendiente o denegada." };
  }
  if (item.preop === "no_apto") return { ok: false, reason: "El preoperatorio figura como no apto." };
  if (item.preop !== "apto" && item.preop !== "exento_documentado") {
    return { ok: false, reason: "El preoperatorio debe estar apto o exento documentado." };
  }
  if (item.requiresRevalidation) return { ok: false, reason: "La autorización requiere revalidación." };
  return { ok: true };
}

export function preopUnlocksThursday(preop: LiteCase["preop"]): boolean {
  return preop === "apto" || preop === "exento_documentado";
}

export function findCapacityRule(
  rules: LiteCapacityRule[],
  date: string,
  resourceId: LiteResourceId,
  shift: LiteShift,
): LiteCapacityRule | undefined {
  return rules.find((rule) => rule.date === date && rule.resourceId === resourceId && rule.shift === shift);
}

export function slotAvailableMinutes(
  rules: LiteCapacityRule[],
  date: string,
  resourceId: LiteResourceId,
  shift: LiteShift,
): number {
  const total = shiftTotalMinutes(shift);
  const rule = findCapacityRule(rules, date, resourceId, shift);
  if (!rule) return total;
  if (rule.mode === "closed") return 0;
  const limited = rule.availableMinutes ?? 0;
  return Math.max(0, Math.min(total, limited));
}

export function occupiedMinutes(cases: LiteCase[]): number {
  return cases.reduce((sum, item) => sum + item.durationMinutes, 0);
}

export function summarizeSlotMinutes(
  cases: LiteCase[],
  rules: LiteCapacityRule[],
  date: string,
  resourceId: LiteResourceId,
  shift: LiteShift,
): LiteMinuteSummary {
  const totalMinutes = shiftTotalMinutes(shift);
  const available = slotAvailableMinutes(rules, date, resourceId, shift);
  const blockedMinutes = totalMinutes - available;
  const slotCases = casesInSlot(cases, date, resourceId, shift);

  let provisionalMinutes = 0;
  let confirmedMinutes = 0;
  let incidentMinutes = 0;

  for (const item of slotCases) {
    const status = effectiveCaseStatus(item);
    if (status === "confirmado") confirmedMinutes += item.durationMinutes;
    else if (status === "incidencia") incidentMinutes += item.durationMinutes;
    else provisionalMinutes += item.durationMinutes;
  }

  const used = provisionalMinutes + confirmedMinutes + incidentMinutes;
  const freeMinutes = Math.max(0, available - used);

  return {
    totalMinutes,
    freeMinutes,
    provisionalMinutes,
    confirmedMinutes,
    incidentMinutes,
    blockedMinutes,
  };
}

export function slotVisualStatus(
  cases: LiteCase[],
  rules: LiteCapacityRule[],
  date: string,
  resourceId: LiteResourceId,
  shift: LiteShift,
): LiteSlotVisualStatus {
  const rule = findCapacityRule(rules, date, resourceId, shift);
  if (rule?.mode === "closed") return "bloqueado";
  const slotCases = casesInSlot(cases, date, resourceId, shift);
  if (slotCases.some((item) => effectiveCaseStatus(item) === "incidencia")) return "incidencia";
  if (rule?.mode === "limited") return "limitado";
  if (slotCases.some((item) => effectiveCaseStatus(item) === "confirmado") && slotCases.every((item) => effectiveCaseStatus(item) === "confirmado")) {
    return "confirmado";
  }
  if (slotCases.length > 0) return "provisional";
  return "libre";
}

export function detectOverlaps(cases: LiteCase[]): Array<{ a: string; b: string }> {
  const active = activeCases(cases);
  const pairs: Array<{ a: string; b: string }> = [];
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const left = active[i]!;
      const right = active[j]!;
      if (left.date !== right.date || left.resourceId !== right.resourceId || left.shift !== right.shift) continue;
      if (intervalsOverlap(left.startMinute, left.durationMinutes, right.startMinute, right.durationMinutes)) {
        pairs.push({ a: left.id, b: right.id });
      }
    }
  }
  return pairs;
}

export function nextFreeStartMinute(cases: LiteCase[], durationMinutes: number, availableMinutes: number): number | null {
  const ordered = [...cases].sort((a, b) => a.startMinute - b.startMinute);
  let cursor = 0;
  for (const item of ordered) {
    if (cursor + durationMinutes <= item.startMinute && cursor + durationMinutes <= availableMinutes) {
      return cursor;
    }
    cursor = Math.max(cursor, item.startMinute + item.durationMinutes);
  }
  if (cursor + durationMinutes <= availableMinutes) return cursor;
  return null;
}

export function canPlaceCase(params: {
  cases: LiteCase[];
  rules: LiteCapacityRule[];
  date: string;
  resourceId: LiteResourceId;
  shift: LiteShift;
  startMinute: number;
  durationMinutes: number;
  ignoreCaseId?: string;
}): { ok: boolean; reason?: string } {
  const available = slotAvailableMinutes(params.rules, params.date, params.resourceId, params.shift);
  if (available <= 0) {
    return { ok: false, reason: "El quirófano o turno está cerrado por control de capacidad." };
  }
  if (params.startMinute < 0 || params.durationMinutes <= 0) {
    return { ok: false, reason: "La duración o el inicio no son válidos." };
  }
  if (params.startMinute + params.durationMinutes > available) {
    return { ok: false, reason: "No hay minutos suficientes en este turno (cierre o límite de capacidad)." };
  }

  const slotCases = casesInSlot(params.cases, params.date, params.resourceId, params.shift).filter(
    (item) => item.id !== params.ignoreCaseId,
  );
  const overlap = slotCases.some((item) =>
    intervalsOverlap(params.startMinute, params.durationMinutes, item.startMinute, item.durationMinutes),
  );
  if (overlap) return { ok: false, reason: "El intervalo se solapa con otro caso del mismo hueco." };
  return { ok: true };
}
