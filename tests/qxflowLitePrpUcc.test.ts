import assert from "node:assert/strict";
import test from "node:test";

import { LITE_ACTORS, LITE_SURGEON_ACTORS } from "../src/lib/lite/constants";
import {
  buildPrpEkonEvents,
  cancelSecondSession,
  createPrpSeries,
  evaluateUccShift,
  markSessionCommunicated,
  moveFirstSession,
  projectPrpForRole,
  proposeAutomaticSeries,
  PRP_LOCAL_PREOP_REASON,
  PRP_OVERFLOW_NOTICE,
} from "../src/lib/lite/prp";
import { createLiteSeed } from "../src/lib/lite/seed";
import type { LiteCase, LiteState } from "../src/lib/lite/types";

const admin = LITE_ACTORS[0]!;
const norte = LITE_SURGEON_ACTORS[0]!;
const sur = LITE_SURGEON_ACTORS[1]!;

function emptyLite(now = new Date("2026-12-23T10:00:00")): LiteState {
  const state = createLiteSeed(now);
  return { ...state, cases: [], capacity: [], prpSeries: [], prpSessions: [] };
}

function transitCase(partial: Partial<LiteCase> & Pick<LiteCase, "id" | "demoCode" | "resourceId" | "date" | "shift">): LiteCase {
  return {
    initials: "A.B.",
    procedure: "Caso tránsito demo",
    specialty: "general",
    startMinute: 0,
    durationMinutes: 40,
    status: "provisional",
    funder: "mutua",
    authorization: "pendiente",
    authorizationRef: "",
    authorizationValidUntil: partial.date,
    authorizedSessions: 1,
    preop: "sin_citar",
    patientsLinked: true,
    callStatus: "pendiente",
    phoneDemo: "600 000 000",
    surgeonId: "lite-cir-norte",
    surgeonName: "Cirujano Demo Norte",
    surgeonInitials: "C.N.",
    ekonStatus: "pendiente_documento",
    censused: false,
    cancelled: false,
    circuitStep: "reserva_provisional",
    reservedAt: "2026-12-23T08:00:00.000Z",
    tableReceived: false,
    expiryWarned: false,
    requiresRevalidation: false,
    version: 1,
    ...partial,
  };
}

function createSeries(state: LiteState, extra: Record<string, unknown> = {}) {
  return createPrpSeries(state, admin, {
    demoCode: "HC-LITE-DEMO-PRP1",
    initials: "P.R.",
    prescriberId: "lite-cir-norte",
    prescriberName: "Cirujano Demo Norte",
    indication: "PRP demo",
    funder: "mutua",
    ...extra,
  }, new Date("2026-12-23T10:00:00"));
}

test("automatic PRP series uses surgeon cadence and links N sessions", () => {
  let state = emptyLite();
  const created = createSeries(state, { numSesiones: 4, intervaloDias: 10 });
  assert.equal(created.error, undefined);
  state = created.state;
  const series = state.prpSeries[0]!;
  assert.equal(series.numSesiones, 4);
  assert.equal(series.intervaloDias, 10);
  assert.equal(series.cadenceNote, "según pauta del cirujano");
  assert.equal(series.funding, "bono_completo");
  assert.equal(series.preop, "exento_documentado");
  assert.equal(series.preopExemptionReason, PRP_LOCAL_PREOP_REASON);
  const proposed = proposeAutomaticSeries(state, admin, series.serieId, "2026-12-28");
  assert.equal(proposed.error, undefined);
  const sessions = proposed.state.prpSessions.filter((item) => item.serieId === series.serieId);
  assert.equal(sessions.length, 4);
  assert.deepEqual(sessions.map((item) => `${item.sessionNum}/${item.sessionTotal}`), ["1/4", "2/4", "3/4", "4/4"]);
});

test("sedation requires preop and session authorization stays secondary", () => {
  const state = emptyLite();
  const created = createSeries(state, { requiresSedation: true, funding: "autorizacion_por_sesion", funder: "aseguradora" });
  const series = created.state.prpSeries[0]!;
  assert.equal(series.preop, "sin_citar");
  assert.equal(series.funding, "autorizacion_por_sesion");
});

test("moving session 1 does not auto-move already communicated future sessions", () => {
  let state = emptyLite();
  const created = createSeries(state);
  state = created.state;
  state = proposeAutomaticSeries(state, admin, created.serieId!, "2026-12-28").state;
  const second = state.prpSessions.find((item) => item.sessionNum === 2)!;
  const originalSecondDate = second.date;
  state = markSessionCommunicated(state, second.id);
  const moved = moveFirstSession(state, admin, created.serieId!, "2026-12-30");
  assert.equal(moved.error, undefined);
  const afterSecond = moved.state.prpSessions.find((item) => item.sessionNum === 2)!;
  assert.equal(afterSecond.date, originalSecondDate);
  assert.equal(afterSecond.communicated, true);
  assert.ok(moved.proposal.some((item) => item.sessionNum === 2 && item.date !== originalSecondDate));
});

test("cancelling session 2 opens prescriber incident and does not refund the voucher", () => {
  let state = emptyLite();
  const created = createSeries(state);
  state = proposeAutomaticSeries(created.state, admin, created.serieId!, "2026-12-28").state;
  const before = state.prpSeries[0]!.voucherUnitsRemaining;
  const cancelled = cancelSecondSession(state, admin, created.serieId!);
  const series = cancelled.state.prpSeries[0]!;
  assert.equal(series.status, "pendiente_prescriptor");
  assert.equal(series.incident, "pendiente_decision_prescriptor");
  assert.equal(series.voucherUnitsRemaining, before);
  assert.notEqual(series.status, "completa");
  assert.equal(cancelled.state.prpSessions.find((item) => item.sessionNum === 3)?.status, "propuesta");
});

test("EKON bridge emits one census plus N independent appointment events", () => {
  let state = emptyLite();
  const created = createSeries(state);
  state = proposeAutomaticSeries(created.state, admin, created.serieId!, "2026-12-28").state;
  const events = buildPrpEkonEvents(state, created.serieId!);
  assert.equal(events.filter((item) => item.operation === "CENSAR").length, 1);
  assert.equal(events.filter((item) => item.operation === "CITAR").length, 3);
  assert.ok(events.every((item) => item.createsNewHistory === false));
  assert.equal(new Set(events.map((item) => item.idempotencyKey)).size, events.length);
});

test("surgeon projection hides foreign PRP series and labels occupied chairs as Ocupado", () => {
  let state = emptyLite();
  const own = createSeries(state);
  state = proposeAutomaticSeries(own.state, admin, own.serieId!, "2026-12-28").state;
  const foreign = createPrpSeries(state, admin, {
    demoCode: "HC-LITE-DEMO-PRP2",
    initials: "Q.S.",
    prescriberId: "lite-cir-sur",
    prescriberName: "Cirujano Demo Sur",
    indication: "PRP ajeno demo",
  }, new Date("2026-12-23T11:00:00"));
  state = proposeAutomaticSeries(foreign.state, admin, foreign.serieId!, "2026-12-29").state;
  const projected = projectPrpForRole(state, norte);
  assert.equal(projected.series.length, 1);
  assert.equal(projected.series[0]?.prescriberId, "lite-cir-norte");
  const anonymous = projected.sessions.filter((item) => item.anonymous);
  assert.ok(anonymous.length >= 1);
  assert.ok(anonymous.every((item) => item.label === "Ocupado"));
  const blob = JSON.stringify(projected);
  assert.equal(blob.includes("Cirujano Demo Sur"), false);
  assert.equal(blob.includes("HC-LITE-DEMO-PRP2"), false);
  assert.equal(blob.includes("Q.S."), false);
  void sur;
});

test("overflows PRP to Endoscopias when more than 3 Q1-Q3 patients are in transit and Endoscopias is free", () => {
  const date = "2026-12-28";
  let state = emptyLite();
  state = {
    ...state,
    cases: [
      transitCase({ id: "t1", demoCode: "HC-LITE-DEMO-T01", resourceId: "Q1", date, shift: "morning" }),
      transitCase({ id: "t2", demoCode: "HC-LITE-DEMO-T02", resourceId: "Q2", date, shift: "morning" }),
      transitCase({ id: "t3", demoCode: "HC-LITE-DEMO-T03", resourceId: "Q3", date, shift: "morning" }),
      transitCase({ id: "t4", demoCode: "HC-LITE-DEMO-T04", resourceId: "Q1", date, shift: "morning", startMinute: 50 }),
    ],
  };
  const evaluation = evaluateUccShift(state, date, "morning");
  assert.equal(evaluation.overflow, true);
  assert.equal(evaluation.location, "Endoscopias");
  assert.equal(evaluation.notice, PRP_OVERFLOW_NOTICE);

  const created = createSeries(state, { numSesiones: 1 });
  const proposed = proposeAutomaticSeries(created.state, admin, created.serieId!, date);
  assert.equal(proposed.error, undefined);
  const session = proposed.state.prpSessions[0]!;
  assert.equal(session.location, "Endoscopias");
  assert.equal(session.overflowNotice, PRP_OVERFLOW_NOTICE);
});

test("does not overflow to Endoscopias when that room is occupied and more than 3 patients are in transit", () => {
  const date = "2026-12-28";
  let state = emptyLite();
  state = {
    ...state,
    cases: [
      transitCase({ id: "t1", demoCode: "HC-LITE-DEMO-T01", resourceId: "Q1", date, shift: "morning" }),
      transitCase({ id: "t2", demoCode: "HC-LITE-DEMO-T02", resourceId: "Q2", date, shift: "morning" }),
      transitCase({ id: "t3", demoCode: "HC-LITE-DEMO-T03", resourceId: "Q3", date, shift: "morning" }),
      transitCase({ id: "t4", demoCode: "HC-LITE-DEMO-T04", resourceId: "Q1", date, shift: "morning", startMinute: 50 }),
      transitCase({ id: "endo", demoCode: "HC-LITE-DEMO-T05", resourceId: "Endoscopias", date, shift: "morning" }),
    ],
  };
  const evaluation = evaluateUccShift(state, date, "morning");
  assert.equal(evaluation.saturated, true);
  assert.equal(evaluation.overflow, false);
  assert.equal(evaluation.location, null);

  const created = createSeries(state, { numSesiones: 1 });
  const proposed = proposeAutomaticSeries(created.state, admin, created.serieId!, date);
  assert.equal(proposed.error, undefined);
  const session = proposed.state.prpSessions[0]!;
  assert.notEqual(session.location, "Endoscopias");
  assert.ok(session.date !== date || session.shift !== "morning");
});
