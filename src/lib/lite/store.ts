import { safeParseJSON } from "@/lib/storageSafe";
import { LITE_STORAGE_KEY } from "./constants";
import { createLiteSeed } from "./seed";
import type { LiteState } from "./types";

function isLiteState(value: unknown): value is LiteState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<LiteState>;
  return (
    candidate.version === 2 &&
    candidate.demo === true &&
    Array.isArray(candidate.cases) &&
    Array.isArray(candidate.capacity) &&
    Array.isArray(candidate.ekonOperations) &&
    Array.isArray(candidate.slotHolds)
  );
}

function migrateLiteState(state: LiteState): LiteState {
  return {
    ...state,
    cases: state.cases.map((item) => ({
      ...item,
      specialty: item.specialty ?? (item.resourceId === "Q2" ? "oftalmologia" : "general"),
      preop: item.preop === ("pendiente" as typeof item.preop) ? "sin_citar" : item.preop,
      authorizationRef: item.authorizationRef ?? "",
      authorizationValidUntil: item.authorizationValidUntil ?? item.date,
      authorizedSessions: item.authorizedSessions ?? 1,
      patientsLinked: item.patientsLinked ?? Boolean(item.demoCode && item.initials),
    })),
    efficiencyOverrides: Array.isArray(state.efficiencyOverrides) ? state.efficiencyOverrides : [],
    closedWeeks: Array.isArray(state.closedWeeks) ? state.closedWeeks : [],
    postCloseRequests: Array.isArray(state.postCloseRequests) ? state.postCloseRequests : [],
    scheduleVersions: Array.isArray(state.scheduleVersions) ? state.scheduleVersions : [],
    affectedNotices: Array.isArray(state.affectedNotices) ? state.affectedNotices : [],
    uccConfig: state.uccConfig ?? {
      simultaneousSlots: 2,
      sessionMinutes: 30,
      morningStart: "08:00",
      morningEnd: "14:30",
      afternoonStart: "15:00",
      afternoonEnd: "20:00",
    },
    prpSeries: Array.isArray(state.prpSeries)
      ? state.prpSeries.map((item) => ({
          ...item,
          funder: item.funder ?? "mutua",
          requiresSedation: item.requiresSedation ?? false,
          cadenceNote: item.cadenceNote ?? "según pauta del cirujano",
        }))
      : [],
    prpSessions: Array.isArray(state.prpSessions)
      ? state.prpSessions.map((item) => ({ ...item, location: item.location ?? "UCC" }))
      : [],
  };
}

export function loadLiteState(now = new Date()): LiteState {
  if (typeof window === "undefined") return createLiteSeed(now);
  const parsed = safeParseJSON<unknown>(window.localStorage.getItem(LITE_STORAGE_KEY), null);
  if (isLiteState(parsed)) return migrateLiteState(parsed);
  const seed = createLiteSeed(now);
  window.localStorage.setItem(LITE_STORAGE_KEY, JSON.stringify(seed));
  return seed;
}

export function saveLiteState(state: LiteState): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LITE_STORAGE_KEY, JSON.stringify(state));
}

export function resetLiteState(now = new Date()): LiteState {
  const seed = createLiteSeed(now);
  if (typeof window !== "undefined") {
    window.localStorage.setItem(LITE_STORAGE_KEY, JSON.stringify(seed));
  }
  return seed;
}

export function clearLiteState(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(LITE_STORAGE_KEY);
}

export { LITE_STORAGE_KEY };
