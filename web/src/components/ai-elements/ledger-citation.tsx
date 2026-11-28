import { useAuiState } from "@assistant-ui/react";
import { HoverCard } from "radix-ui";
import { useId, useState } from "react";
import { formatDate, formatPaise } from "../../format";

export type LedgerCitation = {
  id: string;
  label: string;
  date: string;
  amount: number;
  url: string;
};

export function ledgerCitations(parts: readonly unknown[]): LedgerCitation[] {
  const found: LedgerCitation[] = [];
  for (const part of parts) {
    if (
      !part ||
      typeof part !== "object" ||
      !("type" in part) ||
      part.type !== "tool-call" ||
      !("toolName" in part) ||
      part.toolName !== "run_query" ||
      !("result" in part)
    )
      continue;
    const result = part.result;
    if (
      !result ||
      typeof result !== "object" ||
      !("columns" in result) ||
      !("rows" in result) ||
      !Array.isArray(result.columns) ||
      !Array.isArray(result.rows)
    )
      continue;
    const columns = result.columns;
    const id = columns.indexOf("movement_id");
    const name = columns.indexOf("payee_name");
    const description = columns.indexOf("description");
    const amount = columns.indexOf("amount_paise");
    const date = columns.indexOf("date");
    if (id < 0 || (name < 0 && description < 0) || amount < 0 || date < 0)
      continue;
    for (const row of result.rows) {
      if (!Array.isArray(row)) continue;
      const label = row[name] || row[description];
      if (
        typeof row[id] !== "string" ||
        !/^mov_[\w-]+$/.test(row[id]) ||
        typeof label !== "string" ||
        typeof row[amount] !== "number" ||
        !Number.isSafeInteger(row[amount]) ||
        typeof row[date] !== "string"
      )
        continue;
      found.push({
        id: row[id],
        label,
        date: row[date],
        amount: row[amount],
        url: `https://arno.invalid/movement/${row[id]}`,
      });
    }
  }
  return found.filter(
    (item, index) => found.findIndex((other) => other.id === item.id) === index,
  );
}

/** The rows the reply cites as `[movement:<id>]`, not every row its queries read. */
export function citedLedgerCitations(parts: readonly unknown[]): LedgerCitation[] {
  const cited = new Set(
    parts.flatMap((part) =>
      part && typeof part === "object" && "type" in part && part.type === "text" &&
      "text" in part && typeof part.text === "string"
        ? Array.from(part.text.matchAll(/\[movement:(mov_[\w-]+)\]/g), (match) => match[1])
        : [],
    ),
  );
  return ledgerCitations(parts).filter((row) => cited.has(row.id));
}

export function useLedgerCitations(): LedgerCitation[] {
  return ledgerCitations(useAuiState((state) => state.message.parts));
}

export function LedgerCitationPreview({ source }: { source: LedgerCitation }) {
  const [open, setOpen] = useState(false);
  const descriptionId = useId();
  return (
    <HoverCard.Root open={open} onOpenChange={setOpen}>
      <HoverCard.Trigger asChild>
        <button
          type="button"
          aria-expanded={open}
          aria-describedby={descriptionId}
          onClick={() => setOpen(!open)}
          onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
          className="inline-flex whitespace-nowrap rounded-full bg-[var(--lime)]/10 px-1.5 align-baseline text-[0.85em] font-medium tabular-nums text-[var(--lime)] hover:bg-[var(--lime)]/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--lime)]"
        >
          {formatPaise(source.amount)}
        </button>
      </HoverCard.Trigger>
      <span id={descriptionId} className="sr-only">{source.label}, {formatDate(source.date)}</span>
      <HoverCard.Portal>
        <HoverCard.Content
          sideOffset={6}
          className="z-50 max-w-xs rounded-xl border border-white/10 bg-[var(--surface-2)] p-3 text-sm text-[var(--text)] shadow-xl"
        >
          <strong className="tabular-nums">{formatPaise(source.amount)}</strong>
          <span className="text-[var(--sub)]"> · {formatDate(source.date)}</span>
          <p className="mt-1 break-words text-xs text-[var(--sub)]">{source.label}</p>
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}
