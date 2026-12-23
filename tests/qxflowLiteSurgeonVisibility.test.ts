import assert from "node:assert/strict";
import test from "node:test";

import { LITE_ACTORS, LITE_SURGEON_ACTORS } from "../src/lib/lite/constants";
import { projectCalendarForRole, projectionContainsForeignIdentity } from "../src/lib/lite/projection";
import { createLiteSeed } from "../src/lib/lite/seed";

const admin = LITE_ACTORS[0]!;
const gestor = LITE_ACTORS.find((item) => item.role === "gestor")!;
const surgeonNorte = LITE_SURGEON_ACTORS.find((item) => item.surgeonId === "lite-cir-norte")!;
const surgeonSur = LITE_SURGEON_ACTORS.find((item) => item.surgeonId === "lite-cir-sur")!;

test("administrative and manager projections show every fictitious surgeon", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  for (const actor of [admin, gestor]) {
    const projection = projectCalendarForRole(state, actor);
    assert.equal(projection.seesAllSurgeons, true);
    const names = new Set(projection.cases.map((item) => item.surgeonName));
    assert.ok(names.has("Cirujano Demo Norte"));
    assert.ok(names.has("Cirujano Demo Sur"));
    assert.ok(projection.cases.every((item) => item.anonymous === false && item.initials && item.demoCode));
  }
});

test("surgeon projection never exposes another surgeon or foreign patient data", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  const projection = projectCalendarForRole(state, surgeonNorte);
  assert.equal(projection.seesAllSurgeons, false);
  assert.equal(projectionContainsForeignIdentity(projection, surgeonNorte), false);

  const own = projection.cases.filter((item) => item.own);
  const foreign = projection.cases.filter((item) => item.anonymous);
  assert.ok(own.length > 0);
  assert.ok(foreign.length > 0);
  assert.ok(own.every((item) => item.surgeonId === "lite-cir-norte" && item.initials && item.procedure && item.funder));
  assert.ok(foreign.every((item) => item.occupancyLabel === "Ocupado" && item.durationMinutes > 0));

  const blob = JSON.stringify(projection);
  assert.equal(blob.includes("Cirujano Demo Sur"), false);
  assert.equal(blob.includes("C.S."), false);
  assert.equal(blob.includes("E.F."), false);
  assert.equal(blob.includes("HC-LITE-DEMO-003"), false);
  assert.equal(blob.includes("Artroscopia demo"), false);
  assert.ok(blob.includes("A.B."));
  assert.ok(blob.includes("HC-LITE-DEMO-001"));
  assert.ok(blob.includes("Ocupado"));
});

test("switching the authenticated fictitious surgeon changes only own visible cases", () => {
  const state = createLiteSeed(new Date("2026-12-23T10:00:00"));
  const norte = projectCalendarForRole(state, surgeonNorte);
  const sur = projectCalendarForRole(state, surgeonSur);
  assert.ok(norte.cases.some((item) => item.own && item.demoCode === "HC-LITE-DEMO-001"));
  assert.equal(norte.cases.some((item) => item.demoCode === "HC-LITE-DEMO-003"), false);
  assert.ok(sur.cases.some((item) => item.own && item.demoCode === "HC-LITE-DEMO-003"));
  assert.equal(sur.cases.some((item) => item.demoCode === "HC-LITE-DEMO-001"), false);
  assert.equal(JSON.stringify(sur).includes("Cirujano Demo Norte"), false);
});
