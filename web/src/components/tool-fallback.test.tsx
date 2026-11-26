import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ToolFallback } from "./tool-fallback.aui";

describe("ToolFallback", () => {
  it("stays collapsed by default and expands to show SQL and output", () => {
    render(
      <ToolFallback
        type="tool-call"
        toolCallId="call_1"
        toolName="run_query"
        args={{ sql: "SELECT * FROM settings" }}
        argsText='{"sql":"SELECT * FROM settings"}'
        result={{ rows: [[1]], columns: ["id"] }}
        status={{ type: "complete" }}
        addResult={() => {}}
        resume={() => {}}
        respondToApproval={async () => {}}
      />,
    );

    const trigger = screen.getByRole("button", { name: /run query/i });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("SELECT * FROM settings")).toBeNull();

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("SELECT * FROM settings")).toBeTruthy();
    expect(screen.getByText(/Output/)).toBeTruthy();
  });
});
