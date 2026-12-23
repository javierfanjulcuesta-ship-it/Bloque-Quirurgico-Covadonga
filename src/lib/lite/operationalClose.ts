import { isCoordinatorRole } from "./constants";
import { liteNow, operationalPhase } from "./clock";
import type { LiteActor, LiteState } from "./types";

export function assertOperationalChange(
  state: LiteState,
  actor: LiteActor,
  reason: string | undefined,
  now = liteNow(state),
): { ok: true } | { ok: false; error: string } {
  const phase = operationalPhase(now);
  if (phase === "abierto") return { ok: true };
  if (!isCoordinatorRole(actor.role)) {
    return {
      ok: false,
      error:
        phase === "corte_recepcion"
          ? "Tras el corte de recepción del miércoles 13:00 solo el rol coordinador puede cambiar la programación."
          : "Tras el cierre operativo del jueves solo el rol coordinador puede cambiar la programación.",
    };
  }
  if (!reason?.trim()) {
    return { ok: false, error: "Cualquier cambio posterior al corte exige un motivo obligatorio." };
  }
  return { ok: true };
}

export function postCloseAuditReason(reason: string, phaseLabel: string): string {
  return `${phaseLabel}. Motivo: ${reason.trim()}. Revalidar preoperatorio/financiación si procede.`;
}
