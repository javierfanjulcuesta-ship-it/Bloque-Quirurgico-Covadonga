import { appendLiteAudit } from "./audit";
import { canManageCapacity } from "./constants";
import { liteWeekStart } from "./dates";
import { toISODate } from "@/lib/utils";
import type { LiteActor, LiteCase, LitePostCloseRequest, LiteState } from "./types";

export function weekStartOf(date: string): string {
  return toISODate(liteWeekStart(new Date(`${date}T12:00:00`)));
}

export function isWeekClosed(state: LiteState, date: string): boolean {
  return state.closedWeeks.includes(weekStartOf(date));
}

export function closeLiteWeek(state: LiteState, actor: LiteActor, weekStart: string, now = new Date()): { state: LiteState; error?: string } {
  if (!canManageCapacity(actor.role) && actor.role !== "gestion-citas") {
    return { state, error: "Solo Administración o Gestor pueden cerrar el parte semanal." };
  }
  if (state.closedWeeks.includes(weekStart)) return { state, error: "Esa semana ya está cerrada." };
  const snapshots = state.cases
    .filter((item) => !item.cancelled && weekStartOf(item.date) === weekStart)
    .map((item) => ({
      id: item.id,
      demoCode: item.demoCode,
      date: item.date,
      procedure: item.procedure,
      funder: item.funder,
      shift: item.shift,
      resourceId: item.resourceId,
      version: item.version,
    }));
  const version = (state.scheduleVersions.filter((item) => item.weekStart === weekStart).at(-1)?.version ?? 0) + 1;
  return {
    state: appendLiteAudit(
      {
        ...state,
        closedWeeks: [...state.closedWeeks, weekStart],
        scheduleVersions: [...state.scheduleVersions, { weekStart, version, closedAt: now.toISOString(), caseSnapshots: snapshots }],
      },
      actor,
      {
        action: "modificacion",
        entityType: "cierre",
        entityId: weekStart,
        previousValue: "abierta",
        newValue: `cerrada v${version}`,
        reason: "Cierre del jueves: el parte queda versionado.",
      },
      now,
    ),
  };
}

export function requestPostCloseChange(
  state: LiteState,
  actor: LiteActor,
  input: {
    caseId: string;
    reason: string;
    impact: string;
    patch: LitePostCloseRequest["proposedPatch"];
  },
  now = new Date(),
): { state: LiteState; error?: string } {
  const current = state.cases.find((item) => item.id === input.caseId);
  if (!current) return { state, error: "Caso no encontrado." };
  if (!isWeekClosed(state, current.date)) return { state, error: "La semana no está cerrada: no hace falta solicitud post-cierre." };
  if (!input.reason.trim() || !input.impact.trim()) return { state, error: "Indique motivo e impacto del cambio post-cierre." };
  const request: LitePostCloseRequest = {
    id: `post-${now.getTime()}`,
    weekStart: weekStartOf(current.date),
    caseId: current.id,
    reason: input.reason.trim(),
    impact: input.impact.trim(),
    status: "pendiente_gestor",
    previousVersion: current.version,
    proposedPatch: input.patch,
  };
  return {
    state: appendLiteAudit(
      { ...state, postCloseRequests: [...state.postCloseRequests, request] },
      actor,
      {
        action: "solicitud_postcierre",
        entityType: "postcierre",
        entityId: request.id,
        previousValue: `v${current.version}`,
        newValue: "pendiente_gestor",
        reason: `${request.reason} · impacto: ${request.impact}`,
      },
      now,
    ),
  };
}

export function approvePostCloseChange(
  state: LiteState,
  actor: LiteActor,
  requestId: string,
  now = new Date(),
): { state: LiteState; error?: string } {
  if (!canManageCapacity(actor.role)) return { state, error: "Solo el Gestor puede aprobar un cambio post-cierre." };
  const request = state.postCloseRequests.find((item) => item.id === requestId);
  if (!request || request.status !== "pendiente_gestor") return { state, error: "Solicitud post-cierre no pendiente." };
  const current = state.cases.find((item) => item.id === request.caseId);
  if (!current) return { state, error: "Caso no encontrado." };

  const updated: LiteCase = {
    ...current,
    ...request.proposedPatch,
    version: current.version + 1,
    requiresRevalidation: true,
  };
  const nextVersion = (state.scheduleVersions.filter((item) => item.weekStart === request.weekStart).at(-1)?.version ?? 1) + 1;
  const notices = [
    {
      id: `aviso-${now.getTime()}`,
      weekStart: request.weekStart,
      audience: current.surgeonInitials,
      message: `Cambio post-cierre v${nextVersion}: ${current.demoCode} · ${request.impact}`,
    },
    {
      id: `aviso-admin-${now.getTime()}`,
      weekStart: request.weekStart,
      audience: "Administración",
      message: `Reconfirmar ${current.initials} tras cambio post-cierre. Motivo: ${request.reason}`,
    },
  ];

  return {
    state: appendLiteAudit(
      {
        ...state,
        cases: state.cases.map((item) => (item.id === current.id ? updated : item)),
        postCloseRequests: state.postCloseRequests.map((item) => (item.id === requestId ? { ...item, status: "aprobada" } : item)),
        scheduleVersions: [
          ...state.scheduleVersions,
          {
            weekStart: request.weekStart,
            version: nextVersion,
            closedAt: now.toISOString(),
            caseSnapshots: state.cases
              .filter((item) => !item.cancelled && weekStartOf(item.date) === request.weekStart)
              .map((item) => {
                const source = item.id === current.id ? updated : item;
                return {
                  id: source.id,
                  demoCode: source.demoCode,
                  date: source.date,
                  procedure: source.procedure,
                  funder: source.funder,
                  shift: source.shift,
                  resourceId: source.resourceId,
                  version: source.version,
                };
              }),
          },
        ],
        affectedNotices: [...state.affectedNotices, ...notices],
      },
      actor,
      {
        action: "aprobacion_postcierre",
        entityType: "postcierre",
        entityId: requestId,
        previousValue: `v${request.previousVersion}`,
        newValue: `v${nextVersion}`,
        reason: request.reason,
      },
      now,
    ),
  };
}

export function markCaseChangedForRevalidation(item: LiteCase, patch: Partial<LiteCase>): LiteCase {
  const changed =
    (patch.date !== undefined && patch.date !== item.date) ||
    (patch.procedure !== undefined && patch.procedure !== item.procedure) ||
    (patch.funder !== undefined && patch.funder !== item.funder);
  return { ...item, ...patch, requiresRevalidation: changed ? true : item.requiresRevalidation };
}
