import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountSummary } from "../types";
import { AccountsPanel } from "./Accounts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AccountsPanel", () => {
  it("renders ₹0 owed and no bill due for a paid-off card and warns on bank statement drift", async () => {
    const summary: AccountSummary = {
      as_of: "2026-11-29",
      liquid_total_paise: -411035,
      card_owed_paise: 0,
      loan_outstanding_paise: 0,
      cash_quality: {
        status: "known",
        known_paise: -411035,
        known_count: 1,
        unknown_count: 0,
        unknown_accounts: [],
      },
      accounts: [
        {
          id: "acc_bank",
          kind: "bank",
          name: "SBI Savings Account",
          institution: "State Bank of India",
          last4: "8008",
          liquid: true,
          active: true,
          balance_paise: -411035,
          balance_as_of: "2026-11-25",
          statement_balance_paise: 775491,
          statement_balance_as_of: "2026-11-23",
          statement_age_days: 6,
          credit_limit_paise: null,
          statement_day: null,
          due_day: null,
          rate_bps: null,
          tenure_months: null,
        },
        {
          id: "acc_card",
          kind: "card",
          name: "Slice Card",
          institution: "Slice",
          last4: "3753",
          liquid: false,
          active: true,
          balance_paise: 0,
          balance_as_of: "2026-11-25",
          statement_balance_paise: 0,
          statement_balance_as_of: "2026-11-25",
          statement_age_days: 4,
          credit_limit_paise: 1500000,
          statement_day: 25,
          due_day: 9,
          rate_bps: null,
          tenure_months: null,
          card_outstanding_paise: 0,
          available_credit_paise: 1500000,
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify(summary), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    render(<AccountsPanel />);

    expect(await screen.findByText("₹0 owed")).toBeTruthy();
    expect(screen.getByText(/Available ₹15,000 · no bill due/)).toBeTruthy();
    expect(screen.getAllByText(/Ledger is negative/)).toHaveLength(2);
  });
});
