import { formatLiteDate, liteNextWeekStart, liteWeekDates } from "./dates";
import { clockFromShiftOffset } from "./dates";
import { activeCases, canMarkConfirmed, effectiveCaseStatus } from "./calendar";
import { funderLabel, resourceLabel } from "./constants";
import type { LiteCase, LiteState } from "./types";

export interface LiteThursdayChecklistItem {
  caseId: string;
  demoCode: string;
  initials: string;
  date: string;
  shiftLabel: string;
  resource: string;
  procedure: string;
  surgeonInitials: string;
  preopOk: boolean;
  financingOk: boolean;
  callPending: boolean;
  arrivalTime: string;
  ready: boolean;
  blockers: string[];
}

export interface LiteSurgeonEmailPreview {
  surgeonId: string;
  surgeonName: string;
  surgeonInitials: string;
  subject: string;
  body: string;
  patientCount: number;
}

export function nextWeekCases(state: LiteState, now = new Date()): LiteCase[] {
  const dates = new Set(liteWeekDates(liteNextWeekStart(now)));
  return activeCases(state.cases)
    .filter((item) => dates.has(item.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute);
}

export function buildThursdayChecklist(state: LiteState, now = new Date()): LiteThursdayChecklistItem[] {
  return nextWeekCases(state, now).map((item) => {
    const preopOk = item.preop === "apto" || item.preop === "exento_documentado";
    const financingOk = item.authorization === "aprobada" && !item.requiresRevalidation;
    const callPending = item.callStatus !== "confirmada";
    const blockers: string[] = [];
    if (!financingOk) blockers.push("Financiación/autorización pendiente, caducada o por revalidar");
    if (item.requiresRevalidation) blockers.push("Requiere revalidación antes del cierre del jueves");
    if (item.preop === "sin_citar") blockers.push("Preoperatorio sin citar");
    if (item.preop === "citado" || item.preop === "pendiente_pruebas") blockers.push("Preoperatorio aún no apto");
    if (item.preop === "no_apto") blockers.push("Preoperatorio no apto");
    if (callPending) blockers.push("Llamada de confirmación pendiente");
    if (effectiveCaseStatus(item) === "incidencia") blockers.push(item.incidentReason || "Incidencia bloqueante");
    const confirmable = canMarkConfirmed(item);
    return {
      caseId: item.id,
      demoCode: item.demoCode,
      initials: item.initials,
      date: item.date,
      shiftLabel: item.shift === "morning" ? "Mañana" : "Tarde",
      resource: resourceLabel(item.resourceId),
      procedure: item.procedure,
      surgeonInitials: item.surgeonInitials,
      preopOk,
      financingOk,
      callPending,
      arrivalTime: item.arrivalTime || clockFromShiftOffset(item.shift, item.startMinute),
      ready: confirmable.ok && !callPending && financingOk && preopOk,
      blockers,
    };
  });
}

export function buildSurgeonEmailPreviews(state: LiteState, now = new Date()): LiteSurgeonEmailPreview[] {
  const week = liteWeekDates(liteNextWeekStart(now));
  const from = formatLiteDate(week[0]!);
  const to = formatLiteDate(week[4]!);
  const grouped = new Map<string, LiteCase[]>();
  for (const item of nextWeekCases(state, now)) {
    const list = grouped.get(item.surgeonId) ?? [];
    list.push(item);
    grouped.set(item.surgeonId, list);
  }

  return [...grouped.entries()].map(([surgeonId, cases]) => {
    const first = cases[0]!;
    const lines = cases.map((item) => {
      const when = `${formatLiteDate(item.date)} · ${item.shift === "morning" ? "mañana" : "tarde"} · ${clockFromShiftOffset(item.shift, item.startMinute)}`;
      return `- ${item.initials} · ${item.demoCode} · ${item.procedure} · ${resourceLabel(item.resourceId)} · ${when} · ${funderLabel(item.funder)} · estado ${effectiveCaseStatus(item)}`;
    });
    return {
      surgeonId,
      surgeonName: first.surgeonName,
      surgeonInitials: first.surgeonInitials,
      patientCount: cases.length,
      subject: `[QxFlow Lite][DEMO] Cierre semanal ${from}–${to} · ${first.surgeonInitials}`,
      body: [
        "DEMOSTRACIÓN · datos 100 % ficticios. No corresponde a pacientes reales.",
        "",
        `Cirujano/a: ${first.surgeonName} (${first.surgeonInitials})`,
        `Semana siguiente: ${from} a ${to}`,
        "Solo se incluyen sus pacientes de esa semana, identificados por iniciales.",
        "",
        ...lines,
        "",
        "Revise fecha, quirófano y hora de llegada. Responda solo si detecta un error.",
        "Este correo es una vista previa local: no se envía a ningún destinatario real.",
      ].join("\n"),
    };
  });
}
