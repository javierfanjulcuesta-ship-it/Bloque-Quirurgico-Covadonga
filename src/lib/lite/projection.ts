import { canViewAllSurgeons } from "./constants";
import { activeCases, effectiveCaseStatus } from "./calendar";
import type {
  LiteActor,
  LiteCase,
  LiteFunder,
  LiteResourceId,
  LiteRole,
  LiteShift,
  LiteState,
} from "./types";

export interface LiteProjectedCase {
  id: string;
  own: boolean;
  anonymous: boolean;
  occupancyLabel: string;
  resourceId: LiteResourceId;
  date: string;
  shift: LiteShift;
  startMinute: number;
  durationMinutes: number;
  demoCode?: string;
  initials?: string;
  procedure?: string;
  funder?: LiteFunder;
  statusLabel?: string;
  surgeonId?: string;
  surgeonName?: string;
  surgeonInitials?: string;
  authorization?: LiteCase["authorization"];
  preop?: LiteCase["preop"];
  ekonStatus?: LiteCase["ekonStatus"];
  incidentReason?: string;
  tableReceived?: boolean;
}

export interface LiteCalendarProjection {
  role: LiteRole;
  viewerSurgeonId?: string;
  seesAllSurgeons: boolean;
  cases: LiteProjectedCase[];
}

function ownCase(item: LiteCase): LiteProjectedCase {
  return {
    id: item.id,
    own: true,
    anonymous: false,
    occupancyLabel: item.initials,
    resourceId: item.resourceId,
    date: item.date,
    shift: item.shift,
    startMinute: item.startMinute,
    durationMinutes: item.durationMinutes,
    demoCode: item.demoCode,
    initials: item.initials,
    procedure: item.procedure,
    funder: item.funder,
    statusLabel: effectiveCaseStatus(item),
    surgeonId: item.surgeonId,
    surgeonName: item.surgeonName,
    surgeonInitials: item.surgeonInitials,
    authorization: item.authorization,
    preop: item.preop,
    ekonStatus: item.ekonStatus,
    incidentReason: item.incidentReason,
    tableReceived: item.tableReceived,
  };
}

function anonymousOccupied(item: LiteCase): LiteProjectedCase {
  return {
    id: item.id,
    own: false,
    anonymous: true,
    occupancyLabel: "Ocupado",
    resourceId: item.resourceId,
    date: item.date,
    shift: item.shift,
    startMinute: item.startMinute,
    durationMinutes: item.durationMinutes,
  };
}

/**
 * Proyección pura por rol. En perfil cirujano el objeto resultante no contiene
 * nombres de otros cirujanos ni datos de pacientes ajenos.
 */
export function projectCalendarForRole(state: LiteState, actor: LiteActor): LiteCalendarProjection {
  const seesAllSurgeons = canViewAllSurgeons(actor.role);
  const cases = activeCases(state.cases).map((item) => {
    if (seesAllSurgeons) return ownCase(item);
    if (actor.role === "cirujano" && actor.surgeonId && item.surgeonId === actor.surgeonId) {
      return ownCase(item);
    }
    return anonymousOccupied(item);
  });

  return {
    role: actor.role,
    viewerSurgeonId: actor.surgeonId,
    seesAllSurgeons,
    cases,
  };
}

export function projectedCasesInSlot(
  projection: LiteCalendarProjection,
  date: string,
  resourceId: LiteResourceId,
  shift: LiteShift,
): LiteProjectedCase[] {
  return projection.cases
    .filter((item) => item.date === date && item.resourceId === resourceId && item.shift === shift)
    .sort((a, b) => a.startMinute - b.startMinute);
}

export function projectionContainsForeignIdentity(projection: LiteCalendarProjection, actor: LiteActor): boolean {
  if (actor.role !== "cirujano") return false;
  return projection.cases.some((item) => {
    if (item.own) return false;
    return Boolean(
      item.surgeonName ||
        item.surgeonInitials ||
        item.surgeonId ||
        item.initials ||
        item.demoCode ||
        item.procedure ||
        item.funder ||
        item.statusLabel,
    );
  });
}
