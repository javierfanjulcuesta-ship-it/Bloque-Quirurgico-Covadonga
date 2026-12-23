import { canManageCapacity, shiftTotalMinutes } from "./constants";
import { casesInSlot } from "./calendar";
import { appendLiteAudit } from "./audit";
import { assertOperationalChange, postCloseAuditReason } from "./operationalClose";
import { liteNow, operationalPhase, operationalPhaseLabel } from "./clock";
import type { LiteActor, LiteCapacityMode, LiteCapacityReason, LiteCapacityRule, LiteResourceId, LiteShift, LiteState } from "./types";

export function capacityKey(rule: Pick<LiteCapacityRule, "date" | "resourceId" | "shift">): string {
  return `${rule.date}|${rule.resourceId}|${rule.shift}`;
}

export function applyCapacityRule(
  state: LiteState,
  actor: LiteActor,
  input: {
    date: string;
    resourceId: LiteResourceId;
    shift: LiteShift;
    mode: LiteCapacityMode;
    availableMinutes?: number;
    reasonCategory: LiteCapacityReason;
    reason: string;
  },
  now = liteNow(state),
): { state: LiteState; error?: string } {
  if (!canManageCapacity(actor.role)) {
    return { state, error: "Solo Gestor o Gestor Anestesista pueden limitar o cerrar capacidad." };
  }
  const reason = input.reason.trim();
  if (!reason) return { state, error: "Indique el motivo del cierre o de la limitación." };

  const gate = assertOperationalChange(state, actor, reason, now);
  if (!gate.ok) return { state, error: gate.error };

  const total = shiftTotalMinutes(input.shift);
  let availableMinutes = input.availableMinutes;
  if (input.mode === "limited") {
    if (!Number.isFinite(availableMinutes) || (availableMinutes ?? 0) <= 0 || (availableMinutes ?? 0) >= total) {
      return { state, error: `La limitación debe dejar entre 1 y ${total - 1} minutos disponibles.` };
    }
  } else {
    availableMinutes = 0;
  }

  const previous = state.capacity.find(
    (rule) => rule.date === input.date && rule.resourceId === input.resourceId && rule.shift === input.shift,
  );

  const nextRule: LiteCapacityRule = {
    id: previous?.id ?? `cap-${input.date}-${input.resourceId}-${input.shift}`,
    date: input.date,
    resourceId: input.resourceId,
    shift: input.shift,
    mode: input.mode,
    availableMinutes,
    reasonCategory: input.reasonCategory,
    reason,
  };

  const occupied = casesInSlot(state.cases, input.date, input.resourceId, input.shift);
  const incidentReason = `Cierre/limitación de quirófano ocupado: ${reason}. Los casos no se cancelan ni se recolocan automáticamente.`;
  const cases = state.cases.map((item) => {
    if (!occupied.some((candidate) => candidate.id === item.id)) return item;
    return {
      ...item,
      status: "incidencia" as const,
      incidentReason,
      requiresRevalidation: true,
    };
  });

  const capacity = [...state.capacity.filter((rule) => capacityKey(rule) !== capacityKey(nextRule)), nextRule];
  const action = input.mode === "closed" ? "cierre_quirofano" : "limitacion_capacidad";
  const phase = operationalPhase(now);
  let next = appendLiteAudit(
    { ...state, capacity, cases },
    actor,
    {
      action,
      entityType: "capacidad",
      entityId: nextRule.id,
      previousValue: previous ? `${previous.mode}:${previous.availableMinutes ?? 0}:${previous.reason}` : "abierto",
      newValue: `${nextRule.mode}:${nextRule.availableMinutes ?? 0}:${nextRule.reason}`,
      reason: phase === "abierto" ? reason : postCloseAuditReason(reason, operationalPhaseLabel(phase)),
    },
    now,
  );

  if (occupied.length > 0) {
    next = appendLiteAudit(
      next,
      actor,
      {
        action: "modificacion",
        entityType: "caso",
        entityId: occupied.map((item) => item.id).join(","),
        previousValue: occupied.map((item) => `${item.demoCode}:${item.status}`).join(" · "),
        newValue: "incidencia bloqueante visible",
        reason: incidentReason,
      },
      now,
    );
  }

  return { state: next };
}

export function reopenCapacity(
  state: LiteState,
  actor: LiteActor,
  target: { date: string; resourceId: LiteResourceId; shift: LiteShift },
  reason: string,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  if (!canManageCapacity(actor.role)) {
    return { state, error: "Solo Gestor o Gestor Anestesista pueden reabrir capacidad." };
  }
  const gate = assertOperationalChange(state, actor, reason, now);
  if (!gate.ok) return { state, error: gate.error };
  const previous = state.capacity.find(
    (rule) => rule.date === target.date && rule.resourceId === target.resourceId && rule.shift === target.shift,
  );
  if (!previous) return { state, error: "Este turno ya está abierto." };
  const trimmed = reason.trim() || "Reapertura de capacidad";
  return {
    state: appendLiteAudit(
      { ...state, capacity: state.capacity.filter((rule) => rule.id !== previous.id) },
      actor,
      {
        action: "reapertura",
        entityType: "capacidad",
        entityId: previous.id,
        previousValue: `${previous.mode}:${previous.reason}`,
        newValue: "abierto",
        reason: trimmed,
      },
      now,
    ),
  };
}
