import { describe, expect, it, vi } from "vitest";
import { buildGraph, type FlowTurn } from "./FlowView";
import type { ProjectionPayload } from "../projection";

function baseTurn(overrides: Partial<FlowTurn> = {}): FlowTurn {
  return {
    id: "turn_1",
    answerId: "msg_1",
    question: "Hi",
    file: null,
    at: null,
    doneAt: null,
    steps: [],
    answer: "Hello!",
    receipt: null,
    running: false,
    ...overrides,
  };
}

describe("buildGraph", () => {
  it("wires a direct cobalt-to-lime edge for a zero-tool turn", () => {
    const { nodes, edges } = buildGraph([baseTurn()]);
    expect(nodes.map((node) => node.type)).toEqual(["question", "answer"]);
    expect(edges).toHaveLength(1);
    expect(edges[0]?.data?.directLabel).toBe("answered from the conversation");
    expect(edges[0]?.data?.gradient).toEqual(["#2b59ff", "#d4ff3a"]);
  });

  it("wires question -> steps -> answer for tool turns", () => {
    const { nodes, edges } = buildGraph([
      baseTurn({
        steps: [
          { id: "s1", toolName: "run_query", args: {}, result: { columns: ["id"], rows: [["1"]] }, status: "done" },
        ],
      }),
    ]);
    expect(nodes.map((node) => node.type)).toEqual(["question", "answer", "step"]);
    expect(edges.map((edge) => `${edge.source}->${edge.target}`)).toEqual([
      "q-turn_1->step-turn_1-s1-0",
      "step-turn_1-s1-0->a-turn_1",
    ]);
  });

  it("adds try and branch nodes when a verdict receipt is present", () => {
    const receipt = {
      verdict: "yes-but",
      verdict_reason: "Safe if you wait 10 days.",
      floor_probability: 0.92,
      curve: [{ date: "2026-12-01", median_paise: 100000, p10_paise: 80000, p90_paise: 120000 }],
      hypothetical: { amount_paise: 4000000 },
      tradeoffs: [{ kind: "wait", detail: "Wait until salary day" }],
      sources: [{ kind: "account", id: "acc_1", name: "SBI" }],
    } as unknown as ProjectionPayload;

    const { nodes } = buildGraph([baseTurn({ receipt })], vi.fn());
    expect(nodes.map((node) => node.type)).toEqual(["question", "answer", "try", "branch", "branch"]);
  });
});
