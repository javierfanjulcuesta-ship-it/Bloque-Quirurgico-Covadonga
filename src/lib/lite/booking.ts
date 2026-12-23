import { appendLiteAudit } from "./audit";
import { canPlaceCase, casesInSlot, nextFreeStartMinute, slotAvailableMinutes } from "./calendar";
import { canManageCapacity, canOperateReservations, LITE_SURGEONS } from "./constants";
import { liteNow } from "./clock";
import type { LiteActor, LiteCase, LiteResourceId, LiteShift, LiteState } from "./types";

export interface LiteReservationInput {
  surgeonName: string;
  resourceId: LiteResourceId;
  date: string;
  shift: LiteShift;
  startMinute?: number;
  durationMinutes: number;
  tableReceived: boolean;
  privatePatient: boolean;
}

function resolveSurgeon(name: string) {
  const needle = name.trim().toLowerCase();
  return LITE_SURGEONS.find((item) => item.name.toLowerCase() === needle || item.initials.toLowerCase() === needle);
}

function nextDemoCode(state: LiteState, now: Date): string {
  const suffix = String(now.getTime()).slice(-6);
  let code = `HC-LITE-DEMO-${suffix}`;
  let attempt = 0;
  while (state.cases.some((item) => item.demoCode === code)) {
    attempt += 1;
    code = `HC-LITE-DEMO-${suffix}${attempt}`;
  }
  return code;
}

export function bookLiteAppointment(
  state: LiteState,
  actor: LiteActor,
  input: LiteReservationInput,
  now = liteNow(state),
): { state: LiteState; error?: string; caseId?: string } {
  if (!canOperateReservations(actor.role)) return { state, error: "Este perfil no puede reservar." };
  const surgeon = resolveSurgeon(input.surgeonName);
  if (!surgeon) return { state, error: "Elija un cirujano de la lista de demostración." };
  if (!Number.isFinite(input.durationMinutes) || input.durationMinutes <= 0) {
    return { state, error: "Indique la duración en minutos." };
  }

  const slotCases = casesInSlot(state.cases, input.date, input.resourceId, input.shift);
  const available = slotAvailableMinutes(state.capacity, input.date, input.resourceId, input.shift);
  const startMinute = input.startMinute ?? nextFreeStartMinute(slotCases, input.durationMinutes, available);
  if (startMinute === null || startMinute < 0) return { state, error: "No hay hueco libre en este turno." };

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

  const demoCode = nextDemoCode(state, now);
  const created: LiteCase = {
    id: `lite-case-${now.getTime()}`,
    demoCode,
    initials: "R.D.",
    procedure: "Reserva de tiempo demo",
    specialty: input.resourceId === "Q2" ? "oftalmologia" : "general",
    resourceId: input.resourceId,
    date: input.date,
    shift: input.shift,
    startMinute,
    durationMinutes: input.durationMinutes,
    status: "provisional",
    funder: input.privatePatient ? "privado" : "mutua",
    authorization: "pendiente",
    authorizationRef: "",
    authorizationValidUntil: input.date,
    authorizedSessions: 1,
    preop: "sin_citar",
    patientsLinked: input.tableReceived,
    callStatus: "pendiente",
    phoneDemo: "600 000 000",
    surgeonId: surgeon.id,
    surgeonName: surgeon.name,
    surgeonInitials: surgeon.initials,
    ekonStatus: "pendiente_documento",
    censused: false,
    cancelled: false,
    circuitStep: input.tableReceived ? "carga_tabla" : "reserva_provisional",
    reservedAt: now.toISOString(),
    tableReceived: input.tableReceived,
    expiryWarned: false,
    requiresRevalidation: false,
    version: 1,
  };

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
        newValue: `${created.surgeonName} · ${created.durationMinutes} min · ${created.tableReceived ? "tabla ya enviada" : "pendiente de tabla"}`,
        reason: "Reserva de tiempo creada desde el calendario.",
      },
      now,
    ),
  };
}

export function updateLiteAppointment(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  patch: Partial<LiteReservationInput>,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  if (!canOperateReservations(actor.role)) return { state, error: "Este perfil no puede editar reservas." };
  const current = state.cases.find((item) => item.id === caseId && !item.cancelled);
  if (!current) return { state, error: "Reserva no encontrada." };

  const surgeon = patch.surgeonName ? resolveSurgeon(patch.surgeonName) : null;
  if (patch.surgeonName && !surgeon) return { state, error: "Elija un cirujano de la lista de demostración." };

  const nextDuration = patch.durationMinutes ?? current.durationMinutes;
  const nextStart = patch.startMinute ?? current.startMinute;
  const placement = canPlaceCase({
    cases: state.cases,
    rules: state.capacity,
    date: current.date,
    resourceId: current.resourceId,
    shift: current.shift,
    startMinute: nextStart,
    durationMinutes: nextDuration,
    ignoreCaseId: caseId,
  });
  if (!placement.ok) return { state, error: placement.reason };

  const tableReceived = patch.tableReceived ?? current.tableReceived;
  const updated: LiteCase = {
    ...current,
    startMinute: nextStart,
    durationMinutes: nextDuration,
    funder: patch.privatePatient === undefined ? current.funder : patch.privatePatient ? "privado" : "mutua",
    surgeonId: surgeon?.id ?? current.surgeonId,
    surgeonName: surgeon?.name ?? current.surgeonName,
    surgeonInitials: surgeon?.initials ?? current.surgeonInitials,
    tableReceived,
    patientsLinked: tableReceived,
    circuitStep: tableReceived ? "carga_tabla" : "reserva_provisional",
    version: current.version + 1,
  };

  return {
    state: appendLiteAudit(
      { ...state, cases: state.cases.map((item) => (item.id === caseId ? updated : item)) },
      actor,
      {
        action: "modificacion",
        entityType: "caso",
        entityId: caseId,
        previousValue: `${current.surgeonName} · ${current.durationMinutes} min · ${current.tableReceived ? "tabla ya enviada" : "pendiente de tabla"}`,
        newValue: `${updated.surgeonName} · ${updated.durationMinutes} min · ${updated.tableReceived ? "tabla ya enviada" : "pendiente de tabla"}`,
        reason: "Reserva actualizada desde el calendario.",
      },
      now,
    ),
  };
}

export function markLiteTableSent(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  return updateLiteAppointment(state, actor, caseId, { tableReceived: true }, now);
}

export function cancelLiteAppointment(
  state: LiteState,
  actor: LiteActor,
  caseId: string,
  now = liteNow(state),
): { state: LiteState; error?: string } {
  if (!canOperateReservations(actor.role)) return { state, error: "Este perfil no puede eliminar reservas." };
  const current = state.cases.find((item) => item.id === caseId && !item.cancelled);
  if (!current) return { state, error: "Reserva no encontrada." };
  return {
    state: appendLiteAudit(
      { ...state, cases: state.cases.map((item) => (item.id === caseId ? { ...item, cancelled: true } : item)) },
      actor,
      {
        action: "cancelacion",
        entityType: "caso",
        entityId: caseId,
        previousValue: current.surgeonName,
        newValue: "eliminada",
        reason: "Reserva eliminada desde el calendario.",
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
