import { describe, expect, it } from "vitest";
import type { PartState } from "@assistant-ui/react";
import { classifyParts, runActivityStartsAt } from "./thread.aui";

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
});
