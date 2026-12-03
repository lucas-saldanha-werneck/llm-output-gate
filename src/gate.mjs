// Gate for LLM structured output: schema check, then deterministic business
// rules, then a decision: "auto" | "review" | "reject".
// No dependencies. The model call is injected, so tests run offline.

const ALLOWED_CURRENCIES = new Set(["USD", "BRL", "EUR"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RX_WORDS = /\b(prescription|rx|controlled|testosterone|semaglutide|tirzepatide)\b/i;

export const DEFAULTS = { minConfidence: 0.8, maxPriceCents: 1_000_000 };

// Step 1: shape. Anything wrong here means the output is unusable -> retry or reject.
export function checkSchema(o) {
  const errors = [];
  if (o === null || typeof o !== "object" || Array.isArray(o)) return ["output is not an object"];
  if (typeof o.merchant_name !== "string" || !o.merchant_name.trim()) errors.push("merchant_name missing");
  if (typeof o.contact_email !== "string" || !EMAIL_RE.test(o.contact_email)) errors.push("contact_email invalid");
  if (typeof o.country !== "string" || !/^[A-Z]{2}$/.test(o.country)) errors.push("country must be ISO-2");
  if (typeof o.requires_license !== "boolean") errors.push("requires_license must be boolean");
  if (typeof o.confidence !== "number" || o.confidence < 0 || o.confidence > 1) errors.push("confidence must be 0..1");
  if (!Array.isArray(o.products) || o.products.length === 0) {
    errors.push("products must be a non-empty array");
  } else {
    o.products.forEach((p, i) => {
      if (!p || typeof p.name !== "string" || !p.name.trim()) errors.push(`products[${i}].name missing`);
      if (!Number.isInteger(p?.price_cents) || p.price_cents <= 0) errors.push(`products[${i}].price_cents must be a positive integer`);
      if (typeof p?.currency !== "string") errors.push(`products[${i}].currency missing`);
    });
  }
  return errors;
}

// Step 2: cross-field rules a schema cannot express. Each hit sends the item to a human.
export function checkRules(o, opts = {}) {
  const { minConfidence, maxPriceCents } = { ...DEFAULTS, ...opts };
  const flags = [];
  if (o.requires_license && !(typeof o.license_number === "string" && o.license_number.trim()))
    flags.push("requires_license is true but license_number is empty");
  if (o.confidence < minConfidence) flags.push(`confidence ${o.confidence} below ${minConfidence}`);
  const currencies = new Set(o.products.map((p) => p.currency));
  for (const c of currencies) if (!ALLOWED_CURRENCIES.has(c)) flags.push(`unsupported currency ${c}`);
  if (currencies.size > 1) flags.push("mixed currencies in one catalog");
  for (const p of o.products) {
    if (p.price_cents > maxPriceCents) flags.push(`price outlier: ${p.name} (${p.price_cents} cents)`);
    if (RX_WORDS.test(p.name) && !o.requires_license)
      flags.push(`product "${p.name}" looks regulated but requires_license is false`);
  }
  return flags;
}

export function gate(output, opts = {}) {
  const schemaErrors = checkSchema(output);
  if (schemaErrors.length) return { decision: "reject", schemaErrors, flags: [] };
  const flags = checkRules(output, opts);
  return { decision: flags.length ? "review" : "auto", schemaErrors: [], flags };
}

// What a schema-only pipeline would do, for comparison.
export function schemaOnly(output) {
  return checkSchema(output).length ? "reject" : "auto";
}

// Retry only when the output was unusable. Review is a final answer, not an error.
// callModel(input, attempt) may throw (API error) or return an object.
export async function runWithRetry(callModel, input, { maxAttempts = 3, baseDelayMs = 200, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const log = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let result;
    try {
      const out = await callModel(input, attempt);
      result = gate(out);
      log.push({ attempt, decision: result.decision, errors: result.schemaErrors });
      if (result.decision !== "reject") return { ...result, attempts: attempt, log, output: out };
    } catch (e) {
      log.push({ attempt, decision: "error", errors: [String(e.message ?? e)] });
    }
    if (attempt < maxAttempts) await sleep(baseDelayMs * 2 ** (attempt - 1));
  }
  return { decision: "reject", attempts: maxAttempts, log, schemaErrors: ["retries exhausted"], flags: [] };
}

// Same input twice must not create two review tickets.
export function makeDeduper() {
  const seen = new Map();
  return (key, fn) => {
    if (!seen.has(key)) seen.set(key, fn());
    return seen.get(key);
  };
}
