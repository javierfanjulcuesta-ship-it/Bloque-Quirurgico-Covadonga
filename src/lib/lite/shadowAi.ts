import { LITE_RESOURCES, LITE_SURGEONS } from "./constants";
import { addDaysIso, liteNextWeekStart, liteWeekDates } from "./dates";
import type {
  LiteFunder,
  LiteResourceId,
  LiteShadowProposal,
  LiteShift,
  LiteState,
  LiteTableRow,
} from "./types";
import { activeCases } from "./calendar";

function normalize(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function parseFunder(raw: string): LiteFunder | "desconocido" {
  const value = normalize(raw);
  if (value.includes("privad")) return "privado";
  if (value.includes("mutua")) return "mutua";
  if (value.includes("asegur")) return "aseguradora";
  return "desconocido";
}

export function parseResource(raw: string): LiteResourceId | "desconocido" {
  const value = normalize(raw).replace(/\s+/g, "");
  if (value === "q1") return "Q1";
  if (value === "q2") return "Q2";
  if (value === "q3") return "Q3";
  if (value.includes("endoscop")) return "Endoscopias";
  return "desconocido";
}

export function parseShift(raw: string): LiteShift | "desconocido" {
  const value = normalize(raw);
  if (value.includes("manana") || value === "am") return "morning";
  if (value.includes("tarde") || value === "pm") return "afternoon";
  return "desconocido";
}

export function parseWeekdayDate(raw: string, weekDates: string[]): string {
  const value = normalize(raw);
  const map: Record<string, number> = {
    lunes: 0,
    martes: 1,
    miercoles: 2,
    jueves: 3,
    viernes: 4,
  };
  const index = map[value];
  if (index === undefined) return "";
  return weekDates[index] ?? "";
}

/** Tabla multipaciente simulada, 100 % ficticia, para la demo Lite. */
export function simulatedMultipatientTable(now = new Date()): LiteTableRow[] {
  void now;
  return [
    {
      rowIndex: 1,
      demoCode: "HC-LITE-DEMO-101",
      initials: "P.D.",
      procedure: "Colecistectomía demo",
      funder: "Mutua Demo",
      durationMinutes: "70",
      resourceId: "Q2",
      weekday: "martes",
      shift: "mañana",
      surgeonInitials: "C.N.",
    },
    {
      rowIndex: 2,
      demoCode: "HC-LITE-DEMO-001",
      initials: "A.B.",
      procedure: "Hernia demo duplicada",
      funder: "Privado",
      durationMinutes: "50",
      resourceId: "Q1",
      weekday: "lunes",
      shift: "mañana",
      surgeonInitials: "C.N.",
    },
    {
      rowIndex: 3,
      demoCode: "HC-LITE-DEMO-102",
      initials: "",
      procedure: "Artroscopia demo",
      funder: "Aseguradora Demo",
      durationMinutes: "80",
      resourceId: "Q3",
      weekday: "miercoles",
      shift: "tarde",
      surgeonInitials: "C.S.",
    },
    {
      rowIndex: 4,
      demoCode: "HC-LITE-DEMO-103",
      initials: "M.L.",
      procedure: "Endoscopia digestiva demo",
      funder: "Mutua Demo",
      durationMinutes: "40",
      resourceId: "Endoscopias",
      weekday: "jueves",
      shift: "mañana",
      surgeonInitials: "E.D.",
    },
    {
      rowIndex: 5,
      demoCode: "HC-LITE-DEMO-101",
      initials: "P.D.",
      procedure: "Colecistectomía demo repetida",
      funder: "Mutua Demo",
      durationMinutes: "70",
      resourceId: "Q2",
      weekday: "martes",
      shift: "mañana",
      surgeonInitials: "C.N.",
    },
    {
      rowIndex: 6,
      demoCode: "",
      initials: "R.T.",
      procedure: "",
      funder: "desconocido",
      durationMinutes: "abc",
      resourceId: "QX",
      weekday: "sabado",
      shift: "noche",
      surgeonInitials: "Z.Z.",
    },
  ];
}

export function proposeFromTable(
  rows: LiteTableRow[],
  state: LiteState,
  now = new Date(),
): LiteShadowProposal[] {
  const weekDates = liteWeekDates(liteNextWeekStart(now));
  const existingCodes = new Set(activeCases(state.cases).map((item) => item.demoCode));
  const seenInTable = new Map<string, number>();

  return rows.map((row) => {
    const issues: string[] = [];
    const demoCode = row.demoCode.trim();
    const initials = row.initials.trim();
    const procedure = row.procedure.trim();
    const funder = parseFunder(row.funder);
    const resourceId = parseResource(row.resourceId);
    const shift = parseShift(row.shift);
    const date = parseWeekdayDate(row.weekday, weekDates);
    const durationMinutes = Number(row.durationMinutes);
    const surgeonKnown = LITE_SURGEONS.some((surgeon) => surgeon.initials === row.surgeonInitials.trim());

    if (!demoCode) issues.push("Falta código demo de historia.");
    if (!initials) issues.push("Faltan iniciales.");
    if (!procedure) issues.push("Falta procedimiento.");
    if (funder === "desconocido") issues.push("Financiador no reconocido.");
    if (resourceId === "desconocido" || !LITE_RESOURCES.some((item) => item.id === resourceId)) {
      issues.push("Recurso no reconocido.");
    }
    if (shift === "desconocido") issues.push("Turno no reconocido.");
    if (!date) issues.push("Día no laborable o no reconocido.");
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) issues.push("Duración no válida.");
    if (!surgeonKnown) issues.push("Cirujano demo no reconocido.");

    if (demoCode) {
      const previous = seenInTable.get(demoCode);
      if (previous !== undefined) issues.push(`Duplicado en la tabla (fila ${previous}).`);
      seenInTable.set(demoCode, row.rowIndex);
      if (existingCodes.has(demoCode)) issues.push("Duplicado respecto a un caso ya existente.");
    }

    let recommendation: LiteShadowProposal["recommendation"] = "alta";
    if (issues.some((issue) => issue.startsWith("Duplicado"))) recommendation = "duplicado";
    else if (issues.length >= 3) recommendation = "rechazar";
    else if (issues.length > 0) recommendation = "revisar";

    return {
      id: `shadow-${row.rowIndex}-${demoCode || "sin-codigo"}`,
      rowIndex: row.rowIndex,
      demoCode,
      initials,
      procedure,
      funder,
      durationMinutes: Number.isFinite(durationMinutes) ? durationMinutes : 0,
      resourceId,
      date,
      shift,
      surgeonInitials: row.surgeonInitials.trim(),
      issues,
      recommendation,
      validated: false,
      rejected: false,
    };
  });
}

export function shadowModeNotice(): string {
  return "IA en modo sombra: extrae filas, detecta errores y duplicados, y propone el alta. Nunca ejecuta sin validación humana. La delegación puede ampliarse de forma progresiva.";
}

export function weekdayFromDate(iso: string, weekStartIso: string): string {
  const dates = [0, 1, 2, 3, 4].map((offset) => addDaysIso(weekStartIso, offset));
  return dates.includes(iso) ? iso : "";
}
