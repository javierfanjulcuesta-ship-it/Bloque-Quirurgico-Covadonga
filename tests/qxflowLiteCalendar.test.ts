import assert from "node:assert/strict";
import test from "node:test";

import {
  canMarkConfirmed,
  canPlaceCase,
  detectOverlaps,
  effectiveCaseStatus,
  summarizeSlotMinutes,
} from "../src/lib/lite/calendar";
import { createLiteSeed } from "../src/lib/lite/seed";
import { createProvisionalReservation } from "../src/lib/lite/circuit";
import { LITE_ACTORS } from "../src/lib/lite/constants";

const admin = LITE_ACTORS[0]!;

test("lite seed has no overlapping cases", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  assert.deepEqual(detectOverlaps(state.cases), []);
});

test("private or mutual pending authorization never displays as confirmed", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  const privado = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-001")!;
  const mutua = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-003")!;
  assert.equal(privado.funder, "privado");
  assert.equal(privado.authorization, "pendiente");
  assert.equal(effectiveCaseStatus({ ...privado, status: "confirmado" }), "provisional");
  assert.equal(effectiveCaseStatus(mutua), "provisional");
  assert.equal(canMarkConfirmed(privado).ok, false);
});

test("confirmed cases require approved financing", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  const confirmed = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-002")!;
  assert.equal(effectiveCaseStatus(confirmed), "confirmado");
});

test("slot minutes separate free, provisional and confirmed without exceeding shift", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const monday = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-001")!.date;
  const summary = summarizeSlotMinutes(state.cases, state.capacity, monday, "Q1", "morning");
  assert.equal(summary.provisionalMinutes, 70);
  assert.equal(summary.confirmedMinutes, 90);
  assert.equal(summary.freeMinutes, 390 - 70 - 90);
  assert.equal(summary.blockedMinutes, 0);
});

test("cannot reserve on a closed shift or overlapping interval", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const tuesday = state.capacity[0]!.date;
  const closed = canPlaceCase({
    cases: state.cases,
    rules: state.capacity,
    date: tuesday,
    resourceId: "Q3",
    shift: "morning",
    startMinute: 0,
    durationMinutes: 60,
  });
  assert.equal(closed.ok, false);

  const monday = state.cases.find((item) => item.demoCode === "HC-LITE-DEMO-001")!.date;
  const overlap = canPlaceCase({
    cases: state.cases,
    rules: state.capacity,
    date: monday,
    resourceId: "Q1",
    shift: "morning",
    startMinute: 10,
    durationMinutes: 30,
  });
  assert.equal(overlap.ok, false);
});

test("provisional reservation rejects closed capacity and duplicate demo codes", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const tuesday = state.capacity[0]!.date;
  const blocked = createProvisionalReservation(state, admin, {
    demoCode: "HC-LITE-DEMO-300",
    initials: "Z.Z.",
    procedure: "Intento demo",
    resourceId: "Q3",
    date: tuesday,
    shift: "morning",
    durationMinutes: 40,
    funder: "mutua",
    surgeonInitials: "C.S.",
  }, now);
  assert.ok(blocked.error);

  const duplicate = createProvisionalReservation(state, admin, {
    demoCode: "HC-LITE-DEMO-001",
    initials: "A.B.",
    procedure: "Duplicado demo",
    resourceId: "Q2",
    date: state.cases[0]!.date,
    shift: "afternoon",
    durationMinutes: 40,
    funder: "privado",
    surgeonInitials: "C.N.",
  }, now);
  assert.ok(duplicate.error);
});
