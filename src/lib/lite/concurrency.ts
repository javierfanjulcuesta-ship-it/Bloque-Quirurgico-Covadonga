import { appendLiteAudit } from "./audit";
import type { LiteActor, LiteResourceId, LiteShift, LiteState } from "./types";

export function slotHoldKey(date: string, resourceId: LiteResourceId, shift: LiteShift): string {
  return `${date}|${resourceId}|${shift}`;
}

export function acquireSlotHold(
  state: LiteState,
  actor: LiteActor,
  slot: { date: string; resourceId: LiteResourceId; shift: LiteShift },
  now = new Date(),
): { state: LiteState; error?: string } {
  const slotKey = slotHoldKey(slot.date, slot.resourceId, slot.shift);
  const existing = state.slotHolds.find((hold) => hold.slotKey === slotKey);
  if (existing && existing.holderId !== actor.id) {
    return {
      state: appendLiteAudit(
        state,
        actor,
        {
          action: "bloqueo_concurrencia",
          entityType: "concurrencia",
          entityId: slotKey,
          previousValue: `retenido por ${existing.holderName}`,
          newValue: "reserva rechazada",
          reason: "Dos administrativos compiten por el mismo hueco. El segundo queda bloqueado sin solapamiento.",
        },
        now,
      ),
      error: `El hueco está retenido por ${existing.holderName}. No se permite solapamiento.`,
    };
  }
  if (existing) return { state };
  return {
    state: {
      ...state,
      slotHolds: [...state.slotHolds, { slotKey, holderId: actor.id, holderName: actor.name, acquiredAt: now.toISOString() }],
    },
  };
}

export function releaseSlotHold(state: LiteState, actor: LiteActor, slotKey: string): LiteState {
  return {
    ...state,
    slotHolds: state.slotHolds.filter((hold) => !(hold.slotKey === slotKey && hold.holderId === actor.id)),
  };
}
