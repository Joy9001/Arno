import { describe, expect, it } from "vitest";
import type { PartState } from "@assistant-ui/react";
import { classifyParts, pendingApprovalToolCallIds, runActivityStartsAt } from "./thread.aui";

function part(value: Record<string, unknown>): PartState {
  return value as unknown as PartState;
}

describe("classifyParts", () => {
  it("folds reasoning parts into activity so thinking stays collapsed", () => {
    const parts = [
      part({ type: "reasoning", text: "Let me think..." }),
      part({ type: "text", text: "Hi! I'm Arno." }),
    ];
    const answerFrom = runActivityStartsAt(parts);
    expect(answerFrom).toBe(-1);
    expect(classifyParts(parts, answerFrom)).toEqual({
      activity: [0],
      attention: [],
      visible: [1],
    });
  });

  it("keeps grounded widgets, pending approvals, and final text visible", () => {
    const parts = [
      part({ type: "reasoning", text: "Checking spending..." }),
      part({ type: "text", text: "Checking now." }),
      part({
        type: "tool-call",
        toolCallId: "call_1",
        toolName: "run_query",
        status: { type: "complete" },
        result: { columns: ["label", "metric_paise"], rows: [["Food", 50000]], truncated: false },
      }),
      part({
        type: "tool-call",
        toolCallId: "call_2",
        toolName: "project",
        status: { type: "complete" },
        result: { ok: true },
      }),
      part({
        type: "tool-call",
        toolCallId: "call_3",
        toolName: "update_setup",
        status: { type: "requires-action" },
        approval: { id: "call_3" },
      }),
      part({
        type: "tool-call",
        toolCallId: "call_lookup",
        toolName: "run_query",
        status: { type: "complete" },
        result: { columns: ["column_name"], rows: [["id"], ["name"]], truncated: false },
      }),
      part({ type: "text", text: "Done." }),
      part({ type: "data", name: "reply-model", data: { model: "hy4-flash-free", fallback: false } }),
    ];
    const answerFrom = runActivityStartsAt(parts);
    expect(answerFrom).toBe(5);
    expect(classifyParts(parts, answerFrom)).toEqual({
      activity: [0, 1, 3, 5],
      attention: [4],
      visible: [2, 6, 7],
    });
  });

  it("keeps errored and incomplete tool calls inside chronological activity", () => {
    const parts = [
      part({
        type: "tool-call",
        toolCallId: "call_err",
        toolName: "run_query",
        isError: true,
        status: { type: "complete" },
        result: { error: 'column "name" does not exist' },
      }),
      part({
        type: "tool-call",
        toolCallId: "call_inc",
        toolName: "run_query",
        status: { type: "incomplete", reason: "error" },
      }),
      part({
        type: "tool-call",
        toolCallId: "call_ok",
        toolName: "run_query",
        status: { type: "complete" },
        result: { columns: ["id"], rows: [[1]], truncated: false },
      }),
      part({ type: "text", text: "Fixed." }),
    ];
    const answerFrom = runActivityStartsAt(parts);
    expect(answerFrom).toBe(2);
    expect(classifyParts(parts, answerFrom)).toEqual({
      activity: [0, 1, 2],
      attention: [],
      visible: [3],
    });
  });

  it("returns only unanswered pending approval toolCallIds", () => {
    const parts = [
      part({
        type: "tool-call",
        toolCallId: "call_pending_1",
        toolName: "correct_movement",
        status: { type: "requires-action" },
        approval: { id: "call_pending_1" },
      }),
      part({
        type: "tool-call",
        toolCallId: "call_auto",
        toolName: "correct_movement",
        status: { type: "requires-action" },
        approval: { id: "call_auto", isAutomatic: true },
      }),
      part({
        type: "tool-call",
        toolCallId: "call_answered",
        toolName: "correct_movement",
        status: { type: "complete" },
        approval: { id: "call_answered", approved: true },
      }),
      part({
        type: "tool-call",
        toolCallId: "call_pending_2",
        toolName: "correct_movement",
        status: { type: "requires-action" },
        approval: { id: "call_pending_2" },
      }),
    ];
    expect(pendingApprovalToolCallIds(parts, [0, 1, 2, 3])).toEqual([
      "call_pending_1",
      "call_pending_2",
    ]);
  });
});
