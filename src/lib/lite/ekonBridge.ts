import { clockFromShiftOffset } from "./dates";
import { activeCases } from "./calendar";
import { appendLiteAudit } from "./audit";
import { liteNow } from "./clock";
import type {
  LiteActor,
  LiteCase,
  LiteEkonAckStatus,
  LiteEkonHandoffDocument,
  LiteEkonHandoffOperation,
  LiteEkonOperation,
  LiteEkonOperationRecord,
  LiteState,
} from "./types";
import { LITE_DEMO_BANNER } from "./types";

const SUCCESS_ACKS: LiteEkonAckStatus[] = ["creado", "existente_verificado"];

export function buildIdempotencyKey(batchId: string, caseId: string, operation: LiteEkonOperation, version: number): string {
  return `${batchId}:${caseId}:${operation}:v${version}`;
}

export function casesReadyForEkonDocument(state: LiteState): LiteCase[] {
  return activeCases(state.cases).filter(
    (item) => item.authorization === "aprobada" && item.ekonStatus === "pendiente_documento",
  );
}

function operationsForCase(item: LiteCase, batchId: string, actor: LiteActor): LiteEkonHandoffOperation[] {
  const ops: LiteEkonOperation[] = [];
  if (!item.censused) ops.push("CENSAR");
  else ops.push("MODIFICAR");
  if (item.preop === "sin_citar" || item.preop === "citado" || item.preop === "pendiente_pruebas") ops.push("CITAR");

  return ops.map((operation) => ({
    caseId: item.id,
    demoCode: item.demoCode,
    initials: item.initials,
    operation,
    version: item.version,
    idempotencyKey: buildIdempotencyKey(batchId, item.id, operation, item.version),
    approver: { userId: actor.id, name: actor.name, role: actor.role },
    nhc: null,
    inventNhc: false,
    procedure: operation === "CENSAR" ? undefined : item.procedure,
    resourceId: operation === "CITAR" ? item.resourceId : undefined,
    date: operation === "CITAR" ? item.date : undefined,
    shift: operation === "CITAR" ? item.shift : undefined,
    startTime: operation === "CITAR" ? clockFromShiftOffset(item.shift, item.startMinute) : undefined,
    durationMinutes: operation === "CITAR" ? item.durationMinutes : undefined,
    funder: item.funder,
    authorization: item.authorization,
    preop: operation === "CITAR" ? item.preop : undefined,
    humanValidationRequired: true,
  }));
}

export function buildEkonHandoffDocument(
  state: LiteState,
  actor: LiteActor,
  channel: "humano" | "agente_ia",
  caseIds?: string[],
  now = liteNow(state),
): LiteEkonHandoffDocument {
  const selected = activeCases(state.cases).filter((item) => {
    if (caseIds && caseIds.length > 0) return caseIds.includes(item.id);
    return item.authorization === "aprobada";
  });
  const batchId = `lote-demo-${now.getTime()}`;

  return {
    schema: "qxflow.ekon.handoff.v2",
    demo: true,
    aviso: LITE_DEMO_BANNER,
    batchId,
    generatedAt: now.toISOString(),
    generatedBy: {
      userId: actor.id,
      name: actor.name,
      role: actor.role,
      channel,
    },
    approvedBy: {
      userId: actor.id,
      name: actor.name,
      role: actor.role,
    },
    shadowMode: true,
    humanValidationRequired: true,
    hospitalSystem: "EKON",
    operations: selected.flatMap((item) => operationsForCase(item, batchId, actor)),
  };
}

export function renderEkonHandoffMarkdown(document: LiteEkonHandoffDocument): string {
  const lines = [
    "# Paquete de traspaso QxFlow → IA EKON",
    "",
    `**${document.aviso}**`,
    "",
    `- Esquema: \`${document.schema}\``,
    `- Lote: ${document.batchId}`,
    `- Generado: ${document.generatedAt}`,
    `- Generado por: ${document.generatedBy.name} (${document.generatedBy.role}) · canal ${document.generatedBy.channel}`,
    `- Usuario aprobador: ${document.approvedBy.name} (${document.approvedBy.role})`,
    `- Sistema destino: ${document.hospitalSystem}`,
    "- Operaciones separadas: CENSAR, MODIFICAR y CITAR. Nunca se inventa un NHC.",
    "- Modo sombra: la IA de EKON propone; una persona valida antes de cualquier escritura.",
    "",
    "## Operaciones incluidas",
    "",
  ];

  if (document.operations.length === 0) {
    lines.push("No hay operaciones con financiación aprobada para traspasar.");
  }

  for (const item of document.operations) {
    lines.push(`### ${item.operation} · ${item.demoCode} · ${item.initials}`);
    lines.push(`- Clave de idempotencia: \`${item.idempotencyKey}\``);
    lines.push(`- Versión: ${item.version}`);
    lines.push(`- Aprobador: ${item.approver.name}`);
    lines.push("- NHC: no informado por QxFlow (EKON no debe recibir un NHC inventado)");
    if (item.operation === "CITAR") {
      lines.push(`- Cita: ${item.resourceId} · ${item.date} · ${item.shift === "morning" ? "mañana" : "tarde"} · ${item.startTime} · ${item.durationMinutes} min`);
    }
    if (item.operation === "MODIFICAR") {
      lines.push(`- Procedimiento: ${item.procedure}`);
    }
    lines.push("- Validación humana obligatoria: sí");
    lines.push("");
  }

  lines.push("## Contrato");
  lines.push("Un reintento con la misma clave de idempotencia nunca duplica el alta.");
  lines.push("Generar o enviar el documento no marca el caso como censado.");
  lines.push("Ante resultado_incierto hay que conciliar antes de reintentar.");
  return lines.join("\n");
}

function upsertOperations(state: LiteState, records: LiteEkonOperationRecord[]): LiteEkonOperationRecord[] {
  const map = new Map(state.ekonOperations.map((item) => [item.idempotencyKey, item]));
  for (const record of records) {
    const previous = map.get(record.idempotencyKey);
    if (previous && SUCCESS_ACKS.includes(previous.ackStatus)) {
      map.set(record.idempotencyKey, previous);
      continue;
    }
    map.set(record.idempotencyKey, record);
  }
  return [...map.values()];
}

export function markEkonDocumentSent(
  state: LiteState,
  actor: LiteActor,
  caseIds: string[],
  channel: "humano" | "agente_ia",
  now = liteNow(state),
): { state: LiteState; error?: string; document?: LiteEkonHandoffDocument } {
  if (caseIds.length === 0) return { state, error: "Seleccione al menos un caso." };

  const blocked = state.ekonOperations.filter(
    (item) => caseIds.includes(item.caseId) && (item.retryBlocked || item.reconciliationRequired),
  );
  if (blocked.length > 0) {
    return { state, error: "Hay un resultado_incierto pendiente de conciliación. No se permite un reintento ciego." };
  }

  const document = buildEkonHandoffDocument(state, actor, channel, caseIds, now);
  const records: LiteEkonOperationRecord[] = document.operations.map((item) => ({
    batchId: document.batchId,
    caseId: item.caseId,
    demoCode: item.demoCode,
    operation: item.operation,
    version: item.version,
    idempotencyKey: item.idempotencyKey,
    approverId: actor.id,
    approverName: actor.name,
    ackStatus: "pendiente",
    retryBlocked: false,
    reconciliationRequired: false,
    nhcAssigned: null,
  }));

  const cases = state.cases.map((item) => {
    if (!caseIds.includes(item.id) || item.cancelled) return item;
    if (item.authorization !== "aprobada") return item;
    if (item.ekonStatus === "confirmado_ekon") return item;
    return { ...item, ekonStatus: "documento_enviado_ia_ekon" as const, circuitStep: "puente_ekon" as const, censused: false };
  });

  return {
    document,
    state: appendLiteAudit(
      { ...state, cases, ekonOperations: upsertOperations(state, records) },
      actor,
      {
        action: "documento_ekon",
        entityType: "puente_ekon",
        entityId: document.batchId,
        previousValue: "pendiente_documento",
        newValue: "documento_enviado_ia_ekon",
        reason: `Envío simulado a IA EKON por canal ${channel}. Generar o enviar no marca censado.`,
      },
      now,
    ),
  };
}

export function applyEkonAck(
  state: LiteState,
  actor: LiteActor,
  idempotencyKey: string,
  ackStatus: LiteEkonAckStatus,
  ackRef: string,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  const current = state.ekonOperations.find((item) => item.idempotencyKey === idempotencyKey);
  if (!current) return { state, error: "No existe una operación EKON con esa clave de idempotencia." };
  if (current.reconciliationRequired && ackStatus !== "existente_verificado" && ackStatus !== "rechazado") {
    return { state, error: "resultado_incierto exige conciliación antes de aceptar otro acuse o reintentar." };
  }
  if (SUCCESS_ACKS.includes(current.ackStatus) && current.ackStatus === ackStatus) {
    return { state };
  }

  const ref = ackRef.trim();
  if (SUCCESS_ACKS.includes(ackStatus) && !ref.startsWith("EKON-DEMO-")) {
    return { state, error: "El acuse de éxito debe ser una referencia comprobable EKON-DEMO-…" };
  }

  const nextRecord: LiteEkonOperationRecord = {
    ...current,
    ackStatus,
    ackRef: ref || current.ackRef,
    retryBlocked: ackStatus === "resultado_incierto" || ackStatus === "duplicado_ambiguo",
    reconciliationRequired: ackStatus === "resultado_incierto" || ackStatus === "duplicado_ambiguo",
  };

  const ekonOperations = state.ekonOperations.map((item) => (item.idempotencyKey === idempotencyKey ? nextRecord : item));
  const caseOps = ekonOperations.filter((item) => item.caseId === current.caseId);
  const censar = caseOps.find((item) => item.operation === "CENSAR");
  const censused = !!censar && SUCCESS_ACKS.includes(censar.ackStatus) && !!censar.ackRef;

  const cases = state.cases.map((item) => {
    if (item.id !== current.caseId) return item;
    return {
      ...item,
      censused,
      ekonStatus: censused ? ("confirmado_ekon" as const) : item.ekonStatus === "pendiente_documento" ? item.ekonStatus : ("documento_enviado_ia_ekon" as const),
      ekonConfirmationRef: censused ? censar?.ackRef : item.ekonConfirmationRef,
    };
  });

  return {
    state: appendLiteAudit(
      { ...state, cases, ekonOperations },
      actor,
      {
        action: ackStatus === "resultado_incierto" ? "conciliacion_ekon" : "confirmacion_ekon",
        entityType: "puente_ekon",
        entityId: idempotencyKey,
        previousValue: current.ackStatus,
        newValue: `${ackStatus}${ref ? ` · ${ref}` : ""}`,
        reason:
          ackStatus === "resultado_incierto"
            ? "Acuse EKON resultado_incierto: bloquear reintento ciego y pasar a conciliación."
            : "Acuse verificable de EKON",
      },
      now,
    ),
  };
}

export function reconcileUncertainAck(
  state: LiteState,
  actor: LiteActor,
  idempotencyKey: string,
  resolution: "existente_verificado" | "rechazado",
  ackRef: string,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  const current = state.ekonOperations.find((item) => item.idempotencyKey === idempotencyKey);
  if (!current) return { state, error: "Operación no encontrada." };
  if (!current.reconciliationRequired) return { state, error: "Esta operación no está pendiente de conciliación." };

  const cleared = {
    ...state,
    ekonOperations: state.ekonOperations.map((item) =>
      item.idempotencyKey === idempotencyKey
        ? { ...item, reconciliationRequired: false, retryBlocked: false, ackStatus: "pendiente" as const }
        : item,
    ),
  };
  return applyEkonAck(cleared, actor, idempotencyKey, resolution, ackRef, now);
}

export function confirmEkonCensus(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  confirmationRef: string,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  const current = state.cases.find((item) => item.id === caseId);
  if (!current) return { state, error: "Caso no encontrado." };
  if (current.ekonStatus !== "documento_enviado_ia_ekon") {
    return { state, error: "Solo se confirma EKON después de enviar el documento puente." };
  }
  const censar = state.ekonOperations.find((item) => item.caseId === caseId && item.operation === "CENSAR");
  if (!censar) return { state, error: "No hay operación CENSAR enviada para este caso." };
  return applyEkonAck(state, actor, censar.idempotencyKey, "creado", confirmationRef, now);
}

export function isCensused(item: LiteCase): boolean {
  return item.censused && item.ekonStatus === "confirmado_ekon" && !!item.ekonConfirmationRef;
}

export function retryEkonOperation(
  state: LiteState,
  actor: LiteActor,
  idempotencyKey: string,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  const current = state.ekonOperations.find((item) => item.idempotencyKey === idempotencyKey);
  if (!current) return { state, error: "Operación no encontrada." };
  if (current.retryBlocked || current.reconciliationRequired) {
    return { state, error: "Reintento bloqueado: concilie el resultado_incierto antes de volver a enviar." };
  }
  if (SUCCESS_ACKS.includes(current.ackStatus)) {
    return {
      state: appendLiteAudit(
        state,
        actor,
        {
          action: "documento_ekon",
          entityType: "puente_ekon",
          entityId: idempotencyKey,
          previousValue: current.ackStatus,
          newValue: current.ackStatus,
          reason: "Reintento idempotente: la misma clave no duplica el alta.",
        },
        now,
      ),
    };
  }
  return markEkonDocumentSent(state, actor, [current.caseId], "humano", now);
}
