import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { bookLiteAppointment, cancelLiteAppointment, markLiteTableSent, toggleLiteShift, updateLiteAppointment } from "../src/lib/lite/booking";
import { LITE_ACTORS, LITE_SURGEON_ACTORS } from "../src/lib/lite/constants";
import { createLiteSeed } from "../src/lib/lite/seed";

const admin = LITE_ACTORS[0]!;
const gestor = LITE_ACTORS.find((item) => item.role === "gestor")!;
const surgeon = LITE_SURGEON_ACTORS[0]!;

test("simplified lite UI asks only surgeon, time and table status", () => {
  const source = readFileSync("src/components/lite/LiteApp.tsx", "utf8");
  assert.match(source, /QxFlow · Citación Quirúrgica/);
  assert.match(source, /Nombre del cirujano/);
  assert.match(source, /Reserva pendiente de tabla/);
  assert.match(source, /Tabla ya enviada/);
  assert.match(source, /Paciente privado/);
  assert.match(source, /Verde · Recomendado/);
  assert.match(source, /Cerrar turno/);
  assert.equal(source.includes("Preoperatorio"), false);
  assert.equal(source.includes("Autorización"), false);
  assert.equal(source.includes("Código ficticio"), false);
  assert.equal(source.includes("Paciente ficticio"), false);
  assert.equal(source.includes("PRP"), false);
  assert.equal(source.includes("EKON"), false);
  assert.equal(source.includes("Cierre jueves"), false);
  assert.match(source, /WeekPicker/);
});

test("administrative can reserve time, mark table sent and delete", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const booked = bookLiteAppointment(state, admin, {
    surgeonName: "Cirujano Demo Norte",
    resourceId: "Q3",
    date: state.cases[0]!.date,
    shift: "afternoon",
    durationMinutes: 40,
    tableReceived: false,
    privatePatient: true,
  }, now);
  assert.equal(booked.error, undefined);
  const created = booked.state.cases.find((item) => item.id === booked.caseId)!;
  assert.equal(created.surgeonName, "Cirujano Demo Norte");
  assert.equal(created.tableReceived, false);
  assert.equal(created.funder, "privado");
  assert.equal(created.demoCode.startsWith("HC-LITE-DEMO-"), true);

  const sent = markLiteTableSent(booked.state, admin, created.id, now);
  assert.equal(sent.state.cases.find((item) => item.id === created.id)?.tableReceived, true);

  const edited = updateLiteAppointment(sent.state, admin, created.id, { durationMinutes: 50 }, now);
  assert.equal(edited.state.cases.find((item) => item.id === created.id)?.durationMinutes, 50);

  const cancelled = cancelLiteAppointment(edited.state, admin, created.id, now);
  assert.equal(cancelled.state.cases.find((item) => item.id === created.id)?.cancelled, true);
});

test("surgeon cannot book and gestor can close or open a shift in one click", () => {
  const now = new Date("2026-12-23T10:00:00");
  const state = createLiteSeed(now);
  const denied = bookLiteAppointment(state, surgeon, {
    surgeonName: "Cirujano Demo Norte",
    resourceId: "Q1",
    date: state.cases[0]!.date,
    shift: "afternoon",
    durationMinutes: 30,
    tableReceived: false,
    privatePatient: false,
  }, now);
  assert.ok(denied.error);

  const closed = toggleLiteShift(state, gestor, { date: state.cases[0]!.date, resourceId: "Q3", shift: "afternoon" }, now);
  assert.equal(closed.error, undefined);
  assert.equal(closed.state.capacity.some((rule) => rule.resourceId === "Q3" && rule.shift === "afternoon" && rule.mode === "closed"), true);
  const opened = toggleLiteShift(closed.state, gestor, { date: state.cases[0]!.date, resourceId: "Q3", shift: "afternoon" }, now);
  assert.equal(opened.state.capacity.some((rule) => rule.resourceId === "Q3" && rule.shift === "afternoon" && rule.mode === "closed"), false);
});
