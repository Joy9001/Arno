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

  it("marks tool calls with error payloads or isError as Failed", () => {
    const { rerender } = render(
      <ToolFallback
        type="tool-call"
        toolCallId="call_err_1"
        toolName="run_query"
        args={{ sql: "SELECT name FROM payees" }}
        argsText='{"sql":"SELECT name FROM payees"}'
        result={{ error: 'column "name" does not exist' }}
        status={{ type: "complete" }}
        addResult={() => {}}
        resume={() => {}}
        respondToApproval={async () => {}}
      />,
    );

    expect(screen.getByText("Failed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /run query/i }));
    expect(screen.getByRole("status").textContent).toContain('column "name" does not exist');

    rerender(
      <ToolFallback
        type="tool-call"
        toolCallId="call_err_2"
        toolName="import_statement"
        args={{}}
        argsText="{}"
        result={{ ok: false, error: "The script failed." }}
        status={{ type: "complete" }}
        addResult={() => {}}
        resume={() => {}}
        respondToApproval={async () => {}}
      />,
    );
    expect(screen.getByText("Failed")).toBeTruthy();

    rerender(
      <ToolFallback
        type="tool-call"
        toolCallId="call_err_3"
        toolName="run_query"
        args={{}}
        argsText="{}"
        result="boom"
        isError
        status={{ type: "complete" }}
        addResult={() => {}}
        resume={() => {}}
        respondToApproval={async () => {}}
      />,
    );
    expect(screen.getByText("Failed")).toBeTruthy();
  });

  it("marks outcome_unknown results as Unconfirmed", () => {
    render(
      <ToolFallback
        type="tool-call"
        toolCallId="call_unk"
        toolName="record_movements"
        args={{}}
        argsText="{}"
        result={{ status: "outcome_unknown", message: "Verify before retrying." }}
        status={{ type: "complete" }}
        addResult={() => {}}
        resume={() => {}}
        respondToApproval={async () => {}}
      />,
    );

    expect(screen.getByText("Unconfirmed")).toBeTruthy();
  });
});
