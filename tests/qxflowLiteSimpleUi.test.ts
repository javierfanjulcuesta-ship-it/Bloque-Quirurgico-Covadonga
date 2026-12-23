import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { bookLiteAppointment, cancelLiteAppointment, toggleLiteShift, updateLiteAppointment } from "../src/lib/lite/booking";
import { LITE_ACTORS, LITE_SURGEON_ACTORS } from "../src/lib/lite/constants";
import { createLiteSeed } from "../src/lib/lite/seed";

const admin = LITE_ACTORS[0]!;
const gestor = LITE_ACTORS.find((item) => item.role === "gestor")!;
const surgeon = LITE_SURGEON_ACTORS[0]!;

test("simplified lite UI is a single booking calendar without extra tabs", () => {
  const source = readFileSync("src/components/lite/LiteApp.tsx", "utf8");
  assert.match(source, /QxFlow · Citación Quirúrgica/);
  assert.match(source, /\+ Nueva cita/);
  assert.match(source, /Verde · Recomendado/);
  assert.match(source, /Neutro · Disponible/);
  assert.match(source, /Ámbar · Evitar/);
  assert.match(source, /Gris · Cerrado/);
  assert.match(source, /Administrativa/);
  assert.match(source, /Cirujano \(consulta\)/);
  assert.match(source, /Cerrar turno/);
  assert.equal(source.includes("PRP"), false);
  assert.equal(source.includes("UCC"), false);
  assert.equal(source.includes("EKON"), false);
  assert.equal(source.includes("Puente EKON"), false);
  assert.equal(source.includes("Cierre jueves"), false);
  assert.equal(source.includes("Simular miércoles"), false);
  assert.equal(source.includes("Simular jueves"), false);
  assert.equal(source.includes("Escenarios adversos"), false);
  assert.equal(source.includes("Auditoría"), false);
  assert.equal(source.includes("ekonBridge"), false);
  assert.equal(source.includes("thursdayClose"), false);
  assert.equal(source.includes("Secciones de citación"), false);
});

test("administrative can book, edit and cancel a fictitious appointment", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const booked = bookLiteAppointment(state, admin, {
    demoCode: "HC-LITE-DEMO-880",
    initials: "U.V.",
    procedure: "Cita demo",
    resourceId: "Q3",
    date: state.cases[0]!.date,
    shift: "afternoon",
    durationMinutes: 40,
    funder: "privado",
    surgeonId: "lite-cir-norte",
    authorization: "aprobada",
    preop: "apto",
    definitive: true,
  }, now);
  assert.equal(booked.error, undefined);
  const created = booked.state.cases.find((item) => item.id === booked.caseId)!;
  assert.equal(created.status, "confirmado");

  const edited = updateLiteAppointment(booked.state, admin, created.id, { procedure: "Cita demo revisada", durationMinutes: 50 }, now);
  assert.equal(edited.error, undefined);
  assert.equal(edited.state.cases.find((item) => item.id === created.id)?.procedure, "Cita demo revisada");

  const cancelled = cancelLiteAppointment(edited.state, admin, created.id, now);
  assert.equal(cancelled.state.cases.find((item) => item.id === created.id)?.cancelled, true);
});

test("surgeon cannot book and gestor can close or open a shift in one click", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const denied = bookLiteAppointment(state, surgeon, {
    demoCode: "HC-LITE-DEMO-881",
    initials: "W.X.",
    procedure: "No permitido",
    resourceId: "Q1",
    date: state.cases[0]!.date,
    shift: "afternoon",
    durationMinutes: 30,
    funder: "mutua",
    surgeonId: "lite-cir-norte",
    authorization: "pendiente",
    preop: "sin_citar",
    definitive: false,
  }, now);
  assert.ok(denied.error);

  const closed = toggleLiteShift(state, gestor, { date: state.cases[0]!.date, resourceId: "Q3", shift: "afternoon" }, now);
  assert.equal(closed.error, undefined);
  assert.equal(closed.state.capacity.some((rule) => rule.resourceId === "Q3" && rule.shift === "afternoon" && rule.mode === "closed"), true);
  const opened = toggleLiteShift(closed.state, gestor, { date: state.cases[0]!.date, resourceId: "Q3", shift: "afternoon" }, now);
  assert.equal(opened.state.capacity.some((rule) => rule.resourceId === "Q3" && rule.shift === "afternoon" && rule.mode === "closed"), false);
});
