import { ActivityPager } from "./ActivityPager";
import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import {
  AlertCircle,
  ChevronRight,
  CircleCheck,
  FileUp,
  MessageCircle,
  RefreshCw,
} from "lucide-react";
import { askAgent, attachAgent } from "../ask";
import { api, errorMessage } from "../api";
import { STATEMENT_ACCEPT } from "../chat/statement-attachment";
import { formatDate, formatMoment, formatPaise } from "../format";
import { goTo } from "../nav";
import { Busy } from "../Loading";
import { DeletionPreviewNote } from "./DeletionScope";
import type {
  AccountSummary,
  CategorizeState,
  ImportLine,
  ImportList,
  ImportRecord,
} from "../types";
import { useApi } from "../useApi";
import "./Activity.css";

const LINE_PAGE_SIZE = 10;
const HISTORY_PAGE_SIZE = 25;

type ImportHistoryPage = ImportList & { next_cursor: string | null };
type ImportHistoryState = { cursor: string | null; page: ImportHistoryPage };

const LINE_STATE_LABEL: Record<string, string> = {
  new: "New",
  certain: "Matched",
  ambiguous: "Ambiguous",
  merged: "Merged",
  ignored: "Ignored",
};

const LINE_FILTERS = [
  { id: "all", label: "All lines" },
  { id: "decision", label: "Needs a decision" },
  { id: "new", label: "New" },
  { id: "matched", label: "Matched" },
  { id: "ignored", label: "Ignored" },
];

function StatusBadge({ status }: { status: ImportRecord["status"] }) {
  const tone =
    status === "committed"
      ? "good"
      : ["review", "parsing", "needs_password", "needs_input"].includes(status)
        ? "warn"
        : status === "failed" || status === "not_a_statement"
          ? "danger"
          : "muted";
  const label = status === "parsing" ? "Ready" : status.replaceAll("_", " ");
  return (
    <span className={`badge ${tone}`}>
      {label.charAt(0).toUpperCase() + label.slice(1)}
    </span>
  );
}

function needsDecision(line: ImportLine): boolean {
  return (
    line.credit_decision_required ||
    line.match_state === "ambiguous" ||
    Boolean(line.suggested_transfer_account_id && !line.transfer_confirmed)
  );
}

function lineMatchesFilter(line: ImportLine, filter: string): boolean {
  if (filter === "decision") return needsDecision(line);
  if (filter === "matched") {
    return line.match_state === "certain" || line.match_state === "merged";
  }
  if (filter === "all") return true;
  return line.match_state === filter;
}

function scrollToDetail(element: HTMLElement | null) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.setTimeout(() => {
    element?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, 60);
}

function Pager({
  page,
  pageCount,
  first,
  last,
  total,
  noun,
  onPage,
  compact = false,
}: {
  page: number;
  pageCount: number;
  first: number;
  last: number;
  total: number;
  noun: "line" | "row";
  onPage: (page: number) => void;
  compact?: boolean;
}) {
  const count = total === 1 ? "1 " + noun : `${total} ${noun}s`;
  return <ActivityPager label={`${noun}s pages`} compact={compact}
    info={<>{total > 1 ? `${first}–${last} of ${count}` : count} · page {page + 1} of {pageCount}</>}
    previousDisabled={page === 0} nextDisabled={page >= pageCount - 1}
    onPrevious={() => onPage(page - 1)} onNext={() => onPage(page + 1)} />;
}

function LineTable({ detail, initiallyOpen }: { detail: ImportRecord; initiallyOpen: boolean }) {
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(0);
  const lines = detail.lines.filter((line) => lineMatchesFilter(line, filter));
  const pageCount = Math.max(1, Math.ceil(lines.length / LINE_PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const firstIndex = safePage * LINE_PAGE_SIZE;
  const rows = lines.slice(firstIndex, firstIndex + LINE_PAGE_SIZE);

  return (
    <details className="act-statement-lines" open={initiallyOpen}>
      <summary>
        <ChevronRight size={15} aria-hidden="true" />
        Statement lines
      </summary>
      <div className="act-lines-controls act-top-gap">
        <label>
          Show
          <select
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setPage(0);
            }}
          >
            {LINE_FILTERS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {rows.length === 0 ? (
        <div className="act-empty act-top-gap">
          <p>No statement lines match this filter.</p>
          <button type="button" className="ghost small" onClick={() => setFilter("all")}>
            Show all lines
          </button>
        </div>
      ) : (
        <>
          <div
            className="table-wrap act-line-scroll act-top-gap"
            role="region"
            aria-label="Statement lines, scroll horizontally for all columns"
            tabIndex={0}
          >
            <table>
              <caption className="sr-only">
                Statement lines, {firstIndex + 1} to {firstIndex + rows.length} of {lines.length}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Narration</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Balance</th>
                  <th scope="col">Match</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((line) => (
                  <tr key={line.id}>
                    <td>
                      {formatDate(line.date)}
                      {line.ledger_date && (
                        <>
                          <br />
                          <span className="fine">
                            this date replaces your logged {formatDate(line.ledger_date)}
                          </span>
                        </>
                      )}
                    </td>
                    <td className="narration act-line-narration">{line.description}</td>
                    <td className={line.amount_paise < 0 ? "negative" : ""}>
                      {formatPaise(line.amount_paise)}
                    </td>
                    <td>{line.balance_paise === null ? "—" : formatPaise(line.balance_paise)}</td>
                    <td>
                      <span className="act-line-state">
                        <span
                          className={`badge ${
                            line.match_state === "ambiguous" ? "danger" : "muted"
                          }`}
                        >
                          {LINE_STATE_LABEL[line.match_state] ?? line.match_state}
                        </span>
                        {line.suggested_transfer_account_id && (
                          <span className="fine">
                            {line.transfer_confirmed ? "Confirmed" : "Needs confirmation"}
                          </span>
                        )}
                        {line.credit_decision_required && (
                          <span className="fine">Needs classification</span>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            page={safePage}
            pageCount={pageCount}
            first={firstIndex + 1}
            last={firstIndex + rows.length}
            total={lines.length}
            noun="line"
            onPage={setPage}
            compact
          />
        </>
      )}
    </details>
  );
}

function useLineResolution(detail: ImportRecord, onResolved: (next: ImportRecord) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function resolve(lineId: string, body: object) {
    setBusy(lineId);
    setError(null);
    try {
      const next = await api<ImportRecord>(`/api/imports/${detail.import_id}/lines/${lineId}`, {
        method: "PATCH", body: JSON.stringify(body),
      });
      onResolved(next);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }
  return { busy, error, resolve };
}

function AmbiguousRows({
  detail,
  onResolved,
}: {
  detail: ImportRecord;
  onResolved: (next: ImportRecord) => void;
}) {
  const [choice, setChoice] = useState<Record<string, string>>({});
  const { busy, error, resolve } = useLineResolution(detail, onResolved);
  const ambiguous = detail.lines.filter((line) => line.match_state === "ambiguous");
  if (ambiguous.length === 0) return null;

  function answer(lineId: string, resolution: "new" | "ignore" | "merge") {
    return resolve(lineId, { resolution, movement_id: resolution === "merge" ? choice[lineId] : null });
  }

  return (
    <section className="subcard">
      <div className="section-head">
        <h3>Ambiguous lines</h3>
        <span className="fine">
          {ambiguous.length} {ambiguous.length === 1 ? "line" : "lines"}
        </span>
      </div>
      <p className="muted">
        A logged row may be one of these. Pick the logged movement to merge, keep the line as a
        new row, or ignore it.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {ambiguous.map((line) => (
        <div key={line.id} className="ambiguous" aria-busy={busy === line.id}>
          <div>
            <strong>{formatPaise(line.amount_paise)}</strong> on {formatDate(line.date)}
            <p className="fine">{line.description}</p>
          </div>
          <select
            aria-label={`Match for ${formatPaise(line.amount_paise)} on ${formatDate(line.date)}`}
            value={choice[line.id] ?? ""}
            disabled={busy === line.id}
            onChange={(event) =>
              setChoice((current) => ({ ...current, [line.id]: event.target.value }))
            }
          >
            <option value="">Choose a logged row</option>
            {line.candidates.map((candidate) => (
              <option key={candidate.movement_id} value={candidate.movement_id}>
                {candidate.date} · {formatPaise(candidate.amount_paise)} · {candidate.description}
              </option>
            ))}
          </select>
          <div className="row-actions">
            <button
              type="button"
              disabled={busy !== null || !choice[line.id]}
              onClick={() => void answer(line.id, "merge")}
            >
              {busy === line.id ? (
                <>
                  <Busy />
                  Saving…
                </>
              ) : (
                "Merge"
              )}
            </button>
            <button
              type="button"
              className="ghost"
              disabled={busy !== null}
              onClick={() => void answer(line.id, "new")}
            >
              Keep as new
            </button>
            <button
              type="button"
              className="ghost"
              disabled={busy !== null}
              onClick={() => void answer(line.id, "ignore")}
            >
              Ignore
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

function CreditClassifyRows({
  detail,
  accounts,
  onResolved,
}: {
  detail: ImportRecord;
  accounts: AccountSummary["accounts"];
  onResolved: (next: ImportRecord) => void;
}) {
  const [kind, setKind] = useState<Record<string, string>>({});
  const [source, setSource] = useState<Record<string, string>>({});
  const { busy, error, resolve } = useLineResolution(detail, onResolved);
  const pending = detail.lines.filter((line) => line.credit_decision_required);
  if (pending.length === 0) return null;
  const funding = accounts.filter(
    (account) =>
      ["bank", "cash", "wallet"].includes(account.kind) && account.id !== detail.account?.id,
  );

  function classify(lineId: string) {
    return resolve(lineId, { resolution: "classify_credit", credit_kind: kind[lineId], source_account_id: kind[lineId] === "transfer" ? source[lineId] : null });
  }

  return (
    <section className="subcard">
      <div className="section-head">
        <h3>Card credits</h3>
        <span className="fine">
          {pending.length} {pending.length === 1 ? "line" : "lines"}
        </span>
      </div>
      <p className="muted">
        A credit on this card is not income by default. Say whether it is a merchant refund, a
        repayment from one of your accounts, or genuinely other income.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {pending.map((line) => (
        <div key={line.id} className="ambiguous" aria-busy={busy === line.id}>
          <div>
            <strong>{formatPaise(line.amount_paise)}</strong> on {formatDate(line.date)}
            <p className="fine">{line.description}</p>
          </div>
          <div className="row-actions">
            <select
              aria-label={`What is the credit on ${formatDate(line.date)}?`}
              value={kind[line.id] ?? ""}
              disabled={busy === line.id}
              onChange={(event) =>
                setKind((current) => ({ ...current, [line.id]: event.target.value }))
              }
            >
              <option value="">Choose what this credit is</option>
              <option value="refund">Merchant refund</option>
              <option value="transfer">Card repayment from my account</option>
              <option value="income">Other income</option>
            </select>
            {kind[line.id] === "transfer" && (
              <select
                aria-label={`Account that paid the card on ${formatDate(line.date)}`}
                value={source[line.id] ?? ""}
                disabled={busy === line.id}
                onChange={(event) =>
                  setSource((current) => ({ ...current, [line.id]: event.target.value }))
                }
              >
                <option value="">Account that paid</option>
                {funding.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
              </select>
            )}
            {kind[line.id] === "transfer" && funding.length === 0 && (
              <span className="fine">Add a bank, cash, or wallet account first.</span>
            )}
            <button
              type="button"
              disabled={
                busy !== null ||
                !kind[line.id] ||
                (kind[line.id] === "transfer" && !source[line.id])
              }
              onClick={() => void classify(line.id)}
            >
              {busy === line.id ? (
                <>
                  <Busy />
                  Saving…
                </>
              ) : (
                "Save choice"
              )}
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

function TransferRows({
  detail,
  accountNames,
  onResolved,
}: {
  detail: ImportRecord;
  accountNames: Map<string, string>;
  onResolved: (next: ImportRecord) => void;
}) {
  const { busy, error, resolve } = useLineResolution(detail, onResolved);
  const pending = detail.lines.filter(
    (line) => line.suggested_transfer_account_id && !line.transfer_confirmed,
  );
  if (pending.length === 0) return null;


  return (
    <section className="subcard">
      <div className="section-head">
        <h3>Payments to your own accounts</h3>
        <span className="fine">
          {pending.length} {pending.length === 1 ? "line" : "lines"}
        </span>
      </div>
      <p className="muted">
        The agent thinks these lines move money between your accounts. Confirm each one, or keep
        it as spending.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {pending.map((line) => (
        <div key={line.id} className="ambiguous" aria-busy={busy === line.id}>
          <div>
            <strong>{formatPaise(line.amount_paise)}</strong> on {formatDate(line.date)}
            <p className="fine">
              {line.description} →{" "}
              {accountNames.get(line.suggested_transfer_account_id!) ?? "another account"}
            </p>
          </div>
          <div className="row-actions">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void resolve(line.id, { resolution: "confirm_transfer" })}
            >
              {busy === line.id ? (
                <>
                  <Busy />
                  Saving…
                </>
              ) : (
                "Confirm transfer"
              )}
            </button>
            <button
              type="button"
              className="ghost"
              disabled={busy !== null}
              onClick={() => void resolve(line.id, { resolution: "reject_transfer" })}
            >
              Not a transfer
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

function OpeningBalance({
  detail,
  onSaved,
}: {
  detail: ImportRecord;
  onSaved: (next: ImportRecord) => void;
}) {
  const card = detail.account?.kind === "card";
  const savedOpening = detail.opening_source === "manual" ? detail.opening_paise : null;
  // This card shows only while the opening is unresolved, so a saved opening here did not balance.
  const balanced = detail.check === "VERIFIED";
  const reason = balanced ? null : detail.reason?.replace(/\.$/, "");
  const openingNotice =
    savedOpening !== null && !balanced
      ? `Opening saved, but the statement does not balance with it: ${reason ?? "the checks did not pass"}.`
      : [savedOpening !== null && "Opening saved.", reason && `${reason}.`].filter(Boolean).join(" ");
  const [value, setValue] = useState(() =>
    savedOpening === null ? "" : ((card ? -savedOpening : savedOpening) / 100).toFixed(2),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openingHelpId = useId();

  async function save() {
    const parsed = openingToPaise(value);
    if ("error" in parsed) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await api<ImportRecord>(`/api/imports/${detail.import_id}/opening`, {
        method: "POST",
        body: JSON.stringify({ opening_paise: parsed.paise }),
      });
      onSaved(next);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="subcard">
      <div className="section-head">
        <h3>{card ? "Opening amount owed" : "Opening balance"}</h3>
        <span className="fine">one answer</span>
      </div>
      <p className="muted" id={openingHelpId}>
        {detail.check === "VERIFIED" &&
          "The extracted figures balance. The opening amount still needs confirmation. "}
        {card
          ? "Enter the amount the card owed at the start of the period as a positive number, " +
            "or with a minus sign if the card was in credit."
          : "Enter the account's balance at the start of the period."}
      </p>
      <p className={!openingNotice ? "sr-only" : balanced ? "notice" : "error"} role="status">
        {openingNotice}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row-actions">
        <label>
          {card ? "Amount owed (₹)" : "Opening balance (₹)"}
          <input
            aria-describedby={openingHelpId}
            inputMode="decimal"
            autoComplete="off"
            value={value}
            disabled={busy}
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
          />
        </label>
        <button type="button" disabled={busy || !value.trim()} onClick={() => void save()}>
          {busy ? (
            <>
              <Busy />
              Saving…
            </>
          ) : (
            "Save opening"
          )}
        </button>
      </div>
    </section>
  );
}

/** The route takes integer paise; rupees are converted here exactly once. */
function openingToPaise(raw: string): { paise: number } | { error: string } {
  // A minus pasted from a statement PDF or typed on some keyboards is U+2212 or a dash, not "-".
  const value = raw.replaceAll(",", "").replace(/[‐-―−﹣－]/g, "-").replace(/\s+/g, "");
  const parts = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!parts) {
    return { error: "Enter rupees with up to two decimals, for example 4,450 or 4450.50." };
  }
  const whole = Number(parts[2]);
  const paise = whole * 100 + Number((parts[3] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(paise)) return { error: "That amount is too large." };
  return { paise: parts[1] ? -paise : paise };
}

function LoggedElsewhere({
  rows,
}: {
  rows: NonNullable<NonNullable<ImportRecord["review"]>["logged_not_on_statement"]>;
}) {
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / 10));
  const safePage = Math.min(page, pageCount - 1);
  const visible = rows.slice(safePage * 10, safePage * 10 + 10);
  return (
    <section className="subcard">
      <div className="section-head">
        <h3>Logged but not on the statement</h3>
        <span className="fine">{rows.length} rows</span>
      </div>
      <ul className="plain-list">
        {visible.map((row) => (
          <li key={row.movement_id}>
            <span>{formatDate(row.date)}</span>
            <span>{row.description}</span>
            <strong>{formatPaise(row.amount_paise)}</strong>
          </li>
        ))}
      </ul>
      {rows.length > 10 && (
        <Pager
          page={safePage}
          pageCount={pageCount}
          first={safePage * 10 + 1}
          last={safePage * 10 + visible.length}
          total={rows.length}
          noun="row"
          onPage={setPage}
          compact
        />
      )}
    </section>
  );
}

function HistorySkeleton() {
  return (
    <div className="act-history" aria-busy="true" aria-label="Loading imports">
      {[0, 1, 2].map((row) => (
        <div key={row} className="sk act-history-skel" />
      ))}
      <span className="sr-only">Loading imports…</span>
    </div>
  );
}

/** A failed parse's recovery: run the stored file again, or say to upload it again. */
export function ParseRecovery({
  detail,
  busy = null,
  error = null,
  onRetry,
}: {
  detail: ImportRecord;
  busy?: string | null;
  error?: string | null;
  onRetry?: () => void;
}) {
  if (detail.status !== "failed") return null;
  if (!detail.can_retry_parse) {
    return (
      <p className="fine act-decision-note">
        The stored statement file is gone, so this import can’t be retried. Upload it again.
      </p>
    );
  }
  return (
    <>
      <div className="row-actions">
        <button type="button" disabled={busy !== null} onClick={onRetry}>
          {busy === "retry" ? (
            <>
              <Busy />
              Retrying…
            </>
          ) : (
            "Retry parse"
          )}
        </button>
      </div>
      {error && (
        <p className="fine act-decision-note" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** "120 labeled · 14 need a category". */
function categorizeSummary(labeled: number, uncategorized: number, failedPayees = 0): string {
  const need = uncategorized === 1 ? "1 needs a category" : `${uncategorized} need a category`;
  const unanswered = failedPayees > 0 ? ` · ${failedPayees} got no answer` : "";
  return `${labeled} labeled · ${need}${unanswered}`;
}

/** A backend error, cut to fit a line of UI. */
function shortError(message: string | null, limit = 140): string {
  const text = message?.trim();
  if (!text) return "Something went wrong.";
  return text.length > limit ? `${text.slice(0, limit - 3)}…` : text;
}

/** What categorization did for a committed import, with a chat hand-off when needed. */
export function CategorizeStatus({
  importId,
  state,
}: {
  importId: string;
  state: CategorizeState;
}) {
  if (state.state === "failed") {
    return (
      <div className="act-poll act-categorize" data-tone="danger" role="alert">
        <AlertCircle size={16} strokeWidth={1.8} aria-hidden="true" />
        <span className="act-categorize-text">Categorizing stopped. {shortError(state.error)}</span>
        <button
          type="button"
          className="ghost small"
          onClick={() =>
            askAgent(`Please categorize committed import ${importId}.`, { send: true })
          }
        >
          Categorize in chat
        </button>
      </div>
    );
  }

  if (state.state === "done" || state.state === "partial") {
    const uncategorized = state.uncategorized ?? 0;
    const failedPayees = state.failed_payees ?? 0;
    return (
      <div className="act-poll act-categorize" data-tone="good" role="status">
        <CircleCheck size={16} strokeWidth={1.8} aria-hidden="true" />
        <span className="act-categorize-text">
          {categorizeSummary(state.labeled ?? 0, uncategorized, failedPayees)}
          {state.state === "partial" && failedPayees > 0 && (
            <span className="fine">
              {failedPayees} {failedPayees === 1 ? "payee" : "payees"} got no answer and stay
              uncategorized.
            </span>
          )}
        </span>
        {uncategorized > 0 && (
          <button type="button" className="ghost small" onClick={() => goTo("activity", "ledger")}>
            Review
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="act-poll act-categorize" role="status">
      <span className="act-categorize-text">Transactions are ready to categorize.</span>
      <button
        type="button"
        className="ghost small"
        onClick={() =>
          askAgent(`Please categorize committed import ${importId}.`, { send: true })
        }
      >
        Categorize in chat
      </button>
    </div>
  );
}

export function ImportsPanel({
  importId,
  onImportId,
  reviewOnly = false,
}: {
  importId?: string | null;
  onImportId?: (importId: string) => void;
  reviewOnly?: boolean;
}) {
  const [historyCursors, setHistoryCursors] = useState<(string | null)[]>([null]);
  const [history, setHistory] = useState<ImportHistoryState | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [historySettled, setHistorySettled] = useState<string | null>(null);
  const historyRequest = useRef(0);
  const historyCursor = historyCursors[historyCursors.length - 1];
  const historyPage = historyCursors.length - 1;
  const historyKey = `${historyCursor ?? "newest"}|${historyVersion}`;
  const historyLoading = historySettled !== historyKey;
  // Old data is only shown while refreshing the same page, never for a different one.
  const currentHistory = history?.cursor === historyCursor ? history.page : null;
  const reloadList = useCallback(() => setHistoryVersion((value) => value + 1), []);

  useEffect(() => {
    if (reviewOnly) return;
    let active = true;
    const seq = historyRequest.current + 1;
    historyRequest.current = seq;
    const query = historyCursor ? `&cursor=${encodeURIComponent(historyCursor)}` : "";
    api<ImportHistoryPage>(`/api/import-history?limit=${HISTORY_PAGE_SIZE}${query}`)
      .then((page) => {
        if (!active || seq !== historyRequest.current) return;
        setHistory({ cursor: historyCursor, page });
        setHistoryError(null);
      })
      .catch((caught: unknown) => {
        if (!active || seq !== historyRequest.current) return;
        setHistoryError(errorMessage(caught));
      })
      .finally(() => {
        if (active && seq === historyRequest.current) setHistorySettled(historyKey);
      });
    return () => {
      active = false;
    };
  }, [historyCursor, historyKey, reviewOnly]);

  const accounts = useApi<AccountSummary>("/api/accounts");
  const accountNames = new Map(
    (accounts.data?.accounts ?? []).map((account) => [account.id, account.name]),
  );
  const [selected, setSelected] = useState<ImportRecord | null>(null);
  const [password, setPassword] = useState("");
  // A non-zero closing difference is booked only after the user confirms this dialog.
  const [adjustmentOpen, setAdjustmentOpen] = useState(false);
  // Purging the stored statement file is confirmed in its own dialog, with the scope shown.
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);
  const [deepLinkRetry, setDeepLinkRetry] = useState(0);
  const detailRef = useRef<HTMLElement | null>(null);
  const detailHeadingId = useId();
  // A poll that started before a write must not overwrite the write's newer payload.
  const writeSeq = useRef(0);
  const loadedImport = useRef<string | null>(null);

  const selectedLines = selected?.lines ?? [];
  const pendingTransferCount = selectedLines.filter(
    (line) => line.suggested_transfer_account_id && !line.transfer_confirmed,
  ).length;
  const pendingCreditCount = selectedLines.filter(
    (line) => line.credit_decision_required,
  ).length;
  const ambiguousCount =
    selected?.counts?.ambiguous ??
    selectedLines.filter((line) => line.match_state === "ambiguous").length;
  const decisions = ambiguousCount + pendingTransferCount + pendingCreditCount;
  const closingAdjustment = selected?.closing_adjustment_paise ?? 0;
  const openingAdjustment = selected?.opening_adjustment_paise ?? 0;
  const counterpartyWarnings = selected?.counterparty_warnings ?? [];
  // A stated balance the statement disagrees with is the same confirmation as a closing
  // adjustment: the statement wins, but only the user's yes may replace their own figure.
  const statedBalanceReason = selected?.stated_balance_reason ?? null;
  const needsConfirmation =
    closingAdjustment !== 0 ||
    openingAdjustment !== 0 ||
    statedBalanceReason !== null ||
    counterpartyWarnings.length > 0;
  const refreshSelected = useCallback(async () => {
    const id = selected?.import_id;
    if (!id) return;
    const seq = writeSeq.current;
    try {
      const next = await api<ImportRecord>(`/api/imports/${id}`);
      if (writeSeq.current !== seq) return;
      setSelected(next);
      if (next.status !== "parsing") reloadList();
    } catch (caught) {
      if (writeSeq.current !== seq) return;
      setError(errorMessage(caught));
    }
  }, [selected?.import_id, reloadList]);

  async function openImport(importId: string) {
    writeSeq.current += 1;
    const seq = writeSeq.current;
    setOpening(importId);
    setError(null);
    setPollError(null);
    setPassword("");
    setAdjustmentOpen(false);
    setPurgeOpen(false);
    setRetryError(null);
    try {
      const next = await api<ImportRecord>(`/api/imports/${encodeURIComponent(importId)}`);
      if (seq !== writeSeq.current) return;
      setSelected(next);
      loadedImport.current = importId;
      setDeepLinkError(null);
      if (!reviewOnly) scrollToDetail(detailRef.current);
      onImportId?.(importId);
    } catch (caught) {
      if (seq === writeSeq.current) setError(errorMessage(caught));
    } finally {
      if (seq === writeSeq.current) setOpening(null);
    }
  }

  // A deep link bypasses the history page entirely: it fetches the exact import, and a
  // missing or failed id clears the detail rather than silently selecting another one.
  useEffect(() => {
    if (!importId || loadedImport.current === importId) return;
    let active = true;
    const seq = writeSeq.current + 1;
    writeSeq.current = seq;
    setOpening(importId);
    setError(null);
    setPollError(null);
    setDeepLinkError(null);
    setPassword("");
    setAdjustmentOpen(false);
    setPurgeOpen(false);
    setRetryError(null);
    loadedImport.current = null;
    setSelected(null);
    api<ImportRecord>(`/api/imports/${encodeURIComponent(importId)}`)
      .then((next) => {
        if (!active || seq !== writeSeq.current) return;
        loadedImport.current = importId;
        setSelected(next);
        if (!reviewOnly) scrollToDetail(detailRef.current);
      })
      .catch((caught: unknown) => {
        if (!active || seq !== writeSeq.current) return;
        loadedImport.current = null;
        setSelected(null);
        setDeepLinkError(errorMessage(caught));
        if (!reviewOnly) scrollToDetail(detailRef.current);
      })
      .finally(() => {
        if (active && seq === writeSeq.current) setOpening(null);
      });
    return () => {
      active = false;
    };
  }, [importId, deepLinkRetry, reviewOnly]);

  async function act(path: string, body?: unknown) {
    if (!selected) return;
    writeSeq.current += 1;
    setBusy(path);
    setError(null);
    try {
      const next = await api<ImportRecord>(`/api/imports/${selected.import_id}/${path}`, {
        method: "POST",
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      setSelected(next);
      setPassword("");
      setPollError(null);
      reloadList();
      if (path === "password" && next.status === "parsing") {
        askAgent(
          `Unlocked ${next.attachment?.filename ?? "the statement"} (${next.import_id}). Please continue importing it.`,
          { send: true },
        );
      } else if (path === "commit" && next.status === "committed" && reviewOnly) {
        askAgent(
          `Committed import ${next.import_id}. Please categorize the transactions and continue.`,
          { send: true },
        );
      }
    } catch (caught) {
      setError(errorMessage(caught));
      // A refused commit states the amount it would book now: show it before it can be answered.
      if (path === "commit") void refreshSelected();
    } finally {
      setBusy(null);
    }
  }

  function applySelected(next: ImportRecord) {
    writeSeq.current += 1;
    setSelected(next);
    reloadList();
  }

  async function retryParse() {
    if (!selected || busy !== null) return;
    writeSeq.current += 1;
    setBusy("retry");
    setError(null);
    setRetryError(null);
    try {
      const next = await api<ImportRecord>(`/api/imports/${selected.import_id}/retry`, {
        method: "POST",
      });
      setSelected(next);
      reloadList();
      askAgent(
        `Please retry importing ${selected.import_id} (${selected.attachment?.filename ?? "statement"}).`,
        { send: true },
      );
    } catch (caught) {
      // A 409 states why the file cannot be read again right now.
      setRetryError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  async function purgeStatementFile() {
    const attachmentId = selected?.attachment?.id;
    if (!attachmentId) return;
    writeSeq.current += 1;
    setBusy("purge");
    setError(null);
    try {
      await api(`/api/attachments/${encodeURIComponent(attachmentId)}`, { method: "DELETE" });
      setPurgeOpen(false);
      await refreshSelected();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  const blockers: string[] = [];
  if (ambiguousCount > 0) {
    blockers.push(
      `${ambiguousCount} ambiguous ${ambiguousCount === 1 ? "line" : "lines"}`,
    );
  }
  if (pendingTransferCount > 0) {
    blockers.push(
      `${pendingTransferCount} unconfirmed ${
        pendingTransferCount === 1 ? "transfer" : "transfers"
      }`,
    );
  }
  if (pendingCreditCount > 0) {
    blockers.push(
      `${pendingCreditCount} unclassified card ${
        pendingCreditCount === 1 ? "credit" : "credits"
      }`,
    );
  }
  if (selected?.opening_required) {
    blockers.push(
      selected.account?.kind === "card" ? "the opening amount owed" : "the opening balance",
    );
  }

  const period = selected?.period;
  const periodLabel = period?.start && period.end
    ? `${formatDate(period.start)} – ${formatDate(period.end)}`
    : null;
  const filename = selected?.attachment?.filename;
  const accountName = selected?.account?.name ?? "Unassigned";
  const reviewDecisions = selected?.status === "review" ? decisions : 0;
  const Review = reviewOnly ? "details" : Fragment;

  return (
    <section className="panel act-imports">
      {!reviewOnly && <header className="panel-head">
        <div>
          <h2>Imports</h2>
          <p className="muted">
            Bring your statements together. Review the rows and resolve uncertain matches before
            committing anything to your ledger.
          </p>
        </div>
        <button
          type="button"
          className="ghost"
          onClick={reloadList}
          disabled={historyLoading}
          aria-busy={historyLoading}
        >
          {historyLoading ? (
            <>
              <Busy />
              Refreshing…
            </>
          ) : (
            <>
              <RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />
              Refresh
            </>
          )}
        </button>
      </header>}

      {error && (
        <div className="act-error" role="alert">
          <AlertCircle size={18} strokeWidth={1.8} aria-hidden="true" />
          <div>
            <strong>That action didn’t finish.</strong>
            <p className="fine">{error}</p>
          </div>
          <button type="button" className="ghost small" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {!reviewOnly && <section className="subcard act-upload">
        <FileUp size={36} strokeWidth={1.6} aria-hidden="true" />
        <div className="section-head">
          <h3>Bring in a statement</h3>
          <span className="fine">PDF, spreadsheet, CSV, or text · 25 MB</span>
        </div>
        <div className="act-upload-fields">
          <label>
            Statements
            <input
              type="file"
              multiple
              accept={STATEMENT_ACCEPT}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.length) attachAgent(files, { send: true });
              }}
            />
          </label>
        </div>
        <p className="fine">
          Choosing files opens chat and starts importing them.
        </p>
      </section>}

      <div className="imports-layout" style={reviewOnly ? { display: "block" } : undefined}>
        {!reviewOnly && <section className="subcard imports-history" aria-labelledby="import-history-heading">
          <div className="section-head">
            <h3 id="import-history-heading">Recent imports</h3>
            {currentHistory && (
              <span className="fine">
                Page {historyPage + 1} · {currentHistory.items.length}{" "}
                {currentHistory.items.length === 1 ? "import" : "imports"}
              </span>
            )}
          </div>
          {historyLoading && currentHistory && (
            <span className="act-busy" role="status">
              <Busy />
              Refreshing the list…
            </span>
          )}
          {historyError && (
            <div className="act-error" role="alert">
              <AlertCircle size={18} strokeWidth={1.8} aria-hidden="true" />
              <div>
                <strong>The import list couldn’t refresh.</strong>
                <p className="fine">{historyError}</p>
                {currentHistory && (
                  <p className="fine">The list below is the last successful read.</p>
                )}
              </div>
              <button type="button" className="ghost small" onClick={reloadList}>
                Retry
              </button>
            </div>
          )}
          {historyLoading && !currentHistory && <HistorySkeleton />}
          {!historyLoading && currentHistory?.items.length === 0 && (
            <p className="compact-empty">
              No imports yet. Upload a statement above to start a review.
            </p>
          )}
          {currentHistory && currentHistory.items.length > 0 && (
            <ul className="act-history">
              {currentHistory.items.map((item) => {
                const toReview =
                  item.status === "review" ? (item.counts?.ambiguous ?? 0) : 0;
                return (
                  <li key={item.import_id}>
                    <button
                      type="button"
                      className="act-import-item"
                      aria-current={selected?.import_id === item.import_id}
                      aria-busy={opening === item.import_id}
                      disabled={opening !== null}
                      onClick={() => void openImport(item.import_id)}
                    >
                      <span className="act-import-main">
                        <strong>
                          {item.account ?? item.filename ?? "Unassigned statement"}
                        </strong>
                        <span className="act-import-meta">
                          <span>
                            {item.period?.start
                              ? `${formatDate(item.period.start)} – ${formatDate(item.period.end)}`
                              : formatMoment(item.created_at)}
                          </span>
                          {item.filename && <span>{item.filename}</span>}
                          {toReview > 0 && (
                            <span>
                              {toReview} {toReview === 1 ? "line needs" : "lines need"} a decision
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="act-import-side">
                        {opening === item.import_id ? (
                          <span className="act-busy">
                            <Busy />
                            Opening…
                          </span>
                        ) : (
                          <StatusBadge status={item.status} />
                        )}
                        {item.check && <span className="fine">{item.check}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {(historyPage > 0 || currentHistory?.next_cursor) && (
            <ActivityPager label="Import history pages" info={`Page ${historyPage + 1}`}
              previousDisabled={historyPage === 0 || historyLoading}
              nextDisabled={historyLoading || !currentHistory?.next_cursor}
              onPrevious={() => setHistoryCursors((cursors) => cursors.slice(0, -1))}
              onNext={() => {
                const next = currentHistory?.next_cursor;
                if (next) setHistoryCursors((cursors) => [...cursors, next]);
              }} />
          )}
        </section>}

        <article
          className="subcard imports-detail"
          data-inline-review={reviewOnly || undefined}
          ref={detailRef}
          aria-labelledby={selected ? detailHeadingId : undefined}
          aria-busy={busy !== null}
        >
          {deepLinkError && !selected && (
            <div className="act-error" role="alert">
              <AlertCircle size={18} strokeWidth={1.8} aria-hidden="true" />
              <div>
                <strong>That import could not be opened.</strong>
                <p className="fine">{deepLinkError}</p>
                <p className="fine">
                  It may have been removed, or the link may be incomplete. No other import was
                  selected.
                </p>
              </div>
              <button
                type="button"
                className="ghost small"
                onClick={() => setDeepLinkRetry((value) => value + 1)}
              >
                <RefreshCw size={14} aria-hidden="true" />
                Retry
              </button>
            </div>
          )}
          {!selected && opening && (
            <div className="act-detail-placeholder" aria-busy="true" aria-label="Loading import">
              <div className="sk sk-heading" />
              <div className="sk sk-line wide" />
              <div className="sk sk-line short" />
              <span className="sr-only">Loading the import…</span>
            </div>
          )}
          {!selected && !opening && !deepLinkError && (
            <p className="empty-state">
              Choose an import to review it, or upload a new statement above.
            </p>
          )}
          {selected && (
            <Review>
              {reviewOnly && (
                <summary className="act-statement-summary">
                  <ChevronRight size={16} aria-hidden="true" />
                  <span className="act-statement-heading">
                    <strong id={detailHeadingId}>
                      {periodLabel ?? filename ?? "Statement review"}
                    </strong>
                    <StatusBadge status={selected.status} />
                    <span className="fine">
                      {accountName}
                      {periodLabel && filename ? ` · ${filename}` : ""}
                    </span>
                    {(selected.opening_required || reviewDecisions > 0) && (
                      <span className="act-statement-decisions">
                        {selected.opening_required && (
                          <span>
                            {selected.opening_source === "manual" ? "Check saved opening" : "Opening amount needed"}
                          </span>
                        )}
                        {reviewDecisions > 0 && (
                          <span>{reviewDecisions} {reviewDecisions === 1 ? "line decision" : "line decisions"}</span>
                        )}
                      </span>
                    )}
                  </span>
                </summary>
              )}
              <div className="act-detail-head">
                {!reviewOnly && (
                  <div>
                    <h3 id={detailHeadingId}>
                      {accountName} <StatusBadge status={selected.status} />
                    </h3>
                    <p className="fine">
                      {filename ?? "statement"} ·{" "}
                      {period?.start
                        ? `${formatDate(period.start)} to ${formatDate(period.end)}`
                        : "period unknown"}
                      {selected.check ? ` · ${selected.check}` : ""}
                    </p>
                    {reviewDecisions > 0 && (
                      <p className="act-decision-note">
                        <span className="badge warn">
                          {reviewDecisions} {reviewDecisions === 1 ? "decision" : "decisions"} left
                        </span>
                      </p>
                    )}
                  </div>
                )}
                <div className="act-detail-actions">
                  <button
                    type="button"
                    className="ask-link"
                    onClick={() => askAgent(`Explain import ${selected.import_id}.`)}
                  >
                    <MessageCircle size={13} aria-hidden="true" />
                    Ask
                  </button>
                  {selected.status === "committed" && (
                    <button
                      type="button"
                      className="ghost"
                      disabled={busy !== null}
                      onClick={() => void act("undo")}
                    >
                      {busy === "undo" ? (
                        <>
                          <Busy />
                          Undoing…
                        </>
                      ) : (
                        "Undo import"
                      )}
                    </button>
                  )}
                  {selected.attachment?.id && !selected.attachment.purged_at && (
                    <button
                      type="button"
                      className="ghost"
                      disabled={busy !== null}
                      onClick={() => setPurgeOpen(true)}
                    >
                      Delete statement file
                    </button>
                  )}
                </div>
              </div>

              <Dialog.Root open={purgeOpen} onOpenChange={setPurgeOpen}>
                <Dialog.Portal>
                  <Dialog.Overlay className="dialog-overlay" />
                  <Dialog.Content className="movement-dialog" aria-describedby={undefined}>
                    <Dialog.Title>Delete this statement file?</Dialog.Title>
                    <p className="fine">
                      Only the stored file is cleared. The import, its rows, and its trail stay.
                    </p>
                    {purgeOpen && (
                      <DeletionPreviewNote scope="statement" id={selected.import_id} />
                    )}
                    <div className="row-actions">
                      <button
                        type="button"
                        className="ghost"
                        disabled={busy === "purge"}
                        onClick={() => void purgeStatementFile()}
                      >
                        {busy === "purge" ? (
                          <>
                            <Busy />
                            Deleting…
                          </>
                        ) : (
                          "Delete file"
                        )}
                      </button>
                      <Dialog.Close asChild>
                        <button type="button" className="ghost" disabled={busy === "purge"}>
                          Cancel
                        </button>
                      </Dialog.Close>
                    </div>
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>

              {selected.reason && (!selected.opening_required || selected.check === "VERIFIED") && (
                <p className="notice">{selected.reason}</p>
              )}

              {selected.categorize ? (
                <CategorizeStatus importId={selected.import_id} state={selected.categorize} />
              ) : (
                selected.status === "committed" && (
                  <div className="act-poll act-categorize" role="status">
                    <span className="act-categorize-text">
                      Transactions are ready to categorize.
                    </span>
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() =>
                        askAgent(`Please categorize committed import ${selected.import_id}.`, {
                          send: true,
                        })
                      }
                    >
                      Categorize in chat
                    </button>
                  </div>
                )
              )}

              {(selected.status === "parsing" ||
                (selected.status === "needs_input" && !selected.opening_required)) && (
                <div className="act-poll" role="status">
                  <span>Ready to import in chat.</span>
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() =>
                      askAgent(
                        `Please import statement ${selected.import_id} (${selected.attachment?.filename ?? "file"}).`,
                        { send: true },
                      )
                    }
                  >
                    Continue in chat
                  </button>
                </div>
              )}
              {pollError && (
                <div className="act-error" role="alert">
                  <AlertCircle size={18} strokeWidth={1.8} aria-hidden="true" />
                  <div>
                    <strong>Couldn’t refresh this import.</strong>
                    <p className="fine">{pollError}</p>
                  </div>
                  <button type="button" className="ghost small" onClick={() => void refreshSelected()}>
                    Check now
                  </button>
                </div>
              )}

              {selected.status === "needs_password" && (
                <div className="password-card">
                  <h4>This file is locked</h4>
                  <p className="fine">
                    The password opens the file once. It is never stored, and it never reaches
                    the model.
                  </p>
                  <div className="row-actions">
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder="Statement password"
                      value={password}
                      disabled={busy !== null}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                    <button
                      type="button"
                      disabled={!password || busy !== null}
                      onClick={() => void act("password", { password })}
                    >
                      {busy === "password" ? (
                        <>
                          <Busy />
                          Unlocking…
                        </>
                      ) : (
                        "Unlock"
                      )}
                    </button>
                  </div>
                </div>
              )}

              {selected.opening_required && (
                <OpeningBalance detail={selected} onSaved={applySelected} />
              )}

              {selected.counts && (
                <dl className="act-import-counts">
                  <div><dt>Rows</dt><dd>{selected.lines.length}</dd></div>
                  <div><dt>New</dt><dd>{selected.counts.new}</dd></div>
                  <div><dt>Matched</dt><dd>{selected.counts.certain}</dd></div>
                  <div><dt>Needs review</dt><dd>{decisions}</dd></div>
                  <div><dt>Logged elsewhere</dt><dd>{selected.counts.logged_not_on_statement}</dd></div>
                </dl>
              )}

              {selected.status === "review" && decisions > 0 && (
                <section className="act-decisions" aria-labelledby="import-decisions-heading">
                  <div className="section-head">
                    <h3 id="import-decisions-heading">Needs your review</h3>
                    <span className="fine">{decisions} items</span>
                  </div>
                  <p className="fine act-decision-note">
                    Nothing reaches the ledger until every item here is resolved and you commit.
                  </p>
                  <CreditClassifyRows
                    detail={selected}
                    accounts={accounts.data?.accounts ?? []}
                    onResolved={applySelected}
                  />
                  <TransferRows
                    detail={selected}
                    accountNames={accountNames}
                    onResolved={applySelected}
                  />
                  <AmbiguousRows detail={selected} onResolved={applySelected} />
                </section>
              )}

              {selected.lines.length > 0 && (
                <LineTable key={selected.import_id} detail={selected} initiallyOpen={!reviewOnly} />
              )}

              {selected.closing_source_note && (
                <p className="fine act-decision-note">{selected.closing_source_note}</p>
              )}

              {selected.review?.logged_not_on_statement &&
                selected.review.logged_not_on_statement.length > 0 && (
                  <LoggedElsewhere rows={selected.review.logged_not_on_statement} />
                )}

              {selected.status === "review" && needsConfirmation && (
                <section className="subcard">
                  <div className="section-head">
                    <h3>Differences you are confirming</h3>
                    <span className="fine">
                      {closingAdjustment !== 0
                        ? formatPaise(closingAdjustment)
                        : openingAdjustment !== 0
                          ? formatPaise(openingAdjustment)
                          : counterpartyWarnings.length > 0
                            ? `${counterpartyWarnings.length} ${counterpartyWarnings.length === 1 ? "warning" : "warnings"}`
                            : formatPaise(selected.stated_balance_paise ?? 0)}
                    </span>
                  </div>
                  {closingAdjustment !== 0 && (
                    <p className="muted">
                      {selected.closing_adjustment_reason ??
                        `Committing this statement books the ${formatPaise(
                          closingAdjustment,
                        )} difference from your ledger as a visible balance adjustment.`}
                    </p>
                  )}
                  {openingAdjustment !== 0 && (
                    <p className="muted">
                      {selected.opening_adjustment_reason ??
                        `Committing this statement books an opening gap adjustment of ${formatPaise(
                          openingAdjustment,
                        )}.`}
                    </p>
                  )}
                  {counterpartyWarnings.map((warning) => (
                    <p key={warning} className="muted">
                      {warning}
                    </p>
                  ))}
                  {statedBalanceReason && <p className="muted">{statedBalanceReason}</p>}
                  <p className="fine">
                    {closingAdjustment !== 0 || openingAdjustment !== 0
                      ? "A balance adjustment is not spending. "
                      : ""}
                    Commit asks you to confirm this first.
                  </p>
                </section>
              )}

              {(selected.status === "review" || selected.status === "failed") && (
                <>
                  {selected.status === "failed" && (
                    <ParseRecovery
                      detail={selected}
                      busy={busy}
                      error={retryError}
                      onRetry={() => void retryParse()}
                    />
                  )}
                  <div className="row-actions">
                    {selected.status === "review" && (
                      <button
                        type="button"
                        disabled={busy !== null || blockers.length > 0}
                        onClick={() =>
                          needsConfirmation ? setAdjustmentOpen(true) : void act("commit")
                        }
                      >
                        {busy === "commit" ? (
                          <>
                            <Busy />
                            Committing…
                          </>
                        ) : (
                          "Commit import"
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      className="ghost"
                      disabled={busy !== null}
                      onClick={() => void act("reject")}
                    >
                      {busy === "reject" ? (
                        <>
                          <Busy />
                          Rejecting…
                        </>
                      ) : (
                        "Reject import"
                      )}
                    </button>
                  </div>
                  {blockers.length > 0 && (
                    <p className="fine act-decision-note">
                      Resolve {blockers.join(" and ")} before committing.
                    </p>
                  )}

                  <Dialog.Root open={adjustmentOpen} onOpenChange={setAdjustmentOpen}>
                    <Dialog.Portal>
                      <Dialog.Overlay className="dialog-overlay" />
                      <Dialog.Content className="movement-dialog" aria-describedby={undefined}>
                        <Dialog.Title>
                          {closingAdjustment !== 0
                            ? `Book a ${formatPaise(closingAdjustment)} balance adjustment?`
                            : openingAdjustment !== 0
                              ? `Book a ${formatPaise(openingAdjustment)} opening adjustment?`
                              : counterpartyWarnings.length > 0
                                ? "Commit with unmatched counterparty transfers?"
                                : "Replace your stated balance?"}
                        </Dialog.Title>
                        <p className="muted">
                          {closingAdjustment !== 0
                            ? (selected.closing_adjustment_reason ??
                              `The statement's closing balance differs from your ledger by ${formatPaise(
                                closingAdjustment,
                              )}.`)
                            : openingAdjustment !== 0
                              ? (selected.opening_adjustment_reason ??
                                `The statement's opening balance differs from your ledger by ${formatPaise(
                                  openingAdjustment,
                                )}.`)
                              : counterpartyWarnings.length > 0
                                ? counterpartyWarnings[0]
                                : statedBalanceReason}
                        </p>
                        {closingAdjustment !== 0 && openingAdjustment !== 0 && (
                          <p className="muted">
                            {selected.opening_adjustment_reason ??
                              `Opening gap adjustment: ${formatPaise(openingAdjustment)}.`}
                          </p>
                        )}
                        {(closingAdjustment !== 0 || openingAdjustment !== 0) &&
                          counterpartyWarnings.map((warning) => (
                            <p key={warning} className="muted">
                              {warning}
                            </p>
                          ))}
                        {(closingAdjustment !== 0 ||
                          openingAdjustment !== 0 ||
                          counterpartyWarnings.length > 0) &&
                          statedBalanceReason && <p className="muted">{statedBalanceReason}</p>}
                        <p className="fine">
                          {closingAdjustment !== 0 || openingAdjustment !== 0
                            ? "Committing books that difference as a visible balance adjustment, never as spending."
                            : counterpartyWarnings.length > 0
                              ? "Committing creates new transfer(s) on the other account."
                              : "Committing replaces your stated figure with the statement's. The change stays visible in the ledger history."}
                        </p>
                        <div className="row-actions">
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => {
                              setAdjustmentOpen(false);
                              void act("commit", { adjustment_confirmed: true });
                            }}
                          >
                            {busy === "commit" ? (
                              <>
                                <Busy />
                                Committing…
                              </>
                            ) : closingAdjustment !== 0 || openingAdjustment !== 0 ? (
                              "Book adjustment and commit"
                            ) : counterpartyWarnings.length > 0 ? (
                              "Commit anyway"
                            ) : (
                              "Replace and commit"
                            )}
                          </button>
                          <Dialog.Close asChild>
                            <button type="button" className="ghost" disabled={busy !== null}>
                              Cancel
                            </button>
                          </Dialog.Close>
                        </div>
                      </Dialog.Content>
                    </Dialog.Portal>
                  </Dialog.Root>
                </>
              )}

            </Review>
          )}
        </article>
      </div>

    </section>
  );
}
