import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { createLiteSeed, liteSeedContainsOnlyDemoCodes } from "../src/lib/lite/seed";
import { LITE_STORAGE_KEY } from "../src/lib/lite/store";

test("lite seed uses only clearly fictitious demo identifiers", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  assert.equal(state.demo, true);
  assert.equal(liteSeedContainsOnlyDemoCodes(state), true);
  assert.ok(state.cases.every((item) => item.phoneDemo === "600 000 000"));
  assert.ok(state.cases.every((item) => /^[A-Z]\.[A-Z]\.$/.test(item.initials)));
  const blob = JSON.stringify(state);
  assert.equal(/paciente real/i.test(blob), false);
});

test("lite storage key is isolated and demo reset clears it", () => {
  assert.equal(LITE_STORAGE_KEY, "qxflow:lite:v2:state");
  const resetSource = readFileSync("src/lib/demoReset.ts", "utf8");
  assert.ok(resetSource.includes("LITE_STORAGE_KEY"));
});

test("lite documentation states fictitious data and EKON human validation", () => {
  const docs = readFileSync("docs/QXFLOW_LITE_PUENTE_EKON.md", "utf8");
  assert.match(docs, /ficticios/);
  assert.match(docs, /EKON/);
  assert.match(docs, /modo sombra/);
  assert.match(docs, /validación humana/);
  assert.match(docs, /CENSAR/);
  assert.match(docs, /resultado_incierto/);
  assert.match(docs, /miércoles 13:00/);
  assert.match(docs, /projectCalendarForRole/);
  assert.match(docs, /Cirujano \(fase futura/);
  assert.match(docs, /Semáforo de eficiencia operativa/);
  assert.match(docs, /más de 3 cirujanos distintos/);
  assert.match(docs, /Caducada · Revisión Gestor/);
  assert.match(docs, /PRP · UCC/);
  assert.match(docs, /Desborde a Sala de Endoscopias/);
});
