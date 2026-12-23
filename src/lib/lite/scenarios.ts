import { LITE_ACTORS } from "./constants";
import { applyCapacityRule } from "./capacity";
import { createProvisionalReservation } from "./circuit";
import { acquireSlotHold } from "./concurrency";
import { applyEkonAck, markEkonDocumentSent, retryEkonOperation } from "./ekonBridge";
import { detectOverlaps } from "./calendar";
import { liteNow } from "./clock";
import type { LiteState } from "./types";

const adminA = LITE_ACTORS[0]!;
const adminB = LITE_ACTORS[1]!;
const gestor = LITE_ACTORS[2]!;

export function runConcurrencyScenario(state: LiteState, now = liteNow(state)): { state: LiteState; notice: string; error?: string } {
  const targetDate = state.cases.find((item) => item.resourceId === "Q2" && item.shift === "afternoon")?.date
    ?? state.cases[0]!.date;
  const slot = { date: targetDate, resourceId: "Q2" as const, shift: "afternoon" as const };

  const held = acquireSlotHold(state, adminA, slot, now);
  const blocked = createProvisionalReservation(
    held.state,
    adminB,
    {
      demoCode: "HC-LITE-DEMO-901",
      initials: "B.B.",
      procedure: "Intento concurrente demo",
      resourceId: slot.resourceId,
      date: slot.date,
      shift: slot.shift,
      durationMinutes: 45,
      funder: "mutua",
      surgeonInitials: "C.S.",
    },
    now,
  );

  const first = createProvisionalReservation(
    blocked.state,
    adminA,
    {
      demoCode: "HC-LITE-DEMO-900",
      initials: "A.A.",
      procedure: "Reserva concurrente demo",
      resourceId: slot.resourceId,
      date: slot.date,
      shift: slot.shift,
      durationMinutes: 45,
      funder: "privado",
      surgeonInitials: "C.N.",
    },
    now,
  );

  const overlaps = detectOverlaps(first.state.cases);
  const notice = blocked.error
    ? `Escenario concurrencia: ${adminB.name} bloqueado (${blocked.error}). ${adminA.name} reservó sin solape. Solapes=${overlaps.length}.`
    : "Escenario concurrencia: el segundo administrativo no fue bloqueado.";

  return {
    state: { ...first.state, lastScenarioNotice: notice },
    notice,
    error: blocked.error ? undefined : "El segundo administrativo debía quedar bloqueado.",
  };
}

export function runOccupiedClosureScenario(state: LiteState, now = liteNow(state)): { state: LiteState; notice: string; error?: string } {
  const occupied = state.cases.find((item) => !item.cancelled && item.demoCode === "HC-LITE-DEMO-002") ?? state.cases.find((item) => !item.cancelled);
  if (!occupied) return { state, notice: "", error: "No hay casos ocupados para el escenario." };
  const beforeCount = state.cases.filter((item) => !item.cancelled).length;
  const closed = applyCapacityRule(
    state,
    gestor,
    {
      date: occupied.date,
      resourceId: occupied.resourceId,
      shift: occupied.shift,
      mode: "closed",
      reasonCategory: "falta_anestesista",
      reason: "Cierre demo de quirófano ya ocupado",
    },
    now,
  );
  if (closed.error) return { state, notice: "", error: closed.error };
  const afterCount = closed.state.cases.filter((item) => !item.cancelled).length;
  const incidents = closed.state.cases.filter(
    (item) => !item.cancelled && item.date === occupied.date && item.resourceId === occupied.resourceId && item.shift === occupied.shift && item.status === "incidencia",
  );
  const notice = `Escenario cierre ocupado: ${incidents.length} incidencia(s) bloqueante(s). Casos activos antes=${beforeCount}, después=${afterCount}. Nadie se canceló ni se recolocó.`;
  return { state: { ...closed.state, lastScenarioNotice: notice }, notice };
}

export function runUncertainEkonScenario(state: LiteState, now = liteNow(state)): { state: LiteState; notice: string; error?: string } {
  const target = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-008");
  if (!target) return { state, notice: "", error: "Falta el caso demo HC-LITE-DEMO-008." };
  const sent = markEkonDocumentSent(state, adminA, [target.id], "humano", now);
  if (sent.error) return { state: sent.state, notice: "", error: sent.error };
  const censar = sent.state.ekonOperations.find((item) => item.caseId === target.id && item.operation === "CENSAR");
  if (!censar) return { state: sent.state, notice: "", error: "No se generó operación CENSAR." };
  const uncertain = applyEkonAck(sent.state, adminA, censar.idempotencyKey, "resultado_incierto", "EKON-DEMO-INCIERTO", now);
  if (uncertain.error) return { state: uncertain.state, notice: "", error: uncertain.error };
  const retry = retryEkonOperation(uncertain.state, adminA, censar.idempotencyKey, now);
  const after = retry.state.cases.find((item) => item.id === target.id);
  const notice = `Escenario EKON incierto: reintento ${retry.error ? "bloqueado" : "permitido"} · censado=${after?.censused ? "sí" : "no"} · conciliación obligatoria.`;
  return {
    state: { ...retry.state, lastScenarioNotice: notice },
    notice,
    error: retry.error ? undefined : "El reintento ciego debía bloquearse.",
  };
}
