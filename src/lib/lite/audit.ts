import type { LiteActor, LiteAuditAction, LiteAuditEvent, LiteState } from "./types";

const MAX_LITE_AUDIT_EVENTS = 400;

export function appendLiteAudit(
  state: LiteState,
  actor: LiteActor,
  event: {
    action: LiteAuditAction;
    entityType: LiteAuditEvent["entityType"];
    entityId: string;
    previousValue: string;
    newValue: string;
    reason: string;
  },
  now = new Date(),
): LiteState {
  const next: LiteAuditEvent = {
    id: `lite-audit-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: now.toISOString(),
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    previousValue: event.previousValue,
    newValue: event.newValue,
    reason: event.reason,
  };
  return { ...state, audit: [...state.audit, next].slice(-MAX_LITE_AUDIT_EVENTS) };
}

export function formatAuditAction(action: LiteAuditAction): string {
  const labels: Record<LiteAuditAction, string> = {
    alta: "Alta",
    modificacion: "Modificación",
    cierre_quirofano: "Cierre de quirófano",
    limitacion_capacidad: "Limitación de capacidad",
    reapertura: "Reapertura",
    liberacion: "Liberación",
    cancelacion: "Cancelación",
    validacion_humana: "Validación humana",
    documento_ekon: "Documento puente EKON",
    confirmacion_ekon: "Confirmación EKON",
    llamada_cierre: "Llamada de cierre semanal",
    aviso_caducidad: "Aviso de caducidad provisional",
    bloqueo_concurrencia: "Bloqueo de concurrencia",
    conciliacion_ekon: "Conciliación EKON",
    cambio_postcierre: "Cambio posterior al cierre operativo",
    override_eficiencia: "Override de eficiencia operativa",
    revision_caducidad: "Caducada · Revisión Gestor",
    solicitud_postcierre: "Solicitud de cambio post-cierre",
    aprobacion_postcierre: "Aprobación de cambio post-cierre",
    serie_prp: "Serie PRP · UCC",
  };
  return labels[action];
}
