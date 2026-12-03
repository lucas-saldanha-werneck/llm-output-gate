import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gate, schemaOnly, runWithRetry, makeDeduper, checkSchema } from "../src/gate.mjs";
import { report } from "../src/cli.mjs";

const good = () => ({ merchant_name: "A", contact_email: "a@b.co", country: "BR", requires_license: false, confidence: 0.9, products: [{ name: "Tea", price_cents: 100, currency: "USD" }] });

test("clean output is auto", () => assert.equal(gate(good()).decision, "auto"));
test("non-object is rejected", () => { assert.equal(gate(null).decision, "reject"); assert.equal(gate([]).decision, "reject"); });
test("float price is a schema error", () => { const o = good(); o.products[0].price_cents = 1.5; assert.ok(checkSchema(o).some((e) => e.includes("price_cents"))); });
test("license flag without number goes to review", () => { const o = good(); o.requires_license = true; const g = gate(o); assert.equal(g.decision, "review"); assert.match(g.flags[0], /license_number/); });
test("license flag with number is auto", () => { const o = good(); o.requires_license = true; o.license_number = "X1"; assert.equal(gate(o).decision, "auto"); });
test("low confidence goes to review; threshold is configurable", () => { const o = good(); o.confidence = 0.7; assert.equal(gate(o).decision, "review"); assert.equal(gate(o, { minConfidence: 0.6 }).decision, "auto"); });
test("mixed and unsupported currencies are flagged", () => { const o = good(); o.products.push({ name: "B", price_cents: 5, currency: "JPY" }); const f = gate(o).flags.join("|"); assert.match(f, /unsupported currency JPY/); assert.match(f, /mixed currencies/); });
test("regulated word without license flag is flagged", () => { const o = good(); o.products[0].name = "Semaglutide plan"; assert.match(gate(o).flags[0], /looks regulated/); });
test("schemaOnly misses what rules catch", () => { const o = good(); o.confidence = 0.2; assert.equal(schemaOnly(o), "auto"); assert.equal(gate(o).decision, "review"); });

test("retry: unusable output then good output", async () => {
  const delays = [];
  const calls = [];
  const model = async (_i, n) => { calls.push(n); return n < 3 ? { bad: true } : good(); };
  const r = await runWithRetry(model, "x", { sleep: async (ms) => delays.push(ms), baseDelayMs: 100 });
  assert.equal(r.decision, "auto"); assert.equal(r.attempts, 3); assert.deepEqual(delays, [100, 200]);
});
test("retry: thrown API errors are retried then given up", async () => {
  let n = 0;
  const r = await runWithRetry(async () => { n++; throw new Error("503"); }, "x", { maxAttempts: 2, sleep: async () => {} });
  assert.equal(n, 2); assert.equal(r.decision, "reject"); assert.equal(r.log[0].decision, "error");
});
test("review is final: no retry", async () => {
  let n = 0;
  const r = await runWithRetry(async () => { n++; const o = good(); o.confidence = 0.1; return o; }, "x", { sleep: async () => {} });
  assert.equal(n, 1); assert.equal(r.decision, "review");
});
test("deduper runs once per key", () => {
  const d = makeDeduper(); let n = 0;
  d("k", () => ++n); d("k", () => ++n); d("j", () => ++n);
  assert.equal(n, 2);
});

test("example file: counts are stable", () => {
  const { rows } = report(readFileSync(new URL("../examples/outputs.jsonl", import.meta.url), "utf8").split("\n"));
  const by = (d) => rows.filter((r) => r.decision === d).length;
  assert.equal(rows.length, 14);
  assert.equal(by("auto"), 3);
  assert.equal(by("review"), 7);
  assert.equal(by("reject"), 4);
  assert.equal(rows.filter((r) => r.schemaOnly === "auto").length, 10);
});
