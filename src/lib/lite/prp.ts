import { appendLiteAudit } from "./audit";
import { activeCases, findCapacityRule } from "./calendar";
import { canViewAllSurgeons } from "./constants";
import { addDaysIso, liteWeekDates, liteWeekStart } from "./dates";
import type {
  LiteActor,
  LiteFunder,
  LitePrpLocation,
  LitePrpSeries,
  LitePrpSession,
  LiteShift,
  LiteState,
} from "./types";

export const PRP_OVERFLOW_NOTICE = "Desborde a Sala de Endoscopias · libre este turno";
export const PRP_CADENCE_NOTE = "según pauta del cirujano";
export const PRP_LOCAL_PREOP_REASON = "Local sin anestesista · exento de preanestesia";
export const UCC_TRANSIT_THRESHOLD = 3;

const OR_IDS = ["Q1", "Q2", "Q3"] as const;

function weekdayDates(now = new Date()): string[] {
  const dates: string[] = [];
  const start = liteWeekStart(now);
  for (let week = 0; week < 8; week += 1) {
    const monday = new Date(start);
    monday.setDate(start.getDate() + week * 7);
    dates.push(...liteWeekDates(monday));
  }
  return dates;
}

function shiftStarts(config: LiteState["uccConfig"], shift: LiteShift): number[] {
  const start = shift === "morning" ? config.morningStart : config.afternoonStart;
  const end = shift === "morning" ? config.morningEnd : config.afternoonEnd;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const from = sh * 60 + sm;
  const to = eh * 60 + em;
  const starts: number[] = [];
  for (let minute = from; minute + config.sessionMinutes <= to; minute += config.sessionMinutes) {
    starts.push(minute - from);
  }
  return starts;
}

export function patientsInTransit(state: LiteState, date: string, shift: LiteShift): number {
  return activeCases(state.cases).filter(
    (item) => item.date === date && item.shift === shift && (OR_IDS as readonly string[]).includes(item.resourceId),
  ).length;
}

export function endoscopiasOccupied(state: LiteState, date: string, shift: LiteShift, sessions = state.prpSessions): boolean {
  const rule = findCapacityRule(state.capacity, date, "Endoscopias", shift);
  if (rule?.mode === "closed") return true;
  const theatreBusy = activeCases(state.cases).some(
    (item) => item.date === date && item.shift === shift && item.resourceId === "Endoscopias",
  );
  const prpBusy = sessions.some(
    (item) => item.status !== "anulada" && item.date === date && item.shift === shift && item.location === "Endoscopias",
  );
  return theatreBusy || prpBusy;
}

export function evaluateUccShift(
  state: LiteState,
  date: string,
  shift: LiteShift,
  sessions = state.prpSessions,
): { location: LitePrpLocation | null; overflow: boolean; saturated: boolean; transit: number; notice?: string } {
  const transit = patientsInTransit(state, date, shift);
  if (transit > UCC_TRANSIT_THRESHOLD) {
    if (!endoscopiasOccupied(state, date, shift, sessions)) {
      return { location: "Endoscopias", overflow: true, saturated: false, transit, notice: PRP_OVERFLOW_NOTICE };
    }
    return { location: null, overflow: false, saturated: true, transit, notice: "UCC saturada: más de 3 pacientes en tránsito y Endoscopias ocupada." };
  }
  return { location: "UCC", overflow: false, saturated: false, transit };
}

function occupiedUccCount(sessions: LitePrpSession[], date: string, shift: LiteShift, startMinute: number): number {
  return sessions.filter(
    (item) =>
      item.status !== "anulada" &&
      item.location === "UCC" &&
      item.date === date &&
      item.shift === shift &&
      item.startMinute === startMinute,
  ).length;
}

function findFreeSlot(
  state: LiteState,
  targetDate: string,
  windowDays: number,
  sessions: LitePrpSession[],
): { date: string; shift: LiteShift; startMinute: number; slotIndex: number; location: LitePrpLocation; overflowNotice?: string } | null {
  const dates = weekdayDates();
  const inWindow = dates.filter((date) => {
    const delta = Math.abs((Date.parse(`${date}T12:00:00`) - Date.parse(`${targetDate}T12:00:00`)) / 86400000);
    return delta <= windowDays;
  });
  const later = dates.filter((date) => date > targetDate && !inWindow.includes(date));
  const ordered = [targetDate, ...inWindow.filter((date) => date !== targetDate), ...later];

  for (const date of ordered) {
    for (const shift of ["morning", "afternoon"] as const) {
      const evaluation = evaluateUccShift(state, date, shift, sessions);
      if (evaluation.saturated) continue;
      if (evaluation.overflow && evaluation.location === "Endoscopias") {
        return {
          date,
          shift,
          startMinute: 0,
          slotIndex: 0,
          location: "Endoscopias",
          overflowNotice: PRP_OVERFLOW_NOTICE,
        };
      }
      for (const startMinute of shiftStarts(state.uccConfig, shift)) {
        const used = occupiedUccCount(sessions, date, shift, startMinute);
        if (used < state.uccConfig.simultaneousSlots) {
          return { date, shift, startMinute, slotIndex: used, location: "UCC" };
        }
      }
    }
  }
  return null;
}

function defaultFunding(funder: LiteFunder, funding?: LitePrpSeries["funding"]): LitePrpSeries["funding"] {
  if (funding) return funding;
  if (funder === "mutua" || funder === "aseguradora") return "bono_completo";
  return "bono_completo";
}

export function createPrpSeries(
  state: LiteState,
  actor: LiteActor,
  input: Partial<LitePrpSeries> & Pick<LitePrpSeries, "demoCode" | "initials" | "prescriberId" | "prescriberName" | "indication">,
  now = new Date(),
): { state: LiteState; error?: string; serieId?: string } {
  if (actor.role === "cirujano" && actor.surgeonId !== input.prescriberId) {
    return { state, error: "El cirujano solo puede crear series propias." };
  }
  if (!input.demoCode.startsWith("HC-LITE-DEMO-")) return { state, error: "Use un código ficticio HC-LITE-DEMO-…" };
  const serieId = `serie-prp-${now.getTime()}`;
  const funder = input.funder ?? "mutua";
  const requiresSedation = Boolean(input.requiresSedation);
  const numSesiones = input.numSesiones ?? 3;
  const series: LitePrpSeries = {
    serieId,
    demoCode: input.demoCode,
    initials: input.initials,
    prescriberId: input.prescriberId,
    prescriberName: input.prescriberName,
    indication: input.indication,
    numSesiones,
    intervaloDias: input.intervaloDias ?? 14,
    ventanaDias: input.ventanaDias ?? 2,
    durationMinutes: input.durationMinutes ?? state.uccConfig.sessionMinutes,
    funder,
    funding: defaultFunding(funder, input.funding),
    voucherUnitsRemaining: (input.funding ?? defaultFunding(funder)) === "autorizacion_por_sesion" ? 0 : numSesiones,
    requiresSedation,
    cadenceNote: PRP_CADENCE_NOTE,
    preop: requiresSedation ? (input.preop ?? "sin_citar") : (input.preop ?? "exento_documentado"),
    preopExemptionReason: requiresSedation ? undefined : (input.preopExemptionReason ?? PRP_LOCAL_PREOP_REASON),
    status: "propuesta",
  };
  return {
    serieId,
    state: appendLiteAudit(
      { ...state, prpSeries: [...state.prpSeries, series] },
      actor,
      {
        action: "serie_prp",
        entityType: "prp",
        entityId: serieId,
        previousValue: "",
        newValue: `${series.demoCode} · ${series.numSesiones} sesiones · ${series.intervaloDias} días · ${PRP_CADENCE_NOTE}`,
        reason: "Alta de serie PRP ficticia",
      },
      now,
    ),
  };
}

export function proposeAutomaticSeries(
  state: LiteState,
  actor: LiteActor,
  serieId: string,
  firstDate: string,
  now = new Date(),
): { state: LiteState; error?: string } {
  const series = state.prpSeries.find((item) => item.serieId === serieId);
  if (!series) return { state, error: "Serie PRP no encontrada." };
  const sessions: LitePrpSession[] = [];
  for (let index = 0; index < series.numSesiones; index += 1) {
    const target = addDaysIso(firstDate, index * series.intervaloDias);
    const slot = findFreeSlot(state, target, series.ventanaDias, [...state.prpSessions.filter((item) => item.serieId !== serieId), ...sessions]);
    if (!slot) return { state, error: `No hay hueco UCC para la sesión ${index + 1}/${series.numSesiones}.` };
    sessions.push({
      id: `${serieId}-s${index + 1}`,
      serieId,
      sessionNum: index + 1,
      sessionTotal: series.numSesiones,
      date: slot.date,
      shift: slot.shift,
      startMinute: slot.startMinute,
      durationMinutes: series.durationMinutes,
      slotIndex: slot.slotIndex,
      location: slot.location,
      overflowNotice: slot.overflowNotice,
      status: "propuesta",
      communicated: false,
    });
  }
  const working = {
    ...state,
    prpSessions: [...state.prpSessions.filter((item) => item.serieId !== serieId), ...sessions],
    prpSeries: state.prpSeries.map((item) => (item.serieId === serieId ? { ...item, status: "activa" as const } : item)),
  };
  return {
    state: appendLiteAudit(working, actor, {
      action: "serie_prp",
      entityType: "prp",
      entityId: serieId,
      previousValue: "sin sesiones",
      newValue: `${sessions.length} citas propuestas`,
      reason: "Propuesta automática de serie PRP en UCC",
    }, now),
  };
}

export function markSessionCommunicated(state: LiteState, sessionId: string): LiteState {
  return {
    ...state,
    prpSessions: state.prpSessions.map((item) => (item.id === sessionId ? { ...item, communicated: true, status: item.status === "propuesta" ? "comunicada" : item.status } : item)),
  };
}

export function moveFirstSession(
  state: LiteState,
  actor: LiteActor,
  serieId: string,
  newDate: string,
  now = new Date(),
): { state: LiteState; error?: string; proposal: LitePrpSession[] } {
  const series = state.prpSeries.find((item) => item.serieId === serieId);
  if (!series) return { state, error: "Serie PRP no encontrada.", proposal: [] };
  const sessions = state.prpSessions.filter((item) => item.serieId === serieId).sort((a, b) => a.sessionNum - b.sessionNum);
  const first = sessions.find((item) => item.sessionNum === 1);
  if (!first) return { state, error: "La serie no tiene sesión 1.", proposal: [] };

  const movedFirst: LitePrpSession = { ...first, date: newDate };
  const proposal: LitePrpSession[] = [movedFirst];
  let workingSessions = state.prpSessions.map((item) => (item.id === first.id ? movedFirst : item));

  for (const session of sessions.filter((item) => item.sessionNum > 1)) {
    if (session.status === "realizada") {
      proposal.push(session);
      continue;
    }
    const target = addDaysIso(newDate, (session.sessionNum - 1) * series.intervaloDias);
    const slot = findFreeSlot(state, target, series.ventanaDias, workingSessions.filter((item) => item.id !== session.id));
    if (!slot) return { state, error: `No hay hueco para reproponer la sesión ${session.sessionNum}.`, proposal };
    const proposed = {
      ...session,
      date: slot.date,
      shift: slot.shift,
      startMinute: slot.startMinute,
      slotIndex: slot.slotIndex,
      location: slot.location,
      overflowNotice: slot.overflowNotice,
    };
    proposal.push(proposed);
    if (!session.communicated) {
      workingSessions = workingSessions.map((item) => (item.id === session.id ? proposed : item));
    }
  }

  const communicatedFuture = sessions.filter((item) => item.sessionNum > 1 && item.communicated && item.status !== "realizada");
  return {
    proposal,
    state: appendLiteAudit(
      { ...state, prpSessions: workingSessions },
      actor,
      {
        action: "serie_prp",
        entityType: "prp",
        entityId: serieId,
        previousValue: first.date,
        newValue: newDate,
        reason: communicatedFuture.length
          ? "Sesión 1 movida. Las sesiones futuras ya comunicadas no se mueven solas: requieren reconfirmación administrativa."
          : "Sesión 1 movida y sesiones futuras no comunicadas recolocadas según intervalo.",
      },
      now,
    ),
  };
}

export function cancelSecondSession(
  state: LiteState,
  actor: LiteActor,
  serieId: string,
  now = new Date(),
): { state: LiteState; error?: string } {
  const series = state.prpSeries.find((item) => item.serieId === serieId);
  if (!series) return { state, error: "Serie PRP no encontrada." };
  const second = state.prpSessions.find((item) => item.serieId === serieId && item.sessionNum === 2);
  if (!second) return { state, error: "La serie no tiene sesión 2." };
  return {
    state: appendLiteAudit(
      {
        ...state,
        prpSessions: state.prpSessions.map((item) => (item.id === second.id ? { ...item, status: "anulada" } : item)),
        prpSeries: state.prpSeries.map((item) =>
          item.serieId === serieId
            ? { ...item, status: "pendiente_prescriptor", incident: "pendiente_decision_prescriptor" }
            : item,
        ),
      },
      actor,
      {
        action: "serie_prp",
        entityType: "prp",
        entityId: serieId,
        previousValue: second.status,
        newValue: "pendiente_decision_prescriptor",
        reason: "Sesión 2 anulada. No se marca el tratamiento como completo ni se devuelve el bono sin validación administrativa.",
      },
      now,
    ),
  };
}

export function buildPrpEkonEvents(state: LiteState, serieId: string) {
  const series = state.prpSeries.find((item) => item.serieId === serieId);
  if (!series) return [];
  const sessions = state.prpSessions.filter((item) => item.serieId === serieId && item.status !== "anulada");
  return [
    {
      operation: "CENSAR" as const,
      serieId,
      demoCode: series.demoCode,
      initials: series.initials,
      idempotencyKey: `${serieId}:CENSAR:v1`,
      createsNewHistory: false,
    },
    ...sessions.map((session) => ({
      operation: "CITAR" as const,
      serieId,
      sessionNum: session.sessionNum,
      sessionTotal: session.sessionTotal,
      date: session.date,
      shift: session.shift,
      location: session.location,
      idempotencyKey: `${serieId}:CITAR:${session.sessionNum}:v1`,
      createsNewHistory: false,
    })),
  ];
}

export function projectPrpForRole(state: LiteState, actor: LiteActor) {
  const seesAll = canViewAllSurgeons(actor.role);
  const series = state.prpSeries.filter((item) => seesAll || item.prescriberId === actor.surgeonId);
  const visibleSeriesIds = new Set(series.map((item) => item.serieId));
  const sessions = state.prpSessions.map((session) => {
    if (seesAll || visibleSeriesIds.has(session.serieId)) return { ...session, anonymous: false as const };
    return {
      id: session.id,
      date: session.date,
      shift: session.shift,
      startMinute: session.startMinute,
      durationMinutes: session.durationMinutes,
      slotIndex: session.slotIndex,
      location: session.location,
      status: session.status,
      anonymous: true as const,
      label: "Ocupado",
    };
  });
  return { series, sessions };
}

export function updateUccConfig(state: LiteState, patch: Partial<LiteState["uccConfig"]>): LiteState {
  return { ...state, uccConfig: { ...state.uccConfig, ...patch } };
}
