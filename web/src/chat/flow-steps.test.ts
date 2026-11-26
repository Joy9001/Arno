import { describe, expect, it } from "vitest";
import { stepSummary } from "./flow-steps";

describe("stepSummary", () => {
  it("summarizes run_query results", () => {
    expect(
      stepSummary(
        "run_query",
        { sql: "SELECT 1" },
        { columns: ["label", "amount_paise"], rows: [["Food", 1000]], row_count: 1 },
      ),
    ).toEqual({
      title: "Ran a read-only query",
      id: "run_query",
      rows: [
        { label: "Rows", value: "1" },
        { label: "Columns", value: "2" },
      ],
      tone: "done",
    });
  });

  it("summarizes run_python using its leading comment", () => {
    expect(
      stepSummary("run_python", { code: "# Compare loan tenures\nprint(1)" }, { ok: true }),
    ).toEqual({
      title: "Compare loan tenures",
      id: "run_python",
      rows: [{ label: "Status", value: "Complete" }],
      tone: "done",
    });
  });

  it("summarizes project and update_setup", () => {
    const proj = stepSummary("project", {}, { horizon_days: 90, runs: 2048 });
    expect(proj.title).toBe("Projected 90 days");
    expect(proj.id).toBe("project");

    const setup = stepSummary(
      "update_setup",
      { entity: "settings", action: "update", data: { floor_rupees: 5000 } },
      {},
    );
    expect(setup.title).toBe("Updated your settings");
    expect(setup.rows).toEqual([{ label: "Floor", value: "₹5,000" }]);
  });
});
