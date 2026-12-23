import { canManageCapacity, shiftTotalMinutes } from "./constants";
import { activeCases, casesInSlot, findCapacityRule, slotAvailableMinutes } from "./calendar";
import { appendLiteAudit } from "./audit";
import type {
  LiteActor,
  LiteEfficiencyCandidate,
  LiteEfficiencyLevel,
  LiteEfficiencyOverride,
  LiteEfficiencyResult,
  LiteResourceId,
  LiteShift,
  LiteState,
} from "./types";

const SHORT_CASE_MAX = 120;
export const NEARLY_EMPTY_MINUTES = 90;
export const NEARLY_EMPTY_RATIO = 0.25;
const OR_IDS: LiteResourceId[] = ["Q1", "Q2", "Q3"];

const LEVEL_LABEL: Record<LiteEfficiencyLevel, { label: string; shortLabel: string }> = {
  recomendado: { label: "Recomendado (Prioritario)", shortLabel: "Recomendado" },
  disponible: { label: "Disponible", shortLabel: "Disponible" },
  evitar: { label: "Evitar (Revisar con Gestor)", shortLabel: "Evitar" },
  bloqueado: { label: "Bloqueado (No ofertar)", shortLabel: "Bloqueado" },
};

function isFridayAfternoon(date: string, shift: LiteShift): boolean {
  return new Date(`${date}T12:00:00`).getDay() === 5 && shift === "afternoon";
}

function casesInShift(cases: LiteState["cases"], date: string, shift: LiteShift) {
  return activeCases(cases).filter((item) => item.date === date && item.shift === shift);
}

function occupiedMinutes(cases: LiteState["cases"]): number {
  return cases.reduce((sum, item) => sum + item.durationMinutes, 0);
}

function openOperatingRooms(
  capacity: LiteState["capacity"],
  date: string,
  shift: LiteShift,
): number {
  return OR_IDS.filter((resourceId) => slotAvailableMinutes(capacity, date, resourceId, shift) > 0).length;
}

function nextSequentialStart(slotCases: LiteState["cases"]): number {
  return slotCases.reduce((end, item) => Math.max(end, item.startMinute + item.durationMinutes), 0);
}

function maxSimultaneousSurgeons(
  shiftCases: LiteState["cases"],
  candidate?: { surgeonId: string; startMinute: number; durationMinutes: number } | null,
): number {
  const intervals = shiftCases.map((item) => ({
    surgeonId: item.surgeonId,
    start: item.startMinute,
    end: item.startMinute + item.durationMinutes,
  }));
  if (candidate) {
    intervals.push({
      surgeonId: candidate.surgeonId,
      start: candidate.startMinute,
      end: candidate.startMinute + candidate.durationMinutes,
    });
  }
  const points = [...new Set(intervals.flatMap((item) => [item.start, item.end]))].sort((a, b) => a - b);
  let max = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const mid = (points[i]! + points[i + 1]!) / 2;
    const surgeons = new Set(
      intervals.filter((item) => item.start <= mid && mid < item.end).map((item) => item.surgeonId),
    );
    max = Math.max(max, surgeons.size);
  }
  return max;
}

function result(level: LiteEfficiencyLevel, reason: string, overridden = false): LiteEfficiencyResult {
  return { level, reason, overridden, ...LEVEL_LABEL[level] };
}

export function evaluateSlotEfficiency(input: {
  date: string;
  resourceId: LiteResourceId;
  shift: LiteShift;
  cases: LiteState["cases"];
  capacity: LiteState["capacity"];
  overrides?: LiteEfficiencyOverride[];
  candidate?: LiteEfficiencyCandidate | null;
}): LiteEfficiencyResult {
  const slotCases = casesInSlot(input.cases, input.date, input.resourceId, input.shift);
  const shiftCases = casesInShift(input.cases, input.date, input.shift);
  const available = slotAvailableMinutes(input.capacity, input.date, input.resourceId, input.shift);
  const used = occupiedMinutes(slotCases);
  const remaining = Math.max(0, available - used);
  const rule = findCapacityRule(input.capacity, input.date, input.resourceId, input.shift);
  const candidate = input.candidate ?? null;
  const duration = candidate?.durationMinutes ?? 0;
  const shortCase = !candidate || duration <= SHORT_CASE_MAX;
  const privateCase = candidate?.funder === "privado";
  const longAlready = shiftCases.some((item) => item.durationMinutes > SHORT_CASE_MAX);
  const shiftOccupied = occupiedMinutes(shiftCases);
  const shiftCapacity = shiftTotalMinutes(input.shift);
  const nearlyEmpty = shiftOccupied < NEARLY_EMPTY_MINUTES || (shiftCapacity > 0 && shiftOccupied / shiftCapacity < NEARLY_EMPTY_RATIO);
  const fridayAfternoon = isFridayAfternoon(input.date, input.shift);
  const onlyOphthalmology = shiftCases.length > 0 && shiftCases.every((item) => item.specialty === "oftalmologia");
  const openRooms = new Set(
    shiftCases.map((item) => item.resourceId).filter((resourceId) => resourceId === "Q1" || resourceId === "Q2" || resourceId === "Q3"),
  );
  const thisRoomOpen = slotCases.length > 0;
  const openRoomCount = openOperatingRooms(input.capacity, input.date, input.shift);
  const candidatePlacement = candidate?.surgeonId
    ? {
        surgeonId: candidate.surgeonId,
        startMinute: nextSequentialStart(slotCases),
        durationMinutes: duration,
      }
    : null;
  const simultaneousSurgeons = maxSimultaneousSurgeons(shiftCases, candidatePlacement);

  if (rule?.mode === "closed" || available <= 0) {
    return result("bloqueado", rule?.reason || "Turno o quirófano cerrado por control de capacidad.");
  }
  if (rule?.mode === "limited" && remaining <= 0) {
    return result("bloqueado", rule.reason || "Capacidad limitada agotada: no se puede ofertar.");
  }
  if (candidate && duration > remaining) {
    return result("bloqueado", `No caben ${duration} min: quedan ${remaining} min en este quirófano/turno.`);
  }

  const override = input.overrides?.find(
    (item) => item.date === input.date && item.resourceId === input.resourceId && item.shift === input.shift,
  );
  if (override) {
    return result(override.level, `Override del Gestor: ${override.reason}`, true);
  }

  if (candidate && duration > 0 && (duration > remaining || used + duration > shiftTotalMinutes(input.shift))) {
    return result("evitar", "El caso exigiría LIVO, horas extra o prolongación del turno.");
  }
  if (simultaneousSurgeons > openRoomCount) {
    return result(
      "bloqueado",
      `Habría ${simultaneousSurgeons} cirujanos operando a la vez y solo hay ${openRoomCount} quirófano(s) abierto(s). Más de 3 cirujanos en el turno sí caben si operan de forma secuencial.`,
    );
  }

  if (
    candidate &&
    shortCase &&
    !thisRoomOpen &&
    openRooms.size > 0 &&
    (input.resourceId === "Q1" || input.resourceId === "Q2" || input.resourceId === "Q3")
  ) {
    const chainable = [...openRooms].some((resourceId) => {
      if (resourceId === input.resourceId) return false;
      const otherAvailable = slotAvailableMinutes(input.capacity, input.date, resourceId, input.shift);
      const otherUsed = occupiedMinutes(casesInSlot(input.cases, input.date, resourceId, input.shift));
      return otherAvailable - otherUsed >= duration;
    });
    if (chainable) {
      return result("evitar", "Abrir un segundo o tercer quirófano en paralelo solo para un procedimiento corto, habiendo hueco encadenable en un quirófano ya abierto.");
    }
  }

  if ((fridayAfternoon || nearlyEmpty) && candidate && shortCase && !privateCase && !longAlready) {
    return result(
      "evitar",
      fridayAfternoon
        ? "Viernes por la tarde sin procedimiento largo ya programado, con caso ≤ 120 min de mutua/aseguradora."
        : "Turno casi vacío (<90 min ocupados o <25 % de ocupación) para un caso ≤ 120 min que no es privado.",
    );
  }
  if (!candidate && fridayAfternoon && !longAlready) {
    return result("evitar", "Viernes por la tarde sin procedimiento largo ya programado: recomendación base de revisión.");
  }

  if (candidate && shortCase && thisRoomOpen && remaining >= duration) {
    return result("recomendado", "Compactación: encadenar un caso corto detrás de otros en el mismo quirófano ya abierto.");
  }
  if (onlyOphthalmology && (input.resourceId === "Q2" || input.resourceId === "Q1" || candidate?.specialty === "oftalmologia")) {
    return result("recomendado", "Turno solo de Oftalmología en Q2 (2 TCAE, 0 enfermeras Qx): su enfermería no cuenta como dotación de enfermería para Q1/Q3.");
  }
  if (candidate?.specialty === "oftalmologia" && input.resourceId === "Q2" && remaining >= (duration || 1)) {
    return result("recomendado", "Q2 reservado a Oftalmología con el bloque del turno aprovechable.");
  }
  if (thisRoomOpen && remaining >= (duration || 30) && !fridayAfternoon) {
    return result("recomendado", "Turno ya abierto con equipo previsto y minutos suficientes, sin LIVO ni prolongación.");
  }

  if ((fridayAfternoon || nearlyEmpty) && candidate && (duration > SHORT_CASE_MAX || privateCase || longAlready)) {
    return result("disponible", "Hueco válido sin prioridad especial: caso largo, privado o turno que ya tiene un procedimiento largo.");
  }

  return result("disponible", "Hueco válido sin prioridad especial ni penalización.");
}

export function applyEfficiencyOverride(
  state: LiteState,
  actor: LiteActor,
  input: LiteEfficiencyOverride,
  now = new Date(),
): { state: LiteState; error?: string } {
  if (!canManageCapacity(actor.role)) {
    return { state, error: "Solo Gestor o Gestor Anestesista pueden forzar la recomendación de un turno." };
  }
  const reason = input.reason.trim();
  if (!reason) return { state, error: "Indique un motivo breve para el override." };
  const current = evaluateSlotEfficiency({
    date: input.date,
    resourceId: input.resourceId,
    shift: input.shift,
    cases: state.cases,
    capacity: state.capacity,
    overrides: [],
  });
  if (current.level === "bloqueado") {
    return { state, error: "No se puede saltar un bloqueo de cierre o capacidad. Reabra el turno primero." };
  }

  const previous = state.efficiencyOverrides.find(
    (item) => item.date === input.date && item.resourceId === input.resourceId && item.shift === input.shift,
  );
  const nextOverride = { ...input, reason };
  const efficiencyOverrides = [
    ...state.efficiencyOverrides.filter(
      (item) => !(item.date === input.date && item.resourceId === input.resourceId && item.shift === input.shift),
    ),
    nextOverride,
  ];

  return {
    state: appendLiteAudit(
      { ...state, efficiencyOverrides },
      actor,
      {
        action: "override_eficiencia",
        entityType: "eficiencia",
        entityId: `${input.date}|${input.resourceId}|${input.shift}`,
        previousValue: previous ? `${previous.level}:${previous.reason}` : current.level,
        newValue: `${nextOverride.level}:${nextOverride.reason}`,
        reason,
      },
      now,
    ),
  };
}

export function efficiencyToneClass(level: LiteEfficiencyLevel): string {
  if (level === "recomendado") return "border-teal-500 bg-teal-50 text-teal-950";
  if (level === "disponible") return "border-slate-400 bg-slate-100 text-slate-800";
  if (level === "evitar") return "border-amber-500 bg-amber-50 text-amber-950";
  return "border-slate-700 bg-slate-700 text-white";
}
