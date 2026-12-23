/**
 * QxFlow Reservas Lite — tipos del circuito de demostración aislada.
 * Todos los identificadores de paciente son ficticios y de demostración.
 */

export const LITE_DEMO_BANNER =
  "DEMOSTRACIÓN · datos 100 % ficticios · sin pacientes reales · sin base de datos de producción";

export type LiteResourceId = "Q1" | "Q2" | "Q3" | "Endoscopias";
export type LiteShift = "morning" | "afternoon";
export type LiteWeekday = "lunes" | "martes" | "miercoles" | "jueves" | "viernes";

/** Estado operativo del caso en el calendario. */
export type LiteCaseStatus = "provisional" | "confirmado" | "incidencia";

/** Estado visual del hueco, separado del financiador. */
export type LiteSlotVisualStatus = "libre" | "provisional" | "confirmado" | "incidencia" | "bloqueado" | "limitado";

export type LiteFunder = "privado" | "mutua" | "aseguradora";
export type LiteSpecialty = "general" | "oftalmologia" | "digestivo" | "traumatologia";
export type LiteEfficiencyLevel = "recomendado" | "disponible" | "evitar" | "bloqueado";
export type LiteAuthorization = "pendiente" | "aprobada" | "denegada";
export type LitePreopStatus = "sin_citar" | "citado" | "pendiente_pruebas" | "apto" | "no_apto" | "exento_documentado";
export type LiteCallStatus = "pendiente" | "confirmada" | "no_localizado";
export type LiteEkonBridgeStatus = "pendiente_documento" | "documento_enviado_ia_ekon" | "confirmado_ekon";
export type LiteEkonOperation = "CENSAR" | "MODIFICAR" | "CITAR";
export type LiteEkonAckStatus =
  | "creado"
  | "existente_verificado"
  | "duplicado_ambiguo"
  | "rechazado"
  | "pendiente"
  | "resultado_incierto";

export type LiteRole = "gestion-citas" | "gestor" | "gestor-anestesista" | "cirujano";

export type LiteCapacityMode = "closed" | "limited";
export type LiteCapacityReason =
  | "vacaciones"
  | "baja"
  | "falta_anestesista"
  | "falta_enfermeria"
  | "falta_tcae"
  | "otro";

export type LiteCircuitStep =
  | "solicitud_disponibilidad"
  | "reserva_provisional"
  | "carga_tabla"
  | "validacion_humana"
  | "financiacion"
  | "puente_ekon"
  | "citacion_preoperatorio"
  | "listo_cierre";

export type LiteDelegationLevel = 0 | 1 | 2;
export type LiteExpiryPhase = "vigente" | "aviso_caducidad" | "caducada";
export type LiteOperationalPhase = "abierto" | "corte_recepcion" | "cierre_operativo";

export interface LiteActor {
  id: string;
  name: string;
  role: LiteRole;
  /** Cirujano ficticio autenticado cuando el perfil es consulta de fase futura. */
  surgeonId?: string;
}

export interface LiteCase {
  id: string;
  demoCode: string;
  initials: string;
  procedure: string;
  specialty: LiteSpecialty;
  resourceId: LiteResourceId;
  date: string;
  shift: LiteShift;
  startMinute: number;
  durationMinutes: number;
  status: LiteCaseStatus;
  funder: LiteFunder;
  authorization: LiteAuthorization;
  authorizationRef: string;
  authorizationValidUntil: string;
  authorizedSessions: number;
  preop: LitePreopStatus;
  preopExemptionReason?: string;
  preopAppointmentAt?: string;
  patientsLinked: boolean;
  expiryReview?: "caducada_revision_gestor";
  callStatus: LiteCallStatus;
  arrivalTime?: string;
  phoneDemo: string;
  surgeonId: string;
  surgeonName: string;
  surgeonInitials: string;
  ekonStatus: LiteEkonBridgeStatus;
  ekonConfirmationRef?: string;
  censused: boolean;
  incidentReason?: string;
  cancelled: boolean;
  circuitStep: LiteCircuitStep;
  reservedAt: string;
  tableReceived: boolean;
  expiryWarned: boolean;
  requiresRevalidation: boolean;
  version: number;
}

export interface LiteCapacityRule {
  id: string;
  date: string;
  resourceId: LiteResourceId;
  shift: LiteShift;
  mode: LiteCapacityMode;
  availableMinutes?: number;
  reasonCategory: LiteCapacityReason;
  reason: string;
}

export interface LiteAuditEvent {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: LiteRole;
  action: LiteAuditAction;
  entityType: "caso" | "capacidad" | "solicitud" | "propuesta_ia" | "puente_ekon" | "cierre" | "concurrencia" | "caducidad" | "eficiencia" | "postcierre" | "prp";
  entityId: string;
  previousValue: string;
  newValue: string;
  reason: string;
}

export type LiteAuditAction =
  | "alta"
  | "modificacion"
  | "cierre_quirofano"
  | "limitacion_capacidad"
  | "reapertura"
  | "liberacion"
  | "cancelacion"
  | "validacion_humana"
  | "documento_ekon"
  | "confirmacion_ekon"
  | "llamada_cierre"
  | "aviso_caducidad"
  | "bloqueo_concurrencia"
  | "conciliacion_ekon"
  | "cambio_postcierre"
  | "override_eficiencia"
  | "revision_caducidad"
  | "solicitud_postcierre"
  | "aprobacion_postcierre"
  | "serie_prp";

export interface LiteAvailabilityRequest {
  id: string;
  surgeonInitials: string;
  procedure: string;
  preferredDate: string;
  preferredShift: LiteShift;
  durationMinutes: number;
  funder: LiteFunder;
  status: "abierta" | "reservada" | "descartada";
}

export interface LiteTableRow {
  rowIndex: number;
  demoCode: string;
  initials: string;
  procedure: string;
  funder: string;
  durationMinutes: string;
  resourceId: string;
  weekday: string;
  shift: string;
  surgeonInitials: string;
}

export interface LiteShadowProposal {
  id: string;
  rowIndex: number;
  demoCode: string;
  initials: string;
  procedure: string;
  funder: LiteFunder | "desconocido";
  durationMinutes: number;
  resourceId: LiteResourceId | "desconocido";
  date: string;
  shift: LiteShift | "desconocido";
  surgeonInitials: string;
  issues: string[];
  recommendation: "alta" | "revisar" | "duplicado" | "rechazar";
  validated: boolean;
  rejected: boolean;
}

export interface LiteSlotHold {
  slotKey: string;
  holderId: string;
  holderName: string;
  acquiredAt: string;
}

export interface LiteEkonOperationRecord {
  batchId: string;
  caseId: string;
  demoCode: string;
  operation: LiteEkonOperation;
  version: number;
  idempotencyKey: string;
  approverId: string;
  approverName: string;
  ackStatus: LiteEkonAckStatus;
  ackRef?: string;
  retryBlocked: boolean;
  reconciliationRequired: boolean;
  nhcAssigned: null;
}

export interface LiteEfficiencyOverride {
  date: string;
  resourceId: LiteResourceId;
  shift: LiteShift;
  level: Exclude<LiteEfficiencyLevel, "bloqueado">;
  reason: string;
}

export interface LiteEfficiencyCandidate {
  durationMinutes: number;
  funder: LiteFunder;
  specialty: LiteSpecialty;
  surgeonId?: string;
}

export interface LiteEfficiencyResult {
  level: LiteEfficiencyLevel;
  label: string;
  shortLabel: string;
  reason: string;
  overridden: boolean;
}

export interface LiteState {
  version: 2;
  demo: true;
  label: string;
  cases: LiteCase[];
  capacity: LiteCapacityRule[];
  audit: LiteAuditEvent[];
  requests: LiteAvailabilityRequest[];
  shadowProposals: LiteShadowProposal[];
  tableLoaded: boolean;
  delegationLevel: LiteDelegationLevel;
  provisionalTtlHours: number;
  expiryWarningHours: number;
  demoNowIso: string | null;
  slotHolds: LiteSlotHold[];
  ekonOperations: LiteEkonOperationRecord[];
  lastScenarioNotice: string;
  efficiencyOverrides: LiteEfficiencyOverride[];
  closedWeeks: string[];
  postCloseRequests: LitePostCloseRequest[];
  scheduleVersions: LiteScheduleVersion[];
  affectedNotices: LiteAffectedNotice[];
  uccConfig: LiteUccConfig;
  prpSeries: LitePrpSeries[];
  prpSessions: LitePrpSession[];
}

export interface LitePostCloseRequest {
  id: string;
  weekStart: string;
  caseId: string;
  reason: string;
  impact: string;
  status: "pendiente_gestor" | "aprobada" | "rechazada";
  previousVersion: number;
  proposedPatch: Partial<Pick<LiteCase, "date" | "procedure" | "funder" | "shift" | "resourceId">>;
}

export interface LiteScheduleVersion {
  weekStart: string;
  version: number;
  closedAt: string;
  caseSnapshots: Array<Pick<LiteCase, "id" | "demoCode" | "date" | "procedure" | "funder" | "shift" | "resourceId" | "version">>;
}

export interface LiteAffectedNotice {
  id: string;
  weekStart: string;
  audience: string;
  message: string;
}

export interface LiteUccConfig {
  simultaneousSlots: number;
  sessionMinutes: number;
  morningStart: string;
  morningEnd: string;
  afternoonStart: string;
  afternoonEnd: string;
}

export type LitePrpFunding = "bono_completo" | "autorizacion_por_sesion";
export type LitePrpSessionStatus = "propuesta" | "comunicada" | "realizada" | "anulada";
export type LitePrpSeriesStatus = "propuesta" | "activa" | "pendiente_prescriptor" | "completa" | "suspendida";

export type LitePrpLocation = "UCC" | "Endoscopias";

export interface LitePrpSeries {
  serieId: string;
  demoCode: string;
  initials: string;
  prescriberId: string;
  prescriberName: string;
  indication: string;
  numSesiones: number;
  intervaloDias: number;
  ventanaDias: number;
  durationMinutes: number;
  funder: LiteFunder;
  funding: LitePrpFunding;
  voucherUnitsRemaining: number;
  requiresSedation: boolean;
  cadenceNote: string;
  preop: LitePreopStatus;
  preopExemptionReason?: string;
  status: LitePrpSeriesStatus;
  incident?: "pendiente_decision_prescriptor";
}

export interface LitePrpSession {
  id: string;
  serieId: string;
  sessionNum: number;
  sessionTotal: number;
  date: string;
  shift: LiteShift;
  startMinute: number;
  durationMinutes: number;
  slotIndex: number;
  location: LitePrpLocation;
  overflowNotice?: string;
  status: LitePrpSessionStatus;
  communicated: boolean;
}

export interface LiteMinuteSummary {
  totalMinutes: number;
  freeMinutes: number;
  provisionalMinutes: number;
  confirmedMinutes: number;
  incidentMinutes: number;
  blockedMinutes: number;
}

export interface LiteSlotSelection {
  date: string;
  resourceId: LiteResourceId;
  shift: LiteShift;
}

export interface LiteEkonHandoffOperation {
  caseId: string;
  demoCode: string;
  initials: string;
  operation: LiteEkonOperation;
  version: number;
  idempotencyKey: string;
  approver: {
    userId: string;
    name: string;
    role: LiteRole;
  };
  nhc: null;
  inventNhc: false;
  procedure?: string;
  resourceId?: LiteResourceId;
  date?: string;
  shift?: LiteShift;
  startTime?: string;
  durationMinutes?: number;
  funder?: LiteFunder;
  authorization?: LiteAuthorization;
  preop?: LitePreopStatus;
  humanValidationRequired: true;
}

export interface LiteEkonHandoffDocument {
  schema: "qxflow.ekon.handoff.v2";
  demo: true;
  aviso: string;
  batchId: string;
  generatedAt: string;
  generatedBy: {
    userId: string;
    name: string;
    role: LiteRole;
    channel: "humano" | "agente_ia";
  };
  approvedBy: {
    userId: string;
    name: string;
    role: LiteRole;
  };
  shadowMode: true;
  humanValidationRequired: true;
  hospitalSystem: "EKON";
  operations: LiteEkonHandoffOperation[];
}
