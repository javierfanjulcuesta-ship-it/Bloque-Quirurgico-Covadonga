import assert from "node:assert/strict";
import test from "node:test";

import { applyEfficiencyOverride, evaluateSlotEfficiency } from "../src/lib/lite/efficiency";
import { LITE_ACTORS } from "../src/lib/lite/constants";
import { createLiteSeed } from "../src/lib/lite/seed";
import type { LiteCase } from "../src/lib/lite/types";

function fridayAfternoon(now = new Date("2026-12-23T10:00:00")): string {
  const seed = createLiteSeed(now);
  const friday = seed.cases.find((item) => item.date)?.date;
  void friday;
  const monday = new Date("2026-12-21T12:00:00");
  const date = new Date(monday);
  date.setDate(monday.getDate() + 4);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function emptyFridayState() {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  const date = fridayAfternoon();
  return {
    date,
    state: {
      ...state,
      cases: state.cases.filter((item) => !(item.date === date && item.shift === "afternoon")),
      capacity: state.capacity.filter((item) => !(item.date === date && item.shift === "afternoon")),
    },
  };
}

test("empty Friday afternoon + insurer case ≤ 120 min is amber", () => {
  const { date, state } = emptyFridayState();
  const result = evaluateSlotEfficiency({
    date,
    resourceId: "Q1",
    shift: "afternoon",
    cases: state.cases,
    capacity: state.capacity,
    candidate: { durationMinutes: 90, funder: "aseguradora", specialty: "general" },
  });
  assert.equal(result.level, "evitar");
});

test("empty Friday afternoon + insurer case > 120 min is not amber", () => {
  const { date, state } = emptyFridayState();
  const result = evaluateSlotEfficiency({
    date,
    resourceId: "Q1",
    shift: "afternoon",
    cases: state.cases,
    capacity: state.capacity,
    candidate: { durationMinutes: 150, funder: "aseguradora", specialty: "general" },
  });
  assert.notEqual(result.level, "evitar");
  assert.ok(result.level === "disponible" || result.level === "recomendado");
});

test("empty Friday afternoon + private case ≤ 120 min is not amber", () => {
  const { date, state } = emptyFridayState();
  const result = evaluateSlotEfficiency({
    date,
    resourceId: "Q1",
    shift: "afternoon",
    cases: state.cases,
    capacity: state.capacity,
    candidate: { durationMinutes: 80, funder: "privado", specialty: "general" },
  });
  assert.notEqual(result.level, "evitar");
  assert.ok(result.level === "disponible" || result.level === "recomendado");
});

test("ophthalmology-only shift is recommended", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  const q2 = state.cases.find((item) => item.resourceId === "Q2" && item.specialty === "oftalmologia");
  assert.ok(q2);
  const shiftCases = state.cases.filter((item) => item.date === q2!.date && item.shift === q2!.shift && !item.cancelled);
  const onlyEye = shiftCases.every((item) => item.specialty === "oftalmologia");
  const result = evaluateSlotEfficiency({
    date: q2!.date,
    resourceId: "Q2",
    shift: q2!.shift,
    cases: onlyEye ? state.cases : state.cases.map((item) => (item.date === q2!.date && item.shift === q2!.shift ? { ...item, specialty: "oftalmologia" } : item)),
    capacity: state.capacity,
  });
  assert.equal(result.level, "recomendado");
});

test("compacting a short case in an open OR is recommended, opening a second empty OR is amber", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  const open = state.cases.find((item) => item.resourceId === "Q1" && item.shift === "morning" && !item.cancelled)!;
  const compact = evaluateSlotEfficiency({
    date: open.date,
    resourceId: "Q1",
    shift: "morning",
    cases: state.cases,
    capacity: state.capacity,
    candidate: { durationMinutes: 45, funder: "mutua", specialty: "general" },
  });
  assert.equal(compact.level, "recomendado");

  const second = evaluateSlotEfficiency({
    date: open.date,
    resourceId: "Q3",
    shift: "morning",
    cases: state.cases,
    capacity: state.capacity,
    candidate: { durationMinutes: 45, funder: "mutua", specialty: "general" },
  });
  assert.equal(second.level, "evitar");
});

test("manager-closed shift is blocked", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  const closed = state.capacity.find((item) => item.mode === "closed")!;
  const result = evaluateSlotEfficiency({
    date: closed.date,
    resourceId: closed.resourceId,
    shift: closed.shift,
    cases: state.cases,
    capacity: state.capacity,
    candidate: { durationMinutes: 40, funder: "mutua", specialty: "general" },
  });
  assert.equal(result.level, "bloqueado");
});

test("manager override cannot skip a closed slot and is audited when allowed", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  const gestor = LITE_ACTORS.find((item) => item.role === "gestor")!;
  const closed = state.capacity.find((item) => item.mode === "closed")!;
  const denied = applyEfficiencyOverride(state, gestor, {
    date: closed.date,
    resourceId: closed.resourceId,
    shift: closed.shift,
    level: "recomendado",
    reason: "Intento demo",
  });
  assert.ok(denied.error);

  const openDate = state.cases[0]!.date;
  const allowed = applyEfficiencyOverride(state, gestor, {
    date: openDate,
    resourceId: "Q1",
    shift: "afternoon",
    level: "evitar",
    reason: "Revisar equipo demo",
  });
  assert.equal(allowed.error, undefined);
  assert.equal(allowed.state.audit.at(-1)?.action, "override_eficiencia");
  const evaluated = evaluateSlotEfficiency({
    date: openDate,
    resourceId: "Q1",
    shift: "afternoon",
    cases: allowed.state.cases,
    capacity: allowed.state.capacity,
    overrides: allowed.state.efficiencyOverrides,
  });
  assert.equal(evaluated.level, "evitar");
  assert.equal(evaluated.overridden, true);
});

test("seed cases include specialty for efficiency rules", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  assert.ok(state.cases.every((item: LiteCase) => !!item.specialty));
});
