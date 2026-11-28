import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImportRecord } from "../types";
import { ImportsPanel } from "./Imports";

function record(id: string, status: ImportRecord["status"]): ImportRecord {
  return {
    import_id: id,
    status,
    attachment: {
      id: `att_${id}`,
      filename: "statement.pdf",
      content_type: "application/pdf",
      size_bytes: 1024,
      sha256: "0".repeat(64),
      purged_at: null,
    },
    account: null,
    period: { start: "2026-10-01", end: "2026-10-31" },
    opening_paise: null,
    closing_paise: null,
    check: null,
    check_detail: null,
    opening_source: null,
    opening_evidenced: false,
    opening_required: false,
    closing_adjustment_paise: 0,
    closing_adjustment_reason: null,
    stated_balance_paise: null,
    stated_balance_as_of: null,
    stated_balance_reason: null,
    closing_source_note: null,
    counts: null,
    review: null,
    reason: "password required",
    recovery_action: null,
    can_retry_parse: false,
    categorize: null,
    created_at: "2026-11-01T10:00:00Z",
    committed_at: null,
    rejected_at: null,
    undone_at: null,
    lines: [],
  };
}

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function installFetch(next: (url: string, init?: RequestInit) => Response | undefined): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      return next(url, init) ?? respond({ detail: `No fixture for ${url}` }, 404);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openChatReview() {
  fireEvent.click(await screen.findByText("01 Oct 2026 – 31 Oct 2026"));
}

it("shows opening feedback only when there is a message to display", async () => {
  const detail: ImportRecord = {
    ...record("imp_opening", "review"),
    account: { id: "card", name: "Test Card", kind: "card" },
    check: "VERIFIED",
    opening_paise: 0,
    opening_source: "parser-zero",
    opening_required: true,
    reason: null,
  };
  installFetch((url) => {
    if (url === "/api/accounts") return respond({ accounts: [] });
    if (url.startsWith("/api/imports?")) return respond({ imports: [], next_cursor: null });
    if (url === "/api/imports/imp_opening") return respond(detail);
    if (url === "/api/imports/imp_opening/opening") {
      return respond({
        ...detail,
        status: "needs_input",
        check: "DISCREPANCY",
        opening_source: "manual",
        opening_paise: -1230,
        reason: "Opening and rows do not add up to the closing balance.",
      });
    }
    return undefined;
  });

  render(<ImportsPanel importId="imp_opening" />);
  const opening = await screen.findByRole<HTMLInputElement>("textbox", { name: "Amount owed (₹)" });
  expect(opening.value).toBe("");
  const help = screen.getByText(/still needs confirmation/);
  expect(opening.getAttribute("aria-describedby")).toBe(help.id);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save opening" }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Commit import" }).disabled).toBe(true);
  const feedback = screen.getByRole("status");
  expect(feedback.classList.contains("notice")).toBe(false);
  fireEvent.change(opening, { target: { value: "12.30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save opening" }));
  // A saved opening that does not balance says so, and does not look like a success.
  expect(
    await screen.findByText(
      "Opening saved, but the statement does not balance with it: Opening and rows do not add up to the closing balance.",
    ),
  ).toBe(feedback);
  expect(feedback.classList.contains("notice")).toBe(false);
  expect(feedback.classList.contains("error")).toBe(true);
  expect(opening.value).toBe("12.30");
  expect(screen.queryByRole("button", { name: "Commit import" })).toBeNull();
});

it("accepts a negative opening typed with a Unicode minus or a dash", async () => {
  const detail: ImportRecord = {
    ...record("imp_credit", "review"),
    account: { id: "card", name: "Test Card", kind: "card" },
    check: "VERIFIED",
    opening_paise: 0,
    opening_source: "parser-zero",
    opening_required: true,
    reason: null,
  };
  const sent: unknown[] = [];
  installFetch((url, init) => {
    if (url === "/api/accounts") return respond({ accounts: [] });
    if (url.startsWith("/api/imports?")) return respond({ imports: [], next_cursor: null });
    if (url === "/api/imports/imp_credit") return respond(detail);
    if (url === "/api/imports/imp_credit/opening") {
      sent.push(JSON.parse(String(init?.body)).opening_paise);
      return respond(detail);
    }
    return undefined;
  });

  render(<ImportsPanel importId="imp_credit" />);
  const opening = await screen.findByRole<HTMLInputElement>("textbox", { name: "Amount owed (₹)" });
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save opening" }));

  fireEvent.change(opening, { target: { value: "2804.9x" } });
  save();
  const invalid = /up to two decimals/;
  expect(await screen.findByText(invalid)).toBeTruthy();
  fireEvent.change(opening, { target: { value: "−2,804.97" } });
  expect(screen.queryByText(invalid)).toBeNull(); // editing clears the old error
  save();
  await waitFor(() => expect(sent).toEqual([-280497]));
  fireEvent.change(opening, { target: { value: "– 2804.97" } });
  save();
  await waitFor(() => expect(sent).toEqual([-280497, -280497]));
  expect(screen.queryByText(invalid)).toBeNull();
});

it("keeps chat statement lines collapsed and paginates the filtered rows", async () => {
  const detail: ImportRecord = {
    ...record("imp_lines", "committed"),
    reason: null,
    counts: { new: 11, certain: 1, ambiguous: 0, ignored: 0, logged_not_on_statement: 0 },
    lines: Array.from({ length: 12 }, (_, index) => ({
      id: `line_${index}`,
      date: "2026-10-01",
      description: `Synthetic line ${index + 1}`,
      amount_paise: -2500,
      debit_paise: 2500,
      credit_paise: null,
      balance_paise: null,
      upi_ref: null,
      match_state: index === 11 ? "certain" : "new",
      movement_id: null,
      ledger_date: null,
      counterparty: null,
      suggested_transfer_account_id: null,
      transfer_confirmed: false,
      credit_kind: null,
      credit_source_account_id: null,
      credit_decision_required: false,
      candidates: [],
    })),
  };
  installFetch((url) => {
    if (url === "/api/accounts") return respond({ accounts: [] });
    if (url === "/api/imports/imp_lines") return respond(detail);
    return undefined;
  });

  render(<ImportsPanel importId="imp_lines" reviewOnly />);
  await openChatReview();
  const summary = await screen.findByText("Statement lines");
  expect(summary.parentElement?.hasAttribute("open")).toBe(false);
  fireEvent.click(summary);

  expect(screen.getByText("1–10 of 12 lines · page 1 of 2")).toBeTruthy();
  expect(screen.queryByText("Synthetic line 11")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByText("11–12 of 12 lines · page 2 of 2")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Show"), { target: { value: "matched" } });
  expect(screen.getByText("1 line · page 1 of 1")).toBeTruthy();
  expect(screen.getByText("Synthetic line 12")).toBeTruthy();
  expect(screen.queryByText("Synthetic line 11")).toBeNull();
});

describe("the statement password card", () => {
  it("opens the same password flow in review-only mode without loading history", async () => {
    installFetch((url) => {
      if (url === "/api/accounts") return respond({ accounts: [] });
      if (url === "/api/imports/imp_1") return respond(record("imp_1", "needs_password"));
      return undefined;
    });
    render(<ImportsPanel importId="imp_1" reviewOnly />);
    await openChatReview();
    expect(await screen.findByPlaceholderText("Statement password")).toBeTruthy();
    expect(screen.queryByText("Bring in a statement")).toBeNull();
    expect(screen.queryByText("Recent imports")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith("/api/import-history"))).toBe(false);
  });

  it("forgets a typed password when the user opens another import", async () => {
    installFetch((url) => {
      if (url.startsWith("/api/import-history")) return respond({ items: [] });
      if (url === "/api/accounts") return respond({ accounts: [] });
      if (url === "/api/imports/imp_1") return respond(record("imp_1", "needs_password"));
      if (url === "/api/imports/imp_2") return respond(record("imp_2", "needs_password"));
      return undefined;
    });

    const view = render(<ImportsPanel importId="imp_1" />);
    const input = await screen.findByPlaceholderText("Statement password");
    fireEvent.change(input, { target: { value: "hunter2" } });
    expect((input as HTMLInputElement).value).toBe("hunter2");

    view.rerender(<ImportsPanel importId="imp_2" />);

    await waitFor(() =>
      expect(
        (screen.getByPlaceholderText("Statement password") as HTMLInputElement).value,
      ).toBe(""),
    );
  });

  it("clears the password and continues in chat after the server accepts it", async () => {
    let unlocked = false;
    const asked: Array<{ text: string; send: boolean }> = [];
    const onAsk = (event: Event) => {
      asked.push((event as CustomEvent<{ text: string; send: boolean }>).detail);
    };
    window.addEventListener("arno:ask", onAsk);
    try {
      installFetch((url) => {
        if (url.startsWith("/api/import-history")) return respond({ items: [] });
        if (url === "/api/accounts") return respond({ accounts: [] });
        if (url === "/api/imports/imp_1/password") {
          unlocked = true;
          return respond(record("imp_1", "parsing"));
        }
        if (url === "/api/imports/imp_1") {
          return respond(record("imp_1", unlocked ? "parsing" : "needs_password"));
        }
        return undefined;
      });

      render(<ImportsPanel importId="imp_1" />);
      const input = await screen.findByPlaceholderText("Statement password");
      fireEvent.change(input, { target: { value: "hunter2" } });
      fireEvent.click(screen.getByRole("button", { name: "Unlock" }));

      await waitFor(() => expect(screen.queryByPlaceholderText("Statement password")).toBeNull());
      expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith("/password"))).toBe(true);
      expect(asked).toHaveLength(1);
      expect(asked[0]?.send).toBe(true);
      expect(asked[0]?.text).toContain("imp_1");
    } finally {
      window.removeEventListener("arno:ask", onAsk);
    }
  });
});

describe("chat hand-offs from the import panel", () => {
  it("dispatches arno:attach with send=true when choosing a file on Imports", async () => {
    const attached: Array<{ files: File[]; send: boolean }> = [];
    const onAttach = (event: Event) => {
      attached.push((event as CustomEvent<{ files: File[]; send: boolean }>).detail);
    };
    window.addEventListener("arno:attach", onAttach);
    try {
      installFetch((url) => {
        if (url.startsWith("/api/import-history")) return respond({ items: [] });
        if (url === "/api/accounts") return respond({ accounts: [] });
        return undefined;
      });

      const { container } = render(<ImportsPanel />);
      const input = container.querySelector('input[type="file"]') as HTMLInputElement;
      const file = new File(["csv"], "stmt.csv", { type: "text/csv" });
      fireEvent.change(input, { target: { files: [file] } });

      expect(attached).toHaveLength(1);
      expect(attached[0]?.send).toBe(true);
      expect(attached[0]?.files[0]?.name).toBe("stmt.csv");
    } finally {
      window.removeEventListener("arno:attach", onAttach);
    }
  });

  it("dispatches arno:ask with send=true when committing in reviewOnly mode", async () => {
    const asked: Array<{ text: string; send: boolean }> = [];
    const onAsk = (event: Event) => {
      asked.push((event as CustomEvent<{ text: string; send: boolean }>).detail);
    };
    window.addEventListener("arno:ask", onAsk);
    try {
      const reviewRecord: ImportRecord = {
        ...record("imp_r", "review"),
        account: { id: "acc_1", name: "SBI", kind: "bank" },
        check: "VERIFIED",
        opening_evidenced: true,
        reason: null,
      };
      installFetch((url) => {
        if (url === "/api/accounts") return respond({ accounts: [] });
        if (url === "/api/imports/imp_r") return respond(reviewRecord);
        if (url === "/api/imports/imp_r/commit") {
          return respond({ ...reviewRecord, status: "committed" });
        }
        return undefined;
      });

      render(<ImportsPanel importId="imp_r" reviewOnly />);
      await openChatReview();
      const commitBtn = await screen.findByRole("button", { name: "Commit import" });
      fireEvent.click(commitBtn);

      await waitFor(() => expect(asked).toHaveLength(1));
      expect(asked[0]?.send).toBe(true);
      expect(asked[0]?.text).toContain("imp_r");
    } finally {
      window.removeEventListener("arno:ask", onAsk);
    }
  });

  it("shows Ready and Continue in chat for a parsing import in reviewOnly mode", async () => {
    const asked: Array<{ text: string; send: boolean }> = [];
    const onAsk = (event: Event) => {
      asked.push((event as CustomEvent<{ text: string; send: boolean }>).detail);
    };
    window.addEventListener("arno:ask", onAsk);
    try {
      installFetch((url) => {
        if (url === "/api/accounts") return respond({ accounts: [] });
        if (url === "/api/imports/imp_ready") return respond(record("imp_ready", "parsing"));
        return undefined;
      });

      render(<ImportsPanel importId="imp_ready" reviewOnly />);
      await openChatReview();
      const btn = await screen.findByRole("button", { name: "Continue in chat" });
      expect(screen.getByText("Ready")).toBeTruthy();
      expect(screen.queryByText("Parsing")).toBeNull();

      fireEvent.click(btn);
      expect(asked).toHaveLength(1);
      expect(asked[0]?.send).toBe(true);
      expect(asked[0]?.text).toContain("imp_ready");
    } finally {
      window.removeEventListener("arno:ask", onAsk);
    }
  });
});

it("requires confirmation for opening_adjustment_paise and counterparty_warnings", async () => {
  const detail: ImportRecord = {
    ...record("imp_confirm", "review"),
    account: { id: "card_1", name: "Slice Card", kind: "card" },
    check: "VERIFIED",
    opening_evidenced: true,
    opening_adjustment_paise: 202300,
    opening_adjustment_reason: "Opening balance is ₹2,023.00 above the ledger.",
    counterparty_warnings: ["No matching movement found on SBI Savings."],
    reason: null,
  };
  let committedBody: unknown = null;
  installFetch((url, init) => {
    if (url === "/api/accounts") return respond({ accounts: [] });
    if (url.startsWith("/api/import-history")) return respond({ items: [] });
    if (url === "/api/imports/imp_confirm") return respond(detail);
    if (url === "/api/imports/imp_confirm/commit") {
      committedBody = JSON.parse(String(init?.body));
      return respond({ ...detail, status: "committed" });
    }
    return undefined;
  });

  render(<ImportsPanel importId="imp_confirm" />);
  expect(await screen.findByText("Opening balance is ₹2,023.00 above the ledger.")).toBeTruthy();
  expect(screen.getByText("No matching movement found on SBI Savings.")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Commit import" }));
  fireEvent.click(await screen.findByRole("button", { name: "Book adjustment and commit" }));

  await waitFor(() => expect(committedBody).toEqual({ adjustment_confirmed: true }));
});
