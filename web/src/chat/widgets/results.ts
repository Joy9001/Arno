import { z } from "zod";

export const queryResult = z.object({
  columns: z.array(z.string()).min(1),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))),
  truncated: z.boolean(),
});

export const scenarios = z.object({ scenarios: z.array(z.object({
  label: z.string(), tenure_months: z.number().int().positive(),
  prepayment_paise: z.number().int().safe().nonnegative(), monthly_paise: z.number().int().safe().nonnegative(),
  interest_paise: z.number().int().safe().nonnegative(), total_paise: z.number().int().safe().nonnegative(),
})).min(1).max(200) });

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

export function cardOf(result: unknown): Record<string, unknown> | null {
  return record(record(result)?.card);
}

export function hasToolWidget(toolName: string, result: unknown): boolean {
  if (toolName === "run_query") return queryResult.safeParse(result).success;
  if (toolName === "run_python") return scenarios.safeParse(record(result)?.result_json).success;
  return ["record_movement", "record_movements", "correct_movement", "update_setup", "preference", "import_document", "undo"]
    .includes(toolName) && typeof cardOf(result)?.card === "string";
}

const isSafeInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);

/**
 * Only explicit visual/comparison widgets stay inline below RunActivity; raw lookup queries
 * (e.g. schema inspection, settings, or account lists) fold inside the activity disclosure.
 */
export function hasStandaloneWidget(toolName: string, result: unknown): boolean {
  if (toolName === "run_python") {
    return scenarios.safeParse(record(result)?.result_json).success;
  }
  if (toolName !== "run_query") return false;
  const parsed = queryResult.safeParse(result);
  if (!parsed.success || parsed.data.rows.length === 0) return false;
  const { columns, rows } = parsed.data;
  const first = rows[0]!;
  const recap = columns.indexOf("recap_id");
  if (rows.length === 1 && recap >= 0 && typeof first[recap] === "string") return true;

  const label = columns.indexOf("label");
  const metric = columns.indexOf("metric_paise");
  if (rows.length === 1 && label >= 0 && metric >= 0 && typeof first[label] === "string" && isSafeInt(first[metric])) {
    return true;
  }

  const amount = columns.indexOf("amount_paise");
  const from = columns.indexOf("from_paise");
  const to = columns.indexOf("to_paise");
  if (
    label >= 0 &&
    amount >= 0 &&
    from >= 0 &&
    to >= 0 &&
    rows.every(
      (row) =>
        typeof row[label] === "string" &&
        isSafeInt(row[amount]) &&
        isSafeInt(row[from]) &&
        isSafeInt(row[to]) &&
        row[to] - row[from] === row[amount],
    )
  ) {
    return true;
  }

  if (
    label >= 0 &&
    amount >= 0 &&
    rows.every((row) => typeof row[label] === "string" && isSafeInt(row[amount]))
  ) {
    return true;
  }

  return false;
}
