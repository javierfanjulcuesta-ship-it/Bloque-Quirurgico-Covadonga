import { appendLiteAudit } from "./audit";
import { canMarkConfirmed, canPlaceCase, casesInSlot, nextFreeStartMinute, slotAvailableMinutes } from "./calendar";
import { canManageCapacity, canOperateReservations, LITE_SURGEONS } from "./constants";
import { liteNow } from "./clock";
import type {
  LiteActor,
  LiteAuthorization,
  LiteCase,
  LiteFunder,
  LitePreopStatus,
  LiteResourceId,
  LiteShift,
  LiteState,
} from "./types";

export interface LiteAppointmentInput {
  demoCode: string;
  initials: string;
  procedure: string;
  resourceId: LiteResourceId;
  date: string;
  shift: LiteShift;
  durationMinutes: number;
  funder: LiteFunder;
  surgeonId: string;
  authorization: LiteAuthorization;
  preop: LitePreopStatus;
  definitive: boolean;
}

function surgeonById(id: string) {
  return LITE_SURGEONS.find((item) => item.id === id) ?? LITE_SURGEONS[0]!;
}

export function bookLiteAppointment(
  state: LiteState,
  actor: LiteActor,
  input: LiteAppointmentInput,
  now = liteNow(state),
): { state: LiteState; error?: string; caseId?: string } {
  if (!canOperateReservations(actor.role)) return { state, error: "Este perfil no puede dar citas." };
  const demoCode = input.demoCode.trim();
  const initials = input.initials.trim();
  if (!demoCode.startsWith("HC-LITE-DEMO-")) return { state, error: "Use un código ficticio HC-LITE-DEMO-…" };
  if (!initials) return { state, error: "Indique las iniciales del paciente ficticio." };
  if (state.cases.some((item) => !item.cancelled && item.demoCode === demoCode)) {
    return { state, error: "Ya existe una cita demo con ese código." };
  }

  const slotCases = casesInSlot(state.cases, input.date, input.resourceId, input.shift);
  const available = slotAvailableMinutes(state.capacity, input.date, input.resourceId, input.shift);
  const startMinute = nextFreeStartMinute(slotCases, input.durationMinutes, available);
  if (startMinute === null) return { state, error: "No hay hueco libre en este turno." };

  const placement = canPlaceCase({
    cases: state.cases,
    rules: state.capacity,
    date: input.date,
    resourceId: input.resourceId,
    shift: input.shift,
    startMinute,
    durationMinutes: input.durationMinutes,
  });
  if (!placement.ok) return { state, error: placement.reason };

  const surgeon = surgeonById(input.surgeonId);
  const created: LiteCase = {
    id: `lite-case-${now.getTime()}`,
    demoCode,
    initials,
    procedure: input.procedure.trim() || "Procedimiento demo",
    specialty: input.resourceId === "Q2" ? "oftalmologia" : "general",
    resourceId: input.resourceId,
    date: input.date,
    shift: input.shift,
    startMinute,
    durationMinutes: input.durationMinutes,
    status: "provisional",
    funder: input.funder,
    authorization: input.authorization,
    authorizationRef: input.authorization === "aprobada" ? `AUTH-DEMO-${demoCode.slice(-3)}` : "",
    authorizationValidUntil: input.date,
    authorizedSessions: 1,
    preop: input.preop,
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
    tableReceived: true,
    expiryWarned: false,
    requiresRevalidation: false,
    version: 1,
  };

  if (input.definitive) {
    const allowed = canMarkConfirmed(created);
    if (!allowed.ok) return { state, error: allowed.reason ?? "No se puede dejar como definitiva." };
    created.status = "confirmado";
    created.circuitStep = "listo_cierre";
  }

  return {
    caseId: created.id,
    state: appendLiteAudit(
      { ...state, cases: [...state.cases, created] },
      actor,
      {
        action: "alta",
        entityType: "caso",
        entityId: created.id,
        previousValue: "",
        newValue: `${created.demoCode} · ${created.status} · ${created.resourceId} · ${created.date}`,
        reason: "Cita creada desde el calendario de citación.",
      },
      now,
    ),
  };
}

export function updateLiteAppointment(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  patch: Partial<LiteAppointmentInput>,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  if (!canOperateReservations(actor.role)) return { state, error: "Este perfil no puede editar citas." };
  const current = state.cases.find((item) => item.id === caseId && !item.cancelled);
  if (!current) return { state, error: "Cita no encontrada." };

  const nextDate = patch.date ?? current.date;
  const nextResource = patch.resourceId ?? current.resourceId;
  const nextShift = patch.shift ?? current.shift;
  const nextDuration = patch.durationMinutes ?? current.durationMinutes;
  const moved = nextDate !== current.date || nextResource !== current.resourceId || nextShift !== current.shift || nextDuration !== current.durationMinutes;
  let startMinute = current.startMinute;
  if (moved) {
    const slotCases = casesInSlot(state.cases, nextDate, nextResource, nextShift).filter((item) => item.id !== caseId);
    const available = slotAvailableMinutes(state.capacity, nextDate, nextResource, nextShift);
    const free = nextFreeStartMinute(slotCases, nextDuration, available);
    if (free === null) return { state, error: "No hay hueco libre para reprogramar." };
    startMinute = free;
    const placement = canPlaceCase({
      cases: state.cases,
      rules: state.capacity,
      date: nextDate,
      resourceId: nextResource,
      shift: nextShift,
      startMinute,
      durationMinutes: nextDuration,
      ignoreCaseId: caseId,
    });
    if (!placement.ok) return { state, error: placement.reason };
  }

  const surgeon = patch.surgeonId ? surgeonById(patch.surgeonId) : null;
  const updated: LiteCase = {
    ...current,
    demoCode: patch.demoCode?.trim() || current.demoCode,
    initials: patch.initials?.trim() || current.initials,
    procedure: patch.procedure?.trim() || current.procedure,
    resourceId: nextResource,
    date: nextDate,
    shift: nextShift,
    startMinute,
    durationMinutes: nextDuration,
    funder: patch.funder ?? current.funder,
    authorization: patch.authorization ?? current.authorization,
    preop: patch.preop ?? current.preop,
    surgeonId: surgeon?.id ?? current.surgeonId,
    surgeonName: surgeon?.name ?? current.surgeonName,
    surgeonInitials: surgeon?.initials ?? current.surgeonInitials,
    version: current.version + 1,
    requiresRevalidation:
      (patch.date !== undefined && patch.date !== current.date) ||
      (patch.procedure !== undefined && patch.procedure !== current.procedure) ||
      (patch.funder !== undefined && patch.funder !== current.funder)
        ? true
        : current.requiresRevalidation,
  };

  if (patch.definitive === true) {
    const allowed = canMarkConfirmed({ ...updated, requiresRevalidation: false });
    if (!allowed.ok) return { state, error: allowed.reason ?? "No se puede dejar como definitiva." };
    updated.status = "confirmado";
    updated.requiresRevalidation = false;
  } else if (patch.definitive === false) {
    updated.status = "provisional";
  }

  return {
    state: appendLiteAudit(
      { ...state, cases: state.cases.map((item) => (item.id === caseId ? updated : item)) },
      actor,
      {
        action: "modificacion",
        entityType: "caso",
        entityId: caseId,
        previousValue: `${current.date} · ${current.resourceId} · ${current.status}`,
        newValue: `${updated.date} · ${updated.resourceId} · ${updated.status}`,
        reason: "Cita editada o reprogramada desde el calendario.",
      },
      now,
    ),
  };
}

export function cancelLiteAppointment(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  if (!canOperateReservations(actor.role)) return { state, error: "Este perfil no puede cancelar citas." };
  const current = state.cases.find((item) => item.id === caseId && !item.cancelled);
  if (!current) return { state, error: "Cita no encontrada." };
  return {
    state: appendLiteAudit(
      { ...state, cases: state.cases.map((item) => (item.id === caseId ? { ...item, cancelled: true } : item)) },
      actor,
      {
        action: "cancelacion",
        entityType: "caso",
        entityId: caseId,
        previousValue: current.demoCode,
        newValue: "cancelada",
        reason: "Cancelación desde el calendario de citación.",
      },
      now,
    ),
  };
}

export function toggleLiteShift(
  state: LiteState,
  actor: LiteActor,
  target: { date: string; resourceId: LiteResourceId; shift: LiteShift },
  now = liteNow(state),
): { state: LiteState; error?: string } {
  if (!canManageCapacity(actor.role)) return { state, error: "Solo el Gestor puede cerrar o abrir un turno." };
  const previous = state.capacity.find(
    (rule) => rule.date === target.date && rule.resourceId === target.resourceId && rule.shift === target.shift,
  );
  if (previous?.mode === "closed") {
    return {
      state: appendLiteAudit(
        { ...state, capacity: state.capacity.filter((rule) => rule.id !== previous.id) },
        actor,
        {
          action: "reapertura",
          entityType: "capacidad",
          entityId: previous.id,
          previousValue: "cerrado",
          newValue: "abierto",
          reason: "Apertura de turno desde el calendario.",
        },
        now,
      ),
    };
  }

  const nextRule = {
    id: previous?.id ?? `cap-${target.date}-${target.resourceId}-${target.shift}`,
    date: target.date,
    resourceId: target.resourceId,
    shift: target.shift,
    mode: "closed" as const,
    availableMinutes: 0,
    reasonCategory: "otro" as const,
    reason: "Cierre de turno",
  };
  return {
    state: appendLiteAudit(
      {
        ...state,
        capacity: [...state.capacity.filter((rule) => !(rule.date === target.date && rule.resourceId === target.resourceId && rule.shift === target.shift)), nextRule],
      },
      actor,
      {
        action: "cierre_quirofano",
        entityType: "capacidad",
        entityId: nextRule.id,
        previousValue: previous ? previous.mode : "abierto",
        newValue: "cerrado",
        reason: "Cierre de turno desde el calendario.",
      },
      now,
    ),
  };
}
