# llm-output-gate

A small gate for structured output from an LLM. It checks the output's shape, applies a few plain business rules, and decides: `auto` (go ahead), `review` (a person looks first) or `reject` (unusable, retry).

Independent demo, not affiliated with Bask Health. No real data: every record in `examples/` is invented.

## Why

A model can return JSON that passes a schema and is still wrong for the business. A license flag is true but the license number is empty. A product looks regulated but the flag says no. The model is only 55% sure. A schema check lets all of these through.

The example is a merchant onboarding form that a model has turned into JSON. The same idea fits any workflow where a model fills in fields and a system acts on them.

## What it does

1. **Schema check** (`checkSchema`). Wrong type, missing field, bad email, price that is not a whole number of cents. Result: `reject`.
2. **Rules** (`checkRules`). Cross-field checks a schema cannot express. Result: `review`. Rules:
   - `requires_license` is true but `license_number` is empty.
   - Confidence is below a threshold (default 0.8).
   - Currency is not in a small allowed list, or two currencies are mixed.
   - A price is above a limit (default 1,000,000 cents).
   - A product name has a regulated-drug word but `requires_license` is false.
3. **Retry** (`runWithRetry`). Retries only when the output is unusable or the call throws, with exponential backoff. A `review` result is final and is not retried.
4. **Dedupe** (`makeDeduper`). The same key runs once, so a replayed event does not open two review tickets.

The model call is passed in as a function. The code never calls an LLM or the network.

## Run it

Node 20 or newer. No install step.

```sh
npm test
npm run demo
```

`npm run demo` reads `examples/outputs.jsonl`. Each line is `{"id": "...", "output": ...}`. To check your own file: `node src/cli.mjs yours.jsonl`.

On the 14 invented examples:

```
Schema-only: 10 auto, 4 reject.
With rules: 3 auto, 7 review, 4 reject.
Passed schema but sent to review by rules: 7.
```

Seven of the ten outputs that a schema check would let through are held for a person.

## What was tested

- 14 tests with `node --test`, all offline. They also run in GitHub Actions (`.github/workflows/test.yml`).
- Each rule has a test that triggers it. Schema errors, configurable thresholds, retry with backoff (the delays are checked), retry after a thrown error, no retry on `review`, and dedupe.
- The counts above are checked against the example file.

## What was not tested

- No real model. The examples are hand-written outputs, not captured from any LLM, so the numbers say nothing about how often a real model makes these mistakes.
- The rules are my guesses for an example domain. The regulated-word list is short and would miss many real products. A real list needs someone who knows the domain.
- No real queue, webhook or database. Dedupe is in memory only.
- No concurrency tests, no large inputs, no non-English text.
- No review UI. `review` is only a label.
