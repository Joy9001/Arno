import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseProjectionReceipt } from "./projectionReceipt";
import { SafeToSpend } from "./SafeToSpend";

const raw = {
  as_of: "2026-11-27",
  horizon_days: 90,
  curve: [],
  floor_paise: 0,
  floor_set: false,
  floor_probability: 0.9,
  floor_threshold: 0.95,
  median_low: { date: "2027-02-25", paise: -7722485 },
  first_floor_crossing: null,
  safe_to_spend: {
    amount_paise: 0,
    binding: "floor",
    binding_date: "2027-02-25",
  },
  data_quality: {
    gaps: ["uncategorized spending is not simulated as variable spend"],
    setup_gaps: ["no floor set; the projection uses zero"],
  },
};

describe("SafeToSpend", () => {
  it("collapses forecast notes inside details by default", () => {
    const payload = parseProjectionReceipt(raw)!;
    const { container } = render(<SafeToSpend payload={payload} />);

    expect(screen.getByTestId("safe-to-spend").textContent).toContain("safe to spend today");
    const details = container.querySelector("details.safe-notes") as HTMLDetailsElement;
    expect(details).toBeTruthy();
    expect(details.open).toBe(false);
    expect(screen.getByText("2 forecast notes")).toBeTruthy();
    expect(screen.getByTestId("safe-to-spend-notes").children).toHaveLength(2);
  });

  it("omits forecast notes when showNotes is false", () => {
    const payload = parseProjectionReceipt(raw)!;
    const { container } = render(<SafeToSpend payload={payload} showNotes={false} />);

    expect(screen.getByTestId("safe-to-spend")).toBeTruthy();
    expect(container.querySelector("details.safe-notes")).toBeNull();
  });
});
