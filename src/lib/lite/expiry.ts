import { appendLiteAudit } from "./audit";
import { liteNow } from "./clock";
import type { LiteActor, LiteCase, LiteExpiryPhase, LiteState } from "./types";

export function provisionalDeadline(item: LiteCase, ttlHours: number): Date {
  return new Date(Date.parse(item.reservedAt) + ttlHours * 3_600_000);
}

export function expiryPhaseForCase(item: LiteCase, state: LiteState, now = liteNow(state)): LiteExpiryPhase | null {
  if (item.cancelled || item.tableReceived || item.status !== "provisional") return null;
  if (item.circuitStep !== "reserva_provisional" && item.circuitStep !== "solicitud_disponibilidad") {
    if (item.tableReceived) return null;
  }
  if (item.tableReceived) return null;
  const deadline = provisionalDeadline(item, state.provisionalTtlHours).getTime();
  const warningAt = deadline - state.expiryWarningHours * 3_600_000;
  if (now.getTime() >= deadline) return "caducada";
  if (now.getTime() >= warningAt) return "aviso_caducidad";
  return "vigente";
}

export function listExpiryAlerts(state: LiteState, now = liteNow(state)): Array<{ caseId: string; demoCode: string; phase: Exclude<LiteExpiryPhase, "vigente">; deadlineIso: string }> {
  const alerts: Array<{ caseId: string; demoCode: string; phase: Exclude<LiteExpiryPhase, "vigente">; deadlineIso: string }> = [];
  for (const item of state.cases) {
    if (item.cancelled || item.tableReceived || item.status !== "provisional") continue;
    const phase = expiryPhaseForCase(item, state, now);
    if (!phase || phase === "vigente") continue;
    alerts.push({
      caseId: item.id,
      demoCode: item.demoCode,
      phase,
      deadlineIso: provisionalDeadline(item, state.provisionalTtlHours).toISOString(),
    });
  }
  return alerts;
}

export function warnUpcomingExpirations(state: LiteState, actor: LiteActor, now = liteNow(state)): LiteState {
  const alerts = listExpiryAlerts(state, now).filter((item) => item.phase === "aviso_caducidad" || item.phase === "caducada");
  if (alerts.length === 0) return state;
  const cases = state.cases.map((item) =>
    alerts.some((alert) => alert.caseId === item.id) ? { ...item, expiryWarned: true } : item,
  );
  return appendLiteAudit(
    { ...state, cases },
    actor,
    {
      action: "aviso_caducidad",
      entityType: "caducidad",
      entityId: alerts.map((item) => item.demoCode).join(","),
      previousValue: "sin aviso",
      newValue: "aviso de expiración próxima",
      reason: "La tabla multipaciente no ha llegado. Una reserva provisional nunca equivale a paciente confirmado.",
    },
    now,
  );
}

export function releaseExpiredProvisionals(
  state: LiteState,
  actor: LiteActor,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  const expired = state.cases.filter((item) => expiryPhaseForCase(item, state, now) === "caducada");
  if (expired.length === 0) return { state, error: "No hay reservas provisionales caducadas." };
  const unwarned = expired.filter((item) => !item.expiryWarned);
  if (unwarned.length > 0) {
    return {
      state: warnUpcomingExpirations(state, actor, now),
      error: "Antes de liberar hay que mostrar el aviso de expiración próxima.",
    };
  }

  const cases = state.cases.map((item) =>
    expired.some((candidate) => candidate.id === item.id)
      ? { ...item, cancelled: true, status: "provisional" as const }
      : item,
  );
  return {
    state: appendLiteAudit(
      { ...state, cases },
      actor,
      {
        action: "liberacion",
        entityType: "caducidad",
        entityId: expired.map((item) => item.id).join(","),
        previousValue: "provisional vigente",
        newValue: "liberada por caducidad",
        reason: "Caducidad de reserva provisional: no llegó la tabla multipaciente en el plazo configurado.",
      },
      now,
    ),
  };
}

export function markTableReceived(state: LiteState, caseId: string): LiteState {
  return {
    ...state,
    cases: state.cases.map((item) => (item.id === caseId ? { ...item, tableReceived: true } : item)),
  };
}

export function setExpiryPolicy(state: LiteState, ttlHours: number, warningHours: number): { state: LiteState; error?: string } {
  if (!Number.isFinite(ttlHours) || ttlHours < 1) return { state, error: "El plazo de caducidad debe ser de al menos 1 hora." };
  if (!Number.isFinite(warningHours) || warningHours < 1 || warningHours >= ttlHours) {
    return { state, error: "El aviso previo debe ser al menos 1 hora y menor que el plazo total." };
  }
  return { state: { ...state, provisionalTtlHours: ttlHours, expiryWarningHours: warningHours } };
}
