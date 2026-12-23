import type {
  LiteActor,
  LiteCapacityReason,
  LiteFunder,
  LiteResourceId,
  LiteRole,
  LiteShift,
} from "./types";

export const LITE_STORAGE_KEY = "qxflow:lite:v2:state";

export const LITE_DEFAULT_PROVISIONAL_TTL_HOURS = 48;
export const LITE_DEFAULT_EXPIRY_WARNING_HOURS = 12;
export const LITE_RECEPTION_CUTOFF_WEEKDAY = 3; // miércoles
export const LITE_RECEPTION_CUTOFF_HOUR = 13;
export const LITE_OPERATIONAL_CLOSE_WEEKDAY = 4; // jueves

export const LITE_RESOURCES: Array<{ id: LiteResourceId; label: string }> = [
  { id: "Q1", label: "Q1" },
  { id: "Q2", label: "Q2" },
  { id: "Q3", label: "Q3" },
  { id: "Endoscopias", label: "Endoscopias" },
];

export const LITE_WEEKDAYS: Array<{ id: 0 | 1 | 2 | 3 | 4; label: string; short: string }> = [
  { id: 0, label: "Lunes", short: "L" },
  { id: 1, label: "Martes", short: "M" },
  { id: 2, label: "Miércoles", short: "X" },
  { id: 3, label: "Jueves", short: "J" },
  { id: 4, label: "Viernes", short: "V" },
];

export const LITE_SHIFTS: Array<{ id: LiteShift; label: string; start: string; end: string; totalMinutes: number }> = [
  { id: "morning", label: "Mañana", start: "08:00", end: "14:30", totalMinutes: 390 },
  { id: "afternoon", label: "Tarde", start: "15:00", end: "20:00", totalMinutes: 300 },
];

export const LITE_FUNDERS: Array<{ id: LiteFunder; label: string }> = [
  { id: "privado", label: "Privado" },
  { id: "mutua", label: "Mutua" },
  { id: "aseguradora", label: "Aseguradora" },
];

export const LITE_CAPACITY_REASONS: Array<{ id: LiteCapacityReason; label: string }> = [
  { id: "vacaciones", label: "Vacaciones" },
  { id: "baja", label: "Baja" },
  { id: "falta_anestesista", label: "Falta de anestesista" },
  { id: "falta_enfermeria", label: "Falta de enfermería" },
  { id: "falta_tcae", label: "Falta de TCAE" },
  { id: "otro", label: "Otro motivo" },
];

export const LITE_ACTORS: LiteActor[] = [
  { id: "lite-admin-demo", name: "Administrativo Demo Lite", role: "gestion-citas" },
  { id: "lite-admin-demo-b", name: "Administrativo Demo Lite B", role: "gestion-citas" },
  { id: "lite-gestor-demo", name: "Gestor Demo Lite", role: "gestor" },
  { id: "lite-gestor-anest-demo", name: "Gestor Anestesista Demo Lite", role: "gestor-anestesista" },
];

export const LITE_SURGEONS = [
  { id: "lite-cir-norte", name: "Cirujano Demo Norte", initials: "C.N." },
  { id: "lite-cir-sur", name: "Cirujano Demo Sur", initials: "C.S." },
  { id: "lite-endoscopista", name: "Endoscopista Demo", initials: "E.D." },
] as const;

export const LITE_SURGEON_ACTORS: LiteActor[] = LITE_SURGEONS.map((surgeon) => ({
  id: `lite-actor-${surgeon.id}`,
  name: surgeon.name,
  role: "cirujano",
  surgeonId: surgeon.id,
}));

export function liteRoleLabel(role: LiteRole): string {
  if (role === "gestion-citas") return "Administrativo / Gestión de citas";
  if (role === "gestor-anestesista") return "Gestor Anestesista";
  if (role === "cirujano") return "Cirujano (fase futura · consulta)";
  return "Gestor";
}

export function canViewAllSurgeons(role: LiteRole): boolean {
  return role === "gestion-citas" || role === "gestor" || role === "gestor-anestesista";
}

export function canManageCapacity(role: LiteRole): boolean {
  return role === "gestor" || role === "gestor-anestesista";
}

export function isCoordinatorRole(role: LiteRole): boolean {
  return role === "gestor" || role === "gestor-anestesista";
}

export function canOperateReservations(role: LiteRole): boolean {
  return role === "gestion-citas" || role === "gestor" || role === "gestor-anestesista";
}

export function shiftTotalMinutes(shift: LiteShift): number {
  return LITE_SHIFTS.find((item) => item.id === shift)?.totalMinutes ?? 0;
}

export function shiftStartClock(shift: LiteShift): string {
  return LITE_SHIFTS.find((item) => item.id === shift)?.start ?? "08:00";
}

export function resourceLabel(resourceId: LiteResourceId): string {
  return LITE_RESOURCES.find((item) => item.id === resourceId)?.label ?? resourceId;
}

export function funderLabel(funder: LiteFunder): string {
  return LITE_FUNDERS.find((item) => item.id === funder)?.label ?? funder;
}

export function capacityReasonLabel(reason: LiteCapacityReason): string {
  return LITE_CAPACITY_REASONS.find((item) => item.id === reason)?.label ?? reason;
}
