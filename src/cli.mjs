#!/usr/bin/env node
// Usage: node src/cli.mjs examples/outputs.jsonl
// Each line: {"id": "...", "output": <what the model returned, as parsed JSON or raw string>}
import { readFileSync } from "node:fs";
import { gate, schemaOnly } from "./gate.mjs";

export function report(lines) {
  const rows = [];
  for (const [n, line] of lines.entries()) {
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { rows.push({ id: `line-${n + 1}`, decision: "reject", schemaOnly: "reject", why: ["line is not JSON"] }); continue; }
    let out = rec.output;
    if (typeof out === "string") { try { out = JSON.parse(out); } catch { out = null; } }
    const g = gate(out);
    rows.push({ id: rec.id ?? `line-${n + 1}`, decision: g.decision, schemaOnly: schemaOnly(out), why: [...g.schemaErrors, ...g.flags] });
  }
  const count = (k, v) => rows.filter((r) => r[k] === v).length;
  const md = [
    "| id | schema only | with rules | why |",
    "|---|---|---|---|",
    ...rows.map((r) => `| ${r.id} | ${r.schemaOnly} | ${r.decision} | ${r.why.join("; ") || "-"} |`),
    "",
    `Total ${rows.length}. Schema-only: ${count("schemaOnly", "auto")} auto, ${count("schemaOnly", "reject")} reject.`,
    `With rules: ${count("decision", "auto")} auto, ${count("decision", "review")} review, ${count("decision", "reject")} reject.`,
    `Passed schema but sent to review by rules: ${rows.filter((r) => r.schemaOnly === "auto" && r.decision === "review").length}.`,
  ].join("\n");
  return { rows, md };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (!file) { console.error("usage: node src/cli.mjs <file.jsonl>"); process.exit(2); }
  console.log(report(readFileSync(file, "utf8").split("\n")).md);
}
