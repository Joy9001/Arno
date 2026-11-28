import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as http from "../api";
import { formatDate } from "../format";
import { parseProjectionReceipt } from "../projectionReceipt";
import type { NotificationItem } from "../types";
import { AskBelow, NoticedView, type HomePayload } from "./AskHome";

function missed(id: string, schedule: string, due: string): NotificationItem {
  return {
    id,
    kind: "missed_recurring",
    title: "Missed recurring charge: Music subscription",
    body: null,
    data: { schedule_id: schedule, merchant: "Music subscription", expected_date: due },
    read_at: null,
    created_at: "2026-11-27T00:00:00Z",
  };
}

function home(alerts: NotificationItem[]): HomePayload {
  return {
    as_of: "2026-11-27",
    spendable_paise: 100_000,
    cash_quality: {
      status: "known", known_paise: 100_000, known_count: 1, unknown_count: 0, unknown_accounts: [],
    },
    projection: parseProjectionReceipt({
      as_of: "2026-11-27", horizon_days: 90, curve: [], floor_paise: 0, floor_probability: 0.97,
      floor_threshold: 0.95, median_low: { date: "2026-12-19", paise: 90_000 },
      first_floor_crossing: null, data_quality: {},
    })!,
    unread_count: alerts.length,
    needs_you: alerts,
    recent: [],
    ledger: { movements: 3, spending: 3, first_date: "2026-09-01" },
  };
}

it("keeps the normal home cards when a new account is missing its balance", async ({ onTestFinished }) => {
  const data = home([
    missed("november", "monthly", "2026-11-16"),
    missed("october", "monthly", "2026-10-16"),
  ]);
  data.projection.data_quality.balance_ages = [
    { account: "Demo card", as_of: null, age_days: null, known: false },
  ];
  const read = vi.spyOn(http, "api").mockResolvedValue(data);
  onTestFinished(() => { read.mockRestore(); });

  render(<AskBelow starters={null} />);
  const cards = await screen.findByRole("region", { name: "What I noticed" });
  expect(cards.textContent).toContain("Demo card");
  expect(cards.textContent).toContain("2 unread");
  expect(screen.queryByRole("region", { name: "Get started" })).toBeNull();
});

it("groups unread occurrences before limiting tiles and keeps actions tied to their original alerts", () => {
  const november = missed("november", "monthly", "2026-11-16");
  const october = missed("october", "monthly", "2026-10-16");
  const september = missed("september", "monthly", "2026-09-16");
  const differentSchedule = missed("other", "weekly", "2026-11-24");
  const openSeptember = `Open alert for ${formatDate("2026-09-16")}`;
  const onAct = vi.fn();
  const data = home([november, october, differentSchedule, september]);
  const view = render(<NoticedView data={data} onAct={onAct} />);

  const summary = screen.getByText("Review alerts").closest("summary")!;
  expect(summary.parentElement?.hasAttribute("open")).toBe(false);
  expect(screen.getByText("3 unread")).toBeTruthy();
  expect(screen.getByText("Due 24 Nov 2026")).toBeTruthy();

  fireEvent.click(summary);
  fireEvent.click(screen.getByRole("button", { name: openSeptember }));
  fireEvent.click(screen.getByRole("button", { name: "Mark alert for 16 Oct 2026 as read" }));
  expect(onAct.mock.calls).toEqual([[september, true], [october, false]]);

  view.rerender(<NoticedView data={home([november, { ...october, read_at: data.as_of }, differentSchedule, september])} />);
  expect(summary.parentElement?.hasAttribute("open")).toBe(true);
  expect(screen.getByText("2 unread")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Open alert for 16 Oct 2026" })).toBeNull();
});
