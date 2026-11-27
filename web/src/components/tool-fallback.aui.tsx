"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Check, ChevronRight, Loader2, XCircle } from "lucide-react";
import { useScrollLock, type ToolCallMessagePartComponent, type ToolCallMessagePartStatus } from "@assistant-ui/react";
import { cn } from "@/lib/utils";
import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger } from "./collapsible-root";

const ANIMATION_MS = 200;
const MAX_RESULT_CHARS = 4000;

function formatPayload(value: unknown): string {
  if (typeof value === "string") {
    return value.length > MAX_RESULT_CHARS ? `${value.slice(0, MAX_RESULT_CHARS)}\n… (truncated)` : value;
  }
  try {
    const text = JSON.stringify(value, null, 2) ?? "";
    return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n… (truncated)` : text;
  } catch {
    return String(value);
  }
}

function parseSql(argsText: string | undefined): { sql?: string; pretty: string } | null {
  if (!argsText?.trim() || argsText.trim() === "{}") return null;
  try {
    const parsed: unknown = JSON.parse(argsText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if (typeof record.sql === "string" && record.sql.trim()) {
        return { sql: record.sql.trim(), pretty: JSON.stringify(record, null, 2) };
      }
      if (Object.keys(record).length === 0) return null;
    }
    return { pretty: JSON.stringify(parsed, null, 2) };
  } catch {
    return { pretty: argsText };
  }
}

export type ToolOutcome =
  | "running"
  | "waiting"
  | "denied"
  | "cancelled"
  | "failed"
  | "unconfirmed"
  | "complete";

function resultRecord(result: unknown): Record<string, unknown> | null {
  return result !== null && typeof result === "object" && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : null;
}

export function toolErrorMessage(result: unknown): string | null {
  const rec = resultRecord(result);
  if (!rec) return null;
  for (const key of ["error", "message"] as const) {
    const value = rec[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export function toolOutcome({
  status,
  isError,
  result,
  approval,
}: {
  status?: ToolCallMessagePartStatus;
  isError?: boolean;
  result?: unknown;
  approval?: { approved?: boolean };
}): ToolOutcome {
  if (approval?.approved === false) return "denied";
  if (status?.type === "running") return "running";
  if (status?.type === "requires-action") return "waiting";
  if (status?.type === "incomplete") {
    return status.reason === "cancelled" ? "cancelled" : "failed";
  }
  const rec = resultRecord(result);
  if (rec && (rec.status === "outcome_unknown" || rec.committed === "unknown")) {
    return "unconfirmed";
  }
  if (
    isError === true ||
    (rec !== null &&
      (rec.ok === false ||
        rec.status === "error" ||
        (typeof rec.error === "string" && rec.error.trim().length > 0)))
  ) {
    return "failed";
  }
  return "complete";
}

export function toolOutcomeMeta(outcome: ToolOutcome): string | undefined {
  switch (outcome) {
    case "running":
      return "Running…";
    case "waiting":
      return "Waiting";
    case "denied":
      return "Denied";
    case "cancelled":
      return "Stopped";
    case "unconfirmed":
      return "Unconfirmed";
    case "failed":
      return "Failed";
    case "complete":
      return undefined;
  }
}

function StatusIcon({ outcome }: { outcome: ToolOutcome }) {
  switch (outcome) {
    case "running":
      return <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--lime)] motion-reduce:animate-none" aria-hidden="true" />;
    case "waiting":
    case "unconfirmed":
      return <AlertCircle className="size-3.5 shrink-0 text-[var(--orange)]" aria-hidden="true" />;
    case "denied":
    case "cancelled":
      return <XCircle className="size-3.5 shrink-0 text-[var(--orange)]" aria-hidden="true" />;
    case "failed":
      return <AlertCircle className="size-3.5 shrink-0 text-[var(--red)]" aria-hidden="true" />;
    case "complete":
      return <Check className="size-3.5 shrink-0 text-[var(--green)]" aria-hidden="true" />;
  }
}

function ToolFallbackRoot({
  open: controlledOpen,
  onOpenChange,
  defaultOpen = false,
  className,
  children,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const lockScroll = useScrollLock(ref, ANIMATION_MS);
  const open = controlledOpen ?? uncontrolledOpen;

  const handleOpenChange = useCallback(
    (next: boolean) => {
      lockScroll();
      if (controlledOpen === undefined) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, lockScroll, onOpenChange],
  );

  return (
    <CollapsibleRoot
      ref={ref}
      open={open}
      onOpenChange={handleOpenChange}
      className={cn("my-1 overflow-hidden rounded-xl border border-white/[0.08] bg-[var(--surface)]/70 transition-colors", className)}
    >
      {children}
    </CollapsibleRoot>
  );
}

function ToolFallbackTrigger({
  toolName,
  status,
  isError,
  result,
  approval,
  meta,
}: {
  toolName: string;
  status?: ToolCallMessagePartStatus;
  isError?: boolean;
  result?: unknown;
  approval?: { approved?: boolean };
  meta?: string;
}) {
  const label = toolName.replaceAll("_", " ");
  const outcome = toolOutcome({ status, isError, result, approval });
  const badge = meta ?? toolOutcomeMeta(outcome);
  return (
    <CollapsibleTrigger className="group/trigger flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-[var(--text)] transition-colors hover:bg-white/[0.04] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--lime)]">
      <StatusIcon outcome={outcome} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge && (
        <span
          className={cn(
            "font-mono text-[11px] tabular-nums",
            outcome === "failed"
              ? "text-[var(--red)]"
              : outcome === "unconfirmed" || outcome === "waiting" || outcome === "denied" || outcome === "cancelled"
                ? "text-[var(--orange)]"
                : "text-[var(--sub)]",
          )}
        >
          {badge}
        </span>
      )}
      <ChevronRight
        className="size-3.5 shrink-0 text-[var(--sub)] transition-transform duration-150 group-data-open/trigger:rotate-90 group-data-panel-open/trigger:rotate-90 motion-reduce:transition-none"
        aria-hidden="true"
      />
    </CollapsibleTrigger>
  );
}

function ToolFallbackContent({ children }: { children: ReactNode }) {
  return (
    <CollapsibleContent className="border-t border-white/[0.06] px-3 py-2.5 text-xs">
      <div className="space-y-2">{children}</div>
    </CollapsibleContent>
  );
}

function ToolFallbackError({
  status,
  isError,
  result,
  approval,
}: {
  status?: ToolCallMessagePartStatus;
  isError?: boolean;
  result?: unknown;
  approval?: { approved?: boolean };
}) {
  const outcome = toolOutcome({ status, isError, result, approval });
  if (outcome === "cancelled") {
    return <p role="status" className="text-[var(--orange)]">Cancelled before finishing.</p>;
  }
  if (outcome === "denied") {
    return <p role="status" className="text-[var(--orange)]">Denied before running.</p>;
  }
  if (outcome === "unconfirmed") {
    return (
      <p role="status" className="text-[var(--orange)]">
        {toolErrorMessage(result) ?? "The outcome could not be confirmed."}
      </p>
    );
  }
  if (outcome === "failed") {
    return (
      <p role="status" className="text-[var(--red)]">
        {toolErrorMessage(result) ?? "This step failed."}
      </p>
    );
  }
  return null;
}

function ToolFallbackArgs({ argsText }: { argsText?: string }) {
  const parsed = parseSql(argsText);
  if (!parsed) return null;
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold text-[var(--sub)]">{parsed.sql ? "SQL" : "Input"}</p>
      <pre className="max-h-44 overflow-auto rounded-lg bg-[#0e0f0c] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text)]/90">
        {parsed.sql ?? parsed.pretty}
      </pre>
    </div>
  );
}

function ToolFallbackResult({ result }: { result: unknown }) {
  if (result === undefined) return null;
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold text-[var(--sub)]">Output</p>
      <pre className="max-h-52 overflow-auto rounded-lg bg-[#0e0f0c] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--sub)]">
        {formatPayload(result)}
      </pre>
    </div>
  );
}

const ToolFallbackImpl: ToolCallMessagePartComponent = ({ toolName, status, isError, argsText, result, approval }) => {
  const [open, setOpen] = useState(false);
  return (
    <ToolFallbackRoot open={open} onOpenChange={setOpen}>
      <ToolFallbackTrigger toolName={toolName} status={status} isError={isError} result={result} approval={approval} />
      <ToolFallbackContent>
        <ToolFallbackError status={status} isError={isError} result={result} approval={approval} />
        <ToolFallbackArgs argsText={argsText} />
        <ToolFallbackResult result={result} />
      </ToolFallbackContent>
    </ToolFallbackRoot>
  );
};

export const ToolFallback = Object.assign(ToolFallbackImpl, {
  Root: ToolFallbackRoot,
  Trigger: ToolFallbackTrigger,
  Content: ToolFallbackContent,
  Error: ToolFallbackError,
  Args: ToolFallbackArgs,
  Result: ToolFallbackResult,
});
