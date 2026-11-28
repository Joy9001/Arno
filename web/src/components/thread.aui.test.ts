import { createElement } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { PartState } from "@assistant-ui/react";
import {
  Commentary,
  classifyParts,
  newDay,
  pendingApprovalToolCallIds,
  runActivityStartsAt,
  sentAt,
  stepTimes,
} from "./thread.aui";

describe("Commentary", () => {
  const long = "A lot of spending is uncategorized.\nLet me look at those rows next.";
  const label = (props: { ms?: number; streaming?: boolean }) =>
    render(createElement(Commentary, { text: long, children: long, ...props })).container
      .querySelector('[data-slot="reasoning-trigger"]')?.textContent;

  it("folds a long note behind its state and time", () => {
    expect(label({ streaming: true })).toBe("Thinking…");
    expect(label({ ms: 5200 })).toBe("Thought for 5s");
    expect(label({ ms: 400 })).toBe("Thought");
    expect(label({})).toBe("Thought");
  });

  it("leaves a one-liner unfolded", () => {
    const { container } = render(
      createElement(Commentary, { text: "Checking now.", ms: 5000, children: "Checking now." }),
    );
    expect(container.querySelector('[data-slot="reasoning-trigger"]')).toBeNull();
    expect(container.textContent).toBe("Checking now.");
  });
});

describe("sentAt and newDay", () => {
  const loadedAt = new Date(2026, 10, 28, 12, 0);
  const asked = { role: "user", createdAt: loadedAt, metadata: { custom: { created_at: "2026-11-27T16:04:00+05:30" } } };
  const replied = {
    role: "assistant",
    createdAt: loadedAt,
    metadata: { custom: {}, timing: { streamStartTime: new Date(2026, 10, 27, 16, 4, 5).getTime() } },
  };

  it("uses the saved time over the load time, and a reply's run start", () => {
    expect(sentAt(asked)?.toISOString()).toBe("2026-11-27T10:34:00.000Z");
    expect(sentAt(replied)?.getTime()).toBe(new Date(2026, 10, 27, 16, 4, 5).getTime());
    expect(sentAt({ role: "user", createdAt: loadedAt })).toBe(loadedAt);
  });

  it("opens a day only where the day changes", () => {
    const later = { role: "user", createdAt: loadedAt };
    expect(newDay(replied, undefined)).toBe(new Date(2026, 10, 27).getTime());
    expect(newDay(later, replied)).toBe(new Date(2026, 10, 28).getTime());
    expect(newDay(replied, { ...replied })).toBeNull();
  });
});

describe("stepTimes", () => {
  const thinking = part({ type: "reasoning", text: "Checking accounts." });
  const words = part({ type: "text", text: "Let me look." });
  const call = part({
    type: "tool-call",
    toolCallId: "c1",
    toolName: "run_query",
    status: { type: "complete" },
  });
  const mark =(ms: unknown) => part({ type: "data", name: "step-time", data: { ms } });

  it("labels each step's first words with the time that ends the step", () => {
    const parts = [thinking, words, call, call, mark(6_000), call, mark(900), words, mark(4_000)];
    expect(stepTimes(parts)).toEqual({ 0: 6_000, 7: 4_000 });
  });

  it("ignores a step still running and a marker without a number", () => {
    expect(stepTimes([words, call])).toEqual({});
    expect(stepTimes([words, mark("soon")])).toEqual({});
  });

  it("keeps the markers out of view", () => {
    const parts = [words, call, mark(6_000), words];
    const { activity, visible } = classifyParts(parts, runActivityStartsAt(parts));
    expect([...activity, ...visible]).not.toContain(2);
  });
});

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
      cardGroups: { correction: [], setup: [], preference: [], import: [] },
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
      cardGroups: { correction: [], setup: [], preference: [], import: [] },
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
      cardGroups: { correction: [], setup: [], preference: [], import: [] },
    });
  });

  it("groups each kind of receipt at its first result while keeping imports and approvals visible", () => {
    const parts = [
      part({ type: "data", name: "card", data: { card: "correction", undo_id: "first" } }),
      part({ type: "data", name: "card", data: { card: "import", import_id: "demo" } }),
      part({ type: "data", name: "card", data: { card: "correction", undo_id: "second" } }),
      part({ type: "data", name: "card", data: { card: "setup", undo_id: "setup" } }),
      part({ type: "data", name: "card", data: { card: "preference", undo_id: "memory_1" } }),
      part({ type: "data", name: "card", data: { card: "preference", undo_id: "memory_2" } }),
      part({
        type: "tool-call",
        toolName: "correct_movement",
        status: { type: "requires-action" },
        approval: { id: "pending" },
      }),
      part({ type: "text", text: "One more correction needs your approval." }),
    ];
    expect(classifyParts(parts, runActivityStartsAt(parts))).toEqual({
      activity: [],
      attention: [6],
      visible: ["correction", "import", "setup", "preference", 7],
      cardGroups: { correction: [0, 2], setup: [3], preference: [4, 5], import: [1] },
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
