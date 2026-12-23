import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { resolveLiteDemoAccess } from "../src/lib/lite/access";

test("lite guard allows development and test", () => {
  assert.equal(resolveLiteDemoAccess({ nodeEnv: "development" }), true);
  assert.equal(resolveLiteDemoAccess({ nodeEnv: "test" }), true);
});

test("lite guard allows Vercel preview even when NODE_ENV is production", () => {
  assert.equal(
    resolveLiteDemoAccess({
      nodeEnv: "production",
      vercelEnv: "preview",
    }),
    true,
  );
  assert.equal(
    resolveLiteDemoAccess({
      nodeEnv: "production",
      publicVercelEnv: "preview",
    }),
    true,
  );
});

test("lite guard blocks Vercel production without explicit flag", () => {
  assert.equal(
    resolveLiteDemoAccess({
      nodeEnv: "production",
      vercelEnv: "production",
    }),
    false,
  );
  assert.equal(
    resolveLiteDemoAccess({
      nodeEnv: "production",
      publicVercelEnv: "production",
    }),
    false,
  );
});

test("lite guard allows production only with explicit demo flag", () => {
  assert.equal(
    resolveLiteDemoAccess({
      nodeEnv: "production",
      vercelEnv: "production",
      liteDemoFlag: "1",
    }),
    true,
  );
});

test("lite access module stays isolated from production database", () => {
  const source = readFileSync("src/lib/lite/access.ts", "utf8");
  const page = readFileSync("src/app/lite/page.tsx", "utf8");
  assert.equal(source.includes("prisma"), false);
  assert.equal(source.includes("DATABASE_URL"), false);
  assert.equal(page.includes("prisma"), false);
  assert.ok(page.includes("isLiteDemoEnabled"));
});
