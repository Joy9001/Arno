# Model cost tracking

This specification owns the model-usage log and the shared daily spend cap. [`plan.md`](../plan.md)
owns the decision, and [`observability.md`](../operations/observability.md) owns Phoenix tracing,
which is separate from cost.

## Usage log

Every model response writes one row to `llm_usage` (created in the baseline): `created_at`, `role`
(free text; only `chat` and `stt` write rows today), `model`,
`input_tokens`, `output_tokens`, and `usd`. The `agent_ro` role has no grant on the table, because
spend is operational data, not ledger data. A `pg_dump` carries it like any other table.

`usage_hooks(role)` in `src/arno/agent/usage.py` is a core PydanticAI `Hooks` capability attached to
the chat agent. Its `before_model_request` hook checks the cap, and its `after_model_request` hook
records the response. The cost is the response's `usage.cost`, which PydanticAI computes from the
`genai-prices` catalog. There is no pricing module, retry-aware accounting, or per-run budget.

Speech-to-text is not an `Agent` run. `transcribe_audio` checks the cap before the request and calls
`record_usage` with the token counts and cost the endpoint reported, or zero when it reports none.
A malformed `usage` object never discards the transcript.

## Daily cap

All roles share one cap of $20 a day (`DAILY_LIMIT_USD`). The day is India time: the cap is the sum
of `usd` since the last midnight in `Asia/Kolkata`, so it resets at midnight IST.

- The check runs before each request, so the cap is a runaway brake and not an invoice limit. A
  response that crosses it still lands in the log, and the next request is refused with
  `DailyBudgetExceeded`.
- The check reads Postgres on every call and raises on failure. An unreachable database never lets
  inference run uncapped.
- Callers treat `DailyBudgetExceeded` and `UsageLimitExceeded` (`COST_STOP_ERRORS`) as a plain stop:
  chat shows a paused message, and background jobs end without a retry.

## Unpriced models

When `genai-prices` returns no cost (OpenCode-routed models, local Ollama), `record_usage` logs a
warning and records `$0` with the tokens, so those calls never count toward the cap. If a paid
model the catalog lacks becomes the default, add a per-model price override then.

Tracing is independent: Phoenix prices spans from its own catalog, so `llm_usage` stays the source
of truth for the cap ([`observability.md`](../operations/observability.md)).
