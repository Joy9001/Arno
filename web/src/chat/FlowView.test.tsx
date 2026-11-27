import { describe, expect, it } from "vitest";
import { buildGraph, toTurns } from "./FlowView";

const layout = { turnId: "turn_1", hasWork: false, hasTry: false, branchCount: 0 };

describe("buildGraph", () => {
  it("wires a direct cobalt-to-lime edge for a zero-tool turn", () => {
    const { nodes, edges } = buildGraph(layout);
    expect(nodes.map((node) => node.type)).toEqual(["question", "answer"]);
    expect(edges).toHaveLength(1);
    expect(edges[0]?.data?.directLabel).toBe("answered from the conversation");
    expect(edges[0]?.data?.gradient).toEqual(["#2b59ff", "#d4ff3a"]);
  });

  it("gives the work summary one graph node independent of step content", () => {
    const { nodes, edges } = buildGraph({ ...layout, hasWork: true });
    expect(nodes.map((node) => node.type)).toEqual(["question", "work", "answer"]);
    expect(edges.map((edge) => `${edge.source}->${edge.target}`)).toEqual([
      "q-turn_1->work-turn_1",
      "work-turn_1->a-turn_1",
    ]);
  });

  it("adds try and branch nodes when a verdict receipt is present", () => {
    const { nodes } = buildGraph({ ...layout, hasTry: true, branchCount: 2 });
    expect(nodes.map((node) => node.type)).toEqual(["question", "answer", "try", "branch", "branch"]);
  });
});

it("keeps the live turn identity when server deep links arrive", () => {
  const user = { id: "client_question", role: "user", content: [{ type: "text", text: "Check my statement" }] };
  const reply = { id: "stream_reply", role: "assistant", content: [{ type: "text", text: "Done." }] };
  const [live] = toTurns([user, reply], true);
  const [saved] = toTurns([
    { ...user, metadata: { custom: { server_id: "saved_question" } } },
    { ...reply, metadata: { custom: { server_id: "saved_reply" } } },
  ], false);
  expect(saved?.id).toBe(live?.id);
  expect(saved?.answerId).toBe("saved_reply");
});

it("shows the final answer and keeps pending approval distinct from a failed tool", () => {
  const [turn] = toTurns([
    { id: "user", role: "user", content: [{ type: "text", text: "Review a statement." }] },
    { id: "work", role: "assistant", content: [
      { type: "text", text: "Checking the records." },
      { type: "tool-call", toolName: "run_query", isError: true, result: { error: "Query failed." } },
      { type: "tool-call", toolName: "correct_movement", approval: { isAutomatic: false } },
    ] },
    { id: "answer", role: "assistant", content: [{ type: "text", text: "One correction needs a decision." }] },
  ], false);
  expect(turn?.steps.map((step) => step.status)).toEqual(["failed", "waiting"]);
  expect(turn?.answer).toBe("One correction needs a decision.");
  expect(turn?.answerId).toBe("answer");
});
