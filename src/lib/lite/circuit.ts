import { canOperateReservations, LITE_SURGEONS } from "./constants";
import { canMarkConfirmed, canPlaceCase, casesInSlot, nextFreeStartMinute, slotAvailableMinutes } from "./calendar";
import { nearestPreopSlot } from "./dates";
import { appendLiteAudit } from "./audit";
import { proposeFromTable, simulatedMultipatientTable } from "./shadowAi";
import { acquireSlotHold, releaseSlotHold, slotHoldKey } from "./concurrency";
import { assertOperationalChange, postCloseAuditReason } from "./operationalClose";
import { liteNow, operationalPhase, operationalPhaseLabel } from "./clock";
import { markTableReceived } from "./expiry";
import { isWeekClosed } from "./postClose";
import { markCaseChangedForRevalidation } from "./postClose";
import type {
  LiteActor,
  LiteAuthorization,
  LiteCase,
  LiteFunder,
  LitePreopStatus,
  LiteResourceId,
  LiteShadowProposal,
  LiteShift,
  LiteState,
} from "./types";

function surgeonByInitials(initials: string) {
  return LITE_SURGEONS.find((item) => item.initials === initials) ?? LITE_SURGEONS[0]!;
}

export function createAvailabilityRequest(
  state: LiteState,
  actor: LiteActor,
  input: {
    surgeonInitials: string;
    procedure: string;
    preferredDate: string;
    preferredShift: LiteShift;
    durationMinutes: number;
    funder: LiteFunder;
  },
  now = new Date(),
): { state: LiteState; error?: string } {
  if (!canOperateReservations(actor.role) && actor.role !== "cirujano") return { state, error: "Rol no autorizado." };
  if (!input.procedure.trim()) return { state, error: "Indique el procedimiento demo." };
  const request = {
    id: `req-${now.getTime()}`,
    surgeonInitials: input.surgeonInitials,
    procedure: input.procedure.trim(),
    preferredDate: input.preferredDate,
    preferredShift: input.preferredShift,
    durationMinutes: input.durationMinutes,
    funder: input.funder,
    status: "abierta" as const,
  };
  return {
    state: appendLiteAudit(
      { ...state, requests: [...state.requests, request] },
      actor,
      {
        action: "alta",
        entityType: "solicitud",
        entityId: request.id,
        previousValue: "",
        newValue: `${request.procedure} · ${request.preferredDate} · ${request.preferredShift}`,
        reason: "Solicitud de disponibilidad",
      },
      now,
    ),
  };
}

export function createProvisionalReservation(
  state: LiteState,
  actor: LiteActor,
  input: {
    demoCode: string;
    initials: string;
    procedure: string;
    specialty?: LiteCase["specialty"];
    resourceId: LiteResourceId;
    date: string;
    shift: LiteShift;
    durationMinutes: number;
    funder: LiteFunder;
    surgeonInitials: string;
    requestId?: string;
    startMinute?: number;
    changeReason?: string;
  },
  now = liteNow(state),
): { state: LiteState; error?: string; caseId?: string } {
  if (!canOperateReservations(actor.role)) return { state, error: "Rol no autorizado." };
  const gate = assertOperationalChange(state, actor, input.changeReason, now);
  if (!gate.ok) return { state, error: gate.error };
  if (isWeekClosed(state, input.date)) {
    return { state, error: "La semana está cerrada. Use «Registrar solicitud de cambio post-cierre»." };
  }

  const held = acquireSlotHold(state, actor, { date: input.date, resourceId: input.resourceId, shift: input.shift }, now);
  if (held.error) return { state: held.state, error: held.error };
  state = held.state;
  const demoCode = input.demoCode.trim();
  const initials = input.initials.trim();
  if (!demoCode.startsWith("HC-LITE-DEMO-")) {
    return { state: releaseSlotHold(state, actor, slotHoldKey(input.date, input.resourceId, input.shift)), error: "Use un código ficticio HC-LITE-DEMO-…" };
  }
  if (!initials) return { state: releaseSlotHold(state, actor, slotHoldKey(input.date, input.resourceId, input.shift)), error: "Indique iniciales de demostración." };
  if (state.cases.some((item) => !item.cancelled && item.demoCode === demoCode)) {
    return { state: releaseSlotHold(state, actor, slotHoldKey(input.date, input.resourceId, input.shift)), error: "Ya existe un caso demo con ese código." };
  }

  const slotCases = casesInSlot(state.cases, input.date, input.resourceId, input.shift);
  const available = slotAvailableMinutes(state.capacity, input.date, input.resourceId, input.shift);
  const startMinute = input.startMinute ?? nextFreeStartMinute(slotCases, input.durationMinutes, available);
  if (startMinute === null) {
    return { state: releaseSlotHold(state, actor, slotHoldKey(input.date, input.resourceId, input.shift)), error: "No hay hueco libre sin solapamiento en este turno." };
  }

  const placement = canPlaceCase({
    cases: state.cases,
    rules: state.capacity,
    date: input.date,
    resourceId: input.resourceId,
    shift: input.shift,
    startMinute,
    durationMinutes: input.durationMinutes,
  });
  if (!placement.ok) {
    return { state: releaseSlotHold(state, actor, slotHoldKey(input.date, input.resourceId, input.shift)), error: placement.reason };
  }

  const surgeon = surgeonByInitials(input.surgeonInitials);
  const created: LiteCase = {
    id: `lite-case-${now.getTime()}`,
    demoCode,
    initials,
    procedure: input.procedure.trim(),
    specialty: input.specialty ?? "general",
    resourceId: input.resourceId,
    date: input.date,
    shift: input.shift,
    startMinute,
    durationMinutes: input.durationMinutes,
    status: "provisional",
    funder: input.funder,
    authorization: "pendiente",
    authorizationRef: "",
    authorizationValidUntil: input.date,
    authorizedSessions: 1,
    preop: "sin_citar",
    patientsLinked: true,
    callStatus: "pendiente",
    phoneDemo: "600 000 000",
    surgeonId: surgeon.id,
    surgeonName: surgeon.name,
    surgeonInitials: surgeon.initials,
    ekonStatus: "pendiente_documento",
    censused: false,
    cancelled: false,
    circuitStep: "reserva_provisional",
    reservedAt: now.toISOString(),
    tableReceived: false,
    expiryWarned: false,
    requiresRevalidation: operationalPhase(now) !== "abierto",
    version: 1,
  };

  const requests = input.requestId
    ? state.requests.map((item) => (item.id === input.requestId ? { ...item, status: "reservada" as const } : item))
    : state.requests;

  const phase = operationalPhase(now);
  return {
    caseId: created.id,
    state: appendLiteAudit(
      releaseSlotHold({ ...state, cases: [...state.cases, created], requests }, actor, slotHoldKey(input.date, input.resourceId, input.shift)),
      actor,
      {
        action: phase === "abierto" ? "alta" : "cambio_postcierre",
        entityType: "caso",
        entityId: created.id,
        previousValue: "",
        newValue: `${created.demoCode} · provisional · ${created.resourceId} · ${created.date}`,
        reason:
          phase === "abierto"
            ? "Reserva provisional de hueco. Una reserva provisional nunca equivale a paciente confirmado."
            : postCloseAuditReason(input.changeReason ?? "", operationalPhaseLabel(phase)),
      },
      now,
    ),
  };
}

export function loadShadowTable(state: LiteState, actor: LiteActor, now = liteNow(state)): LiteState {
  const proposals = proposeFromTable(simulatedMultipatientTable(now), state, now);
  const withTable = {
    ...state,
    shadowProposals: proposals,
    tableLoaded: true,
    cases: state.cases.map((item) =>
      !item.cancelled && item.status === "provisional" ? { ...item, tableReceived: true } : item,
    ),
  };
  return appendLiteAudit(
    withTable,
    actor,
    {
      action: "modificacion",
      entityType: "propuesta_ia",
      entityId: "tabla-demo",
      previousValue: state.tableLoaded ? "tabla previa" : "sin tabla",
      newValue: `${proposals.length} filas propuestas en modo sombra`,
      reason: "Carga simulada de tabla multipaciente",
    },
    now,
  );
}

export function validateShadowProposal(
  state: LiteState,
  actor: LiteActor,
  proposalId: string,
  now = new Date(),
): { state: LiteState; error?: string } {
  const proposal = state.shadowProposals.find((item) => item.id === proposalId);
  if (!proposal) return { state, error: "Propuesta no encontrada." };
  if (proposal.rejected) return { state, error: "La propuesta ya fue rechazada." };
  if (proposal.recommendation !== "alta") {
    return { state, error: "Solo se puede validar un alta limpia. Revise errores o duplicados." };
  }
  if (proposal.resourceId === "desconocido" || proposal.shift === "desconocido" || proposal.funder === "desconocido") {
    return { state, error: "La propuesta tiene campos incompletos." };
  }

  const created = createProvisionalReservation(
    state,
    actor,
    {
      demoCode: proposal.demoCode,
      initials: proposal.initials,
      procedure: proposal.procedure,
      resourceId: proposal.resourceId,
      date: proposal.date,
      shift: proposal.shift,
      durationMinutes: proposal.durationMinutes,
      funder: proposal.funder,
      surgeonInitials: proposal.surgeonInitials,
    },
    now,
  );
  if (created.error) return created;

  const withReceived = markTableReceived(created.state, created.caseId ?? "");
  const shadowProposals = withReceived.shadowProposals.map((item) =>
    item.id === proposalId ? { ...item, validated: true } : item,
  );
  return {
    state: appendLiteAudit(
      { ...withReceived, shadowProposals },
      actor,
      {
        action: "validacion_humana",
        entityType: "propuesta_ia",
        entityId: proposalId,
        previousValue: "propuesta_sombra",
        newValue: `alta validada ${proposal.demoCode}`,
        reason: "Validación humana de propuesta IA en modo sombra",
      },
      now,
    ),
  };
}

export function rejectShadowProposal(
  state: LiteState,
  actor: LiteActor,
  proposalId: string,
  reason: string,
  now = new Date(),
): { state: LiteState; error?: string } {
  const proposal = state.shadowProposals.find((item) => item.id === proposalId);
  if (!proposal) return { state, error: "Propuesta no encontrada." };
  const shadowProposals = state.shadowProposals.map((item) =>
    item.id === proposalId ? { ...item, rejected: true } : item,
  );
  return {
    state: appendLiteAudit(
      { ...state, shadowProposals },
      actor,
      {
        action: "cancelacion",
        entityType: "propuesta_ia",
        entityId: proposalId,
        previousValue: proposal.recommendation,
        newValue: "rechazada",
        reason: reason.trim() || "Rechazo humano de propuesta IA",
      },
      now,
    ),
  };
}

function patchCase(
  state: LiteState,
  caseId: string,
  patch: Partial<LiteCase>,
): { next: LiteState; previous: LiteCase; updated: LiteCase } | { error: string } {
  const previous = state.cases.find((item) => item.id === caseId);
  if (!previous) return { error: "Caso no encontrado." };
  const updated = { ...previous, ...patch };
  return {
    previous,
    updated,
    next: { ...state, cases: state.cases.map((item) => (item.id === caseId ? updated : item)) },
  };
}

export function updateAuthorization(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  authorization: LiteAuthorization,
  now = liteNow(state),
  changeReason?: string,
): { state: LiteState; error?: string } {
  const gate = assertOperationalChange(state, actor, changeReason, now);
  if (!gate.ok) return { state, error: gate.error };
  const currentAuth = state.cases.find((item) => item.id === caseId);
  if (currentAuth && isWeekClosed(state, currentAuth.date)) {
    return { state, error: "La semana está cerrada. Use «Registrar solicitud de cambio post-cierre»." };
  }
  const patched = patchCase(state, caseId, {
    authorization,
    status: authorization === "aprobada" ? state.cases.find((item) => item.id === caseId)?.status ?? "provisional" : "provisional",
    circuitStep: authorization === "aprobada" ? "financiacion" : "financiacion",
  });
  if ("error" in patched) return { state, error: patched.error };

  let nextCase = patched.updated;
  if (authorization === "aprobada") {
    nextCase = {
      ...nextCase,
      authorizationRef: nextCase.authorizationRef || `AUTH-DEMO-${nextCase.demoCode.slice(-3)}`,
      authorizationValidUntil: nextCase.date,
    };
  }
  if (authorization === "aprobada" && nextCase.preop === "sin_citar") {
    nextCase = {
      ...nextCase,
      preop: "citado",
      preopAppointmentAt: nearestPreopSlot(nextCase.date),
      circuitStep: "citacion_preoperatorio",
      version: nextCase.version + 1,
      requiresRevalidation: operationalPhase(now) !== "abierto" ? true : nextCase.requiresRevalidation,
    };
  }
  if (authorization !== "aprobada") {
    nextCase = { ...nextCase, status: nextCase.status === "incidencia" ? "incidencia" : "provisional" };
  }

  const next = {
    ...patched.next,
    cases: patched.next.cases.map((item) => (item.id === caseId ? nextCase : item)),
  };

  return {
    state: appendLiteAudit(
      next,
      actor,
      {
        action: "modificacion",
        entityType: "caso",
        entityId: caseId,
        previousValue: patched.previous.authorization,
        newValue: authorization,
        reason: "Tramitación de financiación/autorización",
      },
      now,
    ),
  };
}

export function updatePreop(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  preop: LitePreopStatus,
  now = new Date(),
): { state: LiteState; error?: string } {
  const current = state.cases.find((item) => item.id === caseId);
  if (!current) return { state, error: "Caso no encontrado." };
  const unlocked = preop === "apto" || preop === "exento_documentado";
  const status = preop === "no_apto" ? "incidencia" : current.status === "confirmado" && !unlocked ? "provisional" : current.status;
  const patched = patchCase(state, caseId, {
    preop,
    status,
    preopExemptionReason: preop === "exento_documentado" ? current.preopExemptionReason || "Protocolo demo de exención documentada" : current.preopExemptionReason,
    incidentReason: preop === "no_apto" ? "Preoperatorio no apto (demo)" : current.incidentReason,
    circuitStep: unlocked ? "listo_cierre" : "citacion_preoperatorio",
  });
  if ("error" in patched) return { state, error: patched.error };
  return {
    state: appendLiteAudit(
      patched.next,
      actor,
      {
        action: "modificacion",
        entityType: "caso",
        entityId: caseId,
        previousValue: patched.previous.preop,
        newValue: preop,
        reason: "Actualización de preoperatorio",
      },
      now,
    ),
  };
}

export function confirmCase(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  now = liteNow(state),
  changeReason?: string,
): { state: LiteState; error?: string } {
  const gate = assertOperationalChange(state, actor, changeReason, now);
  if (!gate.ok) return { state, error: gate.error };
  const current = state.cases.find((item) => item.id === caseId);
  if (!current) return { state, error: "Caso no encontrado." };
  if (current.requiresRevalidation) {
    return { state, error: "Este caso exige revalidación de preoperatorio/financiación antes de confirmar." };
  }
  const allowed = canMarkConfirmed(current);
  if (!allowed.ok) return { state, error: allowed.reason };
  const patched = patchCase(state, caseId, { status: "confirmado", circuitStep: "listo_cierre" });
  if ("error" in patched) return { state, error: patched.error };
  return {
    state: appendLiteAudit(
      patched.next,
      actor,
      {
        action: "modificacion",
        entityType: "caso",
        entityId: caseId,
        previousValue: patched.previous.status,
        newValue: "confirmado",
        reason: "Confirmación tras financiación y preoperatorio",
      },
      now,
    ),
  };
}

export function cancelOrReleaseCase(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  mode: "cancelacion" | "liberacion",
  reason: string,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  const gate = assertOperationalChange(state, actor, reason, now);
  if (!gate.ok) return { state, error: gate.error };
  const current = state.cases.find((item) => item.id === caseId);
  if (!current) return { state, error: "Caso no encontrado." };
  const patched = patchCase(state, caseId, { cancelled: true, status: "provisional" });
  if ("error" in patched) return { state, error: patched.error };
  return {
    state: appendLiteAudit(
      patched.next,
      actor,
      {
        action: mode,
        entityType: "caso",
        entityId: caseId,
        previousValue: `${current.status} · ${current.demoCode}`,
        newValue: mode === "liberacion" ? "hueco liberado" : "cancelado",
        reason: reason.trim() || (mode === "liberacion" ? "Liberación de hueco" : "Cancelación de caso demo"),
      },
      now,
    ),
  };
}

export function markIncident(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  reason: string,
  now = new Date(),
): { state: LiteState; error?: string } {
  const patched = patchCase(state, caseId, {
    status: "incidencia",
    incidentReason: reason.trim() || "Incidencia bloqueante demo",
  });
  if ("error" in patched) return { state, error: patched.error };
  return {
    state: appendLiteAudit(
      patched.next,
      actor,
      {
        action: "modificacion",
        entityType: "caso",
        entityId: caseId,
        previousValue: patched.previous.status,
        newValue: "incidencia",
        reason: reason.trim() || "Incidencia bloqueante",
      },
      now,
    ),
  };
}

export function setDelegationLevel(state: LiteState, level: LiteState["delegationLevel"]): LiteState {
  return { ...state, delegationLevel: level };
}

export function pendingHumanValidations(proposals: LiteShadowProposal[]): LiteShadowProposal[] {
  return proposals.filter((item) => !item.validated && !item.rejected);
}

export function revalidateCaseAfterClose(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  reason: string,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  const gate = assertOperationalChange(state, actor, reason, now);
  if (!gate.ok) return { state, error: gate.error };
  const current = state.cases.find((item) => item.id === caseId);
  if (!current) return { state, error: "Caso no encontrado." };
  const patched = patchCase(state, caseId, { requiresRevalidation: false });
  if ("error" in patched) return { state, error: patched.error };
  return {
    state: appendLiteAudit(
      patched.next,
      actor,
      {
        action: "cambio_postcierre",
        entityType: "caso",
        entityId: caseId,
        previousValue: "revalidacion_pendiente",
        newValue: "revalidado",
        reason: reason.trim(),
      },
      now,
    ),
  };
}

export function updateCaseCoreFields(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  patch: Partial<Pick<LiteCase, "date" | "procedure" | "funder">>,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  const current = state.cases.find((item) => item.id === caseId);
  if (!current) return { state, error: "Caso no encontrado." };
  if (isWeekClosed(state, current.date)) {
    return { state, error: "La semana está cerrada. Use «Registrar solicitud de cambio post-cierre»." };
  }
  if (typeof (patch as { version?: number }).version === "number" && (patch as { version?: number }).version !== current.version) {
    return { state, error: "Versión optimista desfasada: recargue el caso antes de guardar." };
  }
  const updated = { ...markCaseChangedForRevalidation(current, patch), version: current.version + 1 };
  return {
    state: appendLiteAudit(
      { ...state, cases: state.cases.map((item) => (item.id === caseId ? updated : item)) },
      actor,
      {
        action: "modificacion",
        entityType: "caso",
        entityId: caseId,
        previousValue: `${current.date}|${current.procedure}|${current.funder}`,
        newValue: `${updated.date}|${updated.procedure}|${updated.funder}`,
        reason: updated.requiresRevalidation ? "Cambio de fecha, procedimiento o financiador: requiere revalidación." : "Sin cambios relevantes",
      },
      now,
    ),
  };
}

export function updateCallStatus(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  callStatus: LiteCase["callStatus"],
  arrivalTime: string | undefined,
  now = new Date(),
): { state: LiteState; error?: string } {
  const current = state.cases.find((item) => item.id === caseId);
  if (!current) return { state, error: "Caso no encontrado." };
  const patched = patchCase(state, caseId, {
    callStatus,
    arrivalTime: arrivalTime?.trim() || current.arrivalTime,
  });
  if ("error" in patched) return { state, error: patched.error };
  return {
    state: appendLiteAudit(
      patched.next,
      actor,
      {
        action: "llamada_cierre",
        entityType: "cierre",
        entityId: caseId,
        previousValue: patched.previous.callStatus,
        newValue: callStatus,
        reason: "Checklist de cierre semanal del jueves",
      },
      now,
    ),
  };
}
