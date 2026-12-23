import assert from "node:assert/strict";
import test from "node:test";

import { applyCapacityRule, reopenCapacity } from "../src/lib/lite/capacity";
import { slotAvailableMinutes, slotVisualStatus } from "../src/lib/lite/calendar";
import { LITE_ACTORS } from "../src/lib/lite/constants";
import { createLiteSeed } from "../src/lib/lite/seed";
import { createProvisionalReservation } from "../src/lib/lite/circuit";

const admin = LITE_ACTORS[0]!;
const gestor = LITE_ACTORS.find((item) => item.role === "gestor")!;
const gestorAnest = LITE_ACTORS.find((item) => item.role === "gestor-anestesista")!;

test("only gestor roles can close capacity", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const date = state.cases[0]!.date;
  const denied = applyCapacityRule(state, admin, {
    date,
    resourceId: "Q2",
    shift: "afternoon",
    mode: "closed",
    reasonCategory: "vacaciones",
    reason: "Vacaciones demo",
  }, now);
  assert.ok(denied.error);

  const closed = applyCapacityRule(state, gestor, {
    date,
    resourceId: "Q2",
    shift: "afternoon",
    mode: "closed",
    reasonCategory: "falta_tcae",
    reason: "Falta de TCAE demo",
  }, now);
  assert.equal(closed.error, undefined);
  assert.equal(slotAvailableMinutes(closed.state.capacity, date, "Q2", "afternoon"), 0);
  assert.equal(slotVisualStatus(closed.state.cases, closed.state.capacity, date, "Q2", "afternoon"), "bloqueado");
});

test("limited capacity reduces available minutes and blocks overflow reservations", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const date = state.cases[0]!.date;
  const limited = applyCapacityRule(state, gestorAnest, {
    date,
    resourceId: "Endoscopias",
    shift: "afternoon",
    mode: "limited",
    availableMinutes: 90,
    reasonCategory: "falta_enfermeria",
    reason: "Falta de enfermería demo",
  }, now);
  assert.equal(limited.error, undefined);
  assert.equal(slotAvailableMinutes(limited.state.capacity, date, "Endoscopias", "afternoon"), 90);

  const tooLong = createProvisionalReservation(limited.state, admin, {
    demoCode: "HC-LITE-DEMO-401",
    initials: "W.X.",
    procedure: "Endoscopia larga demo",
    resourceId: "Endoscopias",
    date,
    shift: "afternoon",
    durationMinutes: 120,
    funder: "aseguradora",
    surgeonInitials: "E.D.",
  }, now);
  assert.ok(tooLong.error);
});

test("capacity changes write audit with previous and new values", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const date = state.cases[0]!.date;
  const closed = applyCapacityRule(state, gestor, {
    date,
    resourceId: "Q1",
    shift: "afternoon",
    mode: "closed",
    reasonCategory: "baja",
    reason: "Baja demo",
  }, now);
  const last = closed.state.audit.at(-1)!;
  assert.equal(last.action, "cierre_quirofano");
  assert.equal(last.actorRole, "gestor");
  assert.equal(last.previousValue, "abierto");
  assert.match(last.newValue, /closed/);
  assert.equal(last.reason, "Baja demo");

  const reopened = reopenCapacity(closed.state, gestor, { date, resourceId: "Q1", shift: "afternoon" }, "Personal reincorporado demo", now);
  assert.equal(reopened.error, undefined);
  assert.equal(reopened.state.capacity.some((rule) => rule.date === date && rule.resourceId === "Q1" && rule.shift === "afternoon"), false);
});
