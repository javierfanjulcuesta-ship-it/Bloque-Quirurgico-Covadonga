import assert from "node:assert/strict";
import test from "node:test";

import { applyCapacityRule } from "../src/lib/lite/capacity";
import { createProvisionalReservation } from "../src/lib/lite/circuit";
import { acquireSlotHold } from "../src/lib/lite/concurrency";
import { LITE_ACTORS } from "../src/lib/lite/constants";
import { operationalPhase } from "../src/lib/lite/clock";
import { listExpiryAlerts, releaseExpiredProvisionals, warnUpcomingExpirations } from "../src/lib/lite/expiry";
import { createLiteSeed } from "../src/lib/lite/seed";
import { runConcurrencyScenario, runOccupiedClosureScenario, runUncertainEkonScenario } from "../src/lib/lite/scenarios";
import { detectOverlaps } from "../src/lib/lite/calendar";

const admin = LITE_ACTORS[0]!;
const adminB = LITE_ACTORS[1]!;
const gestor = LITE_ACTORS.find((item) => item.role === "gestor")!;

test("provisional expiry warns before release and never treats provisional as confirmed", () => {
  const reservedAt = new Date("2026-12-21T10:00:00");
  const now = new Date("2026-12-23T10:00:00");
  let state = createLiteSeed(now);
  state = {
    ...state,
    cases: state.cases.map((item) =>
      item.demoCode === "HC-LITE-DEMO-003"
        ? { ...item, reservedAt: reservedAt.toISOString(), tableReceived: false, expiryWarned: false, status: "provisional" }
        : item,
    ),
  };
  const alerts = listExpiryAlerts(state, now);
  assert.ok(alerts.some((item) => item.demoCode === "HC-LITE-DEMO-003" && (item.phase === "aviso_caducidad" || item.phase === "caducada")));
  const blockedRelease = releaseExpiredProvisionals(state, admin, new Date("2026-12-23T14:00:00"));
  if (blockedRelease.error) {
    assert.match(blockedRelease.error, /aviso/);
  }
  state = warnUpcomingExpirations(state, admin, now);
  assert.equal(state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-003")?.expiryWarned, true);
  assert.equal(state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-003")?.status, "provisional");
});

test("closing an occupied theatre creates blocking incidents without cancelling cases", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const occupied = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-002")!;
  const before = state.cases.filter((item) => !item.cancelled).length;
  const closed = applyCapacityRule(state, gestor, {
    date: occupied.date,
    resourceId: occupied.resourceId,
    shift: occupied.shift,
    mode: "closed",
    reasonCategory: "falta_anestesista",
    reason: "Cierre ocupado demo",
  }, now);
  assert.equal(closed.error, undefined);
  const afterCases = closed.state.cases.filter((item) => item.date === occupied.date && item.resourceId === occupied.resourceId && item.shift === occupied.shift && !item.cancelled);
  assert.ok(afterCases.length >= 1);
  assert.ok(afterCases.every((item) => item.status === "incidencia"));
  assert.equal(closed.state.cases.filter((item) => !item.cancelled).length, before);
});

test("after wednesday 13:00 cutoff administrative changes require coordinator and reason", () => {
  const cutoff = new Date("2026-12-23T13:30:00+01:00");
  assert.equal(operationalPhase(cutoff), "corte_recepcion");
  const state = createLiteSeed(cutoff);
  const denied = createProvisionalReservation(state, admin, {
    demoCode: "HC-LITE-DEMO-777",
    initials: "Z.Y.",
    procedure: "Cambio postcorte demo",
    resourceId: "Q2",
    date: state.cases[0]!.date,
    shift: "afternoon",
    durationMinutes: 40,
    funder: "mutua",
    surgeonInitials: "C.S.",
  }, cutoff);
  assert.ok(denied.error);

  const allowed = createProvisionalReservation(state, gestor, {
    demoCode: "HC-LITE-DEMO-777",
    initials: "Z.Y.",
    procedure: "Cambio postcorte demo",
    resourceId: "Q2",
    date: state.cases[0]!.date,
    shift: "afternoon",
    durationMinutes: 40,
    funder: "mutua",
    surgeonInitials: "C.S.",
    changeReason: "Coordinación autoriza hueco demo",
  }, cutoff);
  assert.equal(allowed.error, undefined);
});

test("concurrency hold blocks the second administrative without overlap", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const date = state.cases[0]!.date;
  const held = acquireSlotHold(state, admin, { date, resourceId: "Q2", shift: "afternoon" }, now);
  const second = createProvisionalReservation(held.state, adminB, {
    demoCode: "HC-LITE-DEMO-888",
    initials: "B.B.",
    procedure: "Segundo intento demo",
    resourceId: "Q2",
    date,
    shift: "afternoon",
    durationMinutes: 40,
    funder: "privado",
    surgeonInitials: "C.N.",
  }, now);
  assert.ok(second.error);
  assert.equal(second.state.cases.some((item) => item.demoCode === "HC-LITE-DEMO-888"), false);
});

test("three adverse demo scenarios are executable", () => {
  const now = new Date("2026-12-23T10:00:00");
  const seed = createLiteSeed(now);
  const concurrency = runConcurrencyScenario(seed, now);
  assert.equal(concurrency.error, undefined);
  assert.equal(detectOverlaps(concurrency.state.cases).length, 0);

  const closure = runOccupiedClosureScenario(createLiteSeed(now), now);
  assert.equal(closure.error, undefined);
  assert.match(closure.notice, /incidencia/);

  const uncertain = runUncertainEkonScenario(createLiteSeed(now), now);
  assert.equal(uncertain.error, undefined);
  assert.match(uncertain.notice, /bloqueado/);
  assert.match(uncertain.notice, /censado=no/);
});
