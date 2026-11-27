import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useAuiState } from "@assistant-ui/react";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getBezierPath,
  getStraightPath,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { FileText } from "lucide-react";
import { askAgent } from "../ask";
import { formatPaise } from "../format";
import { Orb } from "../Orb";
import type { ProjectionPayload } from "../projection";
import { parseVerdictReceipt } from "../projectionReceipt";
import { displayText } from "./display-text";
import { stepSummary, type StepSummary } from "./flow-steps";
import "./flow.css";

type Part = {
  type: string;
  text?: string;
  toolName?: string;
  toolCallId?: string;
  args?: unknown;
  input?: unknown;
  result?: unknown;
  isError?: boolean;
  status?: { type?: string };
  name?: string;
  data?: unknown;
};

type Message = {
  id: string;
  role: string;
  content: readonly Part[];
  createdAt?: Date;
  metadata?: { custom?: { server_id?: string } };
};

export type FlowStep = {
  id: string;
  toolName: string;
  args: unknown;
  result: unknown;
  status: "running" | "done" | "failed";
};

export type FlowTurn = {
  id: string;
  answerId: string | null;
  question: string;
  file: string | null;
  at: Date | null;
  doneAt: Date | null;
  steps: FlowStep[];
  answer: string;
  receipt: ProjectionPayload | null;
  running: boolean;
};

type Branch = { key: string; kind: string; text: string; run: () => void };

const VERDICT: Record<string, string> = {
  yes: "Yes",
  "yes-but": "Yes, with a change",
  no: "No",
};

const COBALT = "#2b59ff";
const CYAN = "#1ec8a5";
const LIME = "#d4ff3a";
const PRICE_STEP = 50_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function dateOf(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function messageId(message: Message): string {
  const server = message.metadata?.custom?.server_id;
  return typeof server === "string" && server ? server : message.id;
}

function findReceipt(value: unknown, depth = 0): ProjectionPayload | null {
  if (!value || typeof value === "object" || depth > 4) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findReceipt(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const direct = parseVerdictReceipt(value);
  if (direct) return direct;
  for (const item of Object.values(value)) {
    const found = findReceipt(item, depth + 1);
    if (found) return found;
  }
  return null;
}

function receiptFromPart(part: Part): ProjectionPayload | null {
  if (isRecord(part.data) && part.data.card === "projection") return parseVerdictReceipt(part.data);
  const nested = part.data === undefined ? null : findReceipt(part.data);
  if (nested) return nested;
  return part.result === undefined ? null : findReceipt(part.result);
}

function toolOf(part: Part): Omit<FlowStep, "id"> | null {
  const name = part.type === "tool-call" ? (part.toolName ?? null) : part.type.startsWith("tool-") ? part.type.slice(5) : null;
  if (!name) return null;
  const res = isRecord(part.result) ? part.result : null;
  const failed =
    part.status?.type === "incomplete" ||
    part.status?.type === "requires-action" ||
    part.isError === true ||
    (res !== null &&
      (res.ok === false ||
        res.status === "error" ||
        (typeof res.error === "string" && res.error.trim().length > 0)));
  return {
    toolName: name,
    args: part.args ?? part.input,
    result: part.result,
    status: failed ? "failed" : part.result === undefined ? "running" : "done",
  };
}

function statementOf(part: Part): string | null {
  const data = isRecord(part.data) ? part.data : null;
  if (!data) return null;
  if (part.type !== "data-statement" && !(part.type === "data" && part.name === "statement")) return null;
  return typeof data.filename === "string" && data.filename ? data.filename : "statement";
}

function toTurns(messages: readonly Message[], running: boolean): FlowTurn[] {
  const turns: FlowTurn[] = [];
  let current: FlowTurn | null = null;
  for (const message of messages) {
    if (message.role === "user") {
      const text = message.content.filter((p) => p.type === "text").map((p) => p.text ?? "").join(" ").trim();
      current = {
        id: messageId(message),
        answerId: null,
        question: text,
        file: message.content.map(statementOf).find(Boolean) ?? null,
        at: dateOf(message.createdAt),
        doneAt: null,
        steps: [],
        answer: "",
        receipt: null,
        running: false,
      };
      turns.push(current);
      continue;
    }
    if (!current) {
      current = {
        id: messageId(message),
        answerId: null,
        question: "The agent started",
        file: null,
        at: dateOf(message.createdAt),
        doneAt: null,
        steps: [],
        answer: "",
        receipt: null,
        running: false,
      };
      turns.push(current);
    }
    current.answerId ??= messageId(message);
    current.doneAt ??= dateOf(message.createdAt);
    for (const part of message.content) {
      const tool = toolOf(part);
      if (tool) current.steps.push({ id: part.toolCallId ?? `${messageId(message)}-${current.steps.length}`, ...tool });
      if (part.type === "text" && part.text?.trim()) {
        current.answer = current.answer ? `${current.answer}\n${part.text}` : part.text;
      }
      const isProjectionCard = isRecord(part.data) && part.data.card === "projection";
      const strong = isProjectionCard ? parseVerdictReceipt(part.data) : null;
      if (strong) current.receipt = strong;
      else if (!isProjectionCard && !current.receipt) {
        const receipt = receiptFromPart(part);
        if (receipt) current.receipt = receipt;
      }
    }
  }
  if (running && turns.length) turns[turns.length - 1]!.running = true;
  return turns;
}

const clockTime = (date: Date | null): string =>
  date
    ? date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase().replace(/\u202f/g, " ")
    : "";

function duration(from: Date | null, to: Date | null): string | null {
  if (!from || !to) return null;
  const ms = to.getTime() - from.getTime();
  if (!(ms >= 1000 && ms < 3_600_000)) return null;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const w = Math.round(s);
  return `${Math.floor(w / 60)}m ${w % 60}s`;
}

function firstSentence(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return (/^(.+?[.!?])(\s|$)/.exec(clean)?.[1] ?? clean).slice(0, 200);
}

const stripMarks = (text: string): string => text.replace(/[*_`#>]/g, "").replace(/\s+/g, " ");

function markedText(text: string): ReactNode[] {
  return displayText(text)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/(?:\|[^|\n]*){2,}\|/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .split(/\*\*(.+?)\*\*/g)
    .map((chunk, index) => (index % 2 === 1 ? <b key={index}>{stripMarks(chunk)}</b> : stripMarks(chunk)));
}

const percentText = (v: unknown): string => (typeof v === "number" && Number.isFinite(v) ? `${Math.round(v * 100)}%` : "—");
const lowestText = (r: ProjectionPayload | null): string => (r?.median_low?.paise == null ? "—" : formatPaise(r.median_low.paise));

function saferText(receipt: ProjectionPayload | null): string {
  const date = receipt?.tradeoffs?.[0]?.date;
  if (!date) return "—";
  const parsed = new Date(`${date.slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? displayText(date) : parsed.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function branchesOf(
  receipt: ProjectionPayload | null,
  answerId: string | null,
  onOpenChat?: (messageId: string) => void,
): Branch[] {
  if (!receipt) return [];
  const branches: Branch[] = [];
  for (const tradeoff of (receipt.tradeoffs ?? []).slice(0, 2)) {
    const detail = displayText(String(tradeoff.detail ?? "")).trim();
    const kind = displayText(String(tradeoff.kind ?? "")).replaceAll("_", " ").trim();
    branches.push({
      key: `${tradeoff.kind}-${branches.length}`,
      kind: kind ? kind[0]!.toUpperCase() + kind.slice(1) : "Option",
      text: detail || "Tell me about this option",
      run: () => askAgent(`Tell me more about this option: ${detail || "this option"}`),
    });
  }
  const sources = receipt.sources?.length ?? 0;
  if (sources > 0 && answerId && onOpenChat) {
    branches.push({
      key: "sources",
      kind: "Sources",
      text: `Show the ${sources} source ${sources === 1 ? "row" : "rows"}`,
      run: () => onOpenChat(answerId),
    });
  }
  return branches;
}

function QuestionCard({ turn }: { turn: FlowTurn }) {
  const time = clockTime(turn.at);
  return (
    <article className="flow-q">
      <span className="flow-q-k">{time ? `You · ${time}` : "You"}</span>
      <p>{displayText(turn.question || "A photo or voice note")}</p>
      {turn.file && (
        <span className="flow-file">
          <FileText size={14} strokeWidth={2} aria-hidden="true" />
          {displayText(turn.file)}
        </span>
      )}
    </article>
  );
}

function StepCard({ step }: { step: FlowStep }) {
  const summary = stepSummary(step.toolName, step.args, step.result);
  const tone: StepSummary["tone"] = step.status === "failed" ? "warn" : step.status === "running" ? "running" : "done";
  return (
    <article className={tone === "done" ? "flow-step" : `flow-step ${tone}`}>
      <div className="flow-step-head">
        <span className="flow-dot" aria-hidden="true" />
        <b className="flow-step-title">{summary.title}</b>
      </div>
      <span className="flow-step-id">{summary.id}</span>
      {summary.rows.length > 0 && (
        <dl className="flow-step-dl">
          {summary.rows.map((row, index) => (
            <div key={`${index}-${row.label}`}>
              <dt>{row.label}</dt>
              <dd className={row.warn ? "warn" : undefined}>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </article>
  );
}

function TryCard({
  receipt,
  answerId,
  onOpenChat,
}: {
  receipt: ProjectionPayload;
  answerId: string | null;
  onOpenChat?: (messageId: string) => void;
}) {
  const hypothetical = (receipt.hypothetical ?? {}) as NonNullable<ProjectionPayload["hypothetical"]>;
  const original = typeof hypothetical.amount_paise === "number" && hypothetical.amount_paise > 0 ? hypothetical.amount_paise : null;
  const [price, setPrice] = useState(original ?? 0);
  if (original === null) return null;
  const min = Math.max(PRICE_STEP, Math.round((original * 0.25) / PRICE_STEP) * PRICE_STEP);
  const max = Math.max(min + PRICE_STEP, Math.round((original * 2) / PRICE_STEP) * PRICE_STEP);
  const value = Math.min(max, Math.max(min, price));
  const commit = () => {
    askAgent(`What if it costs ${formatPaise(value)} instead?`, { send: false });
    if (answerId) onOpenChat?.(answerId);
  };
  return (
    <div className="flow-try">
      <div className="flow-step-head">
        <span className="flow-dot" aria-hidden="true" />
        <b className="flow-step-title">Try another price</b>
        <span className="flow-step-id flow-try-note">re-runs the projection</span>
      </div>
      <div className="flow-try-row">
        <span>Price</span>
        <input
          type="range"
          className="flow-range nodrag nopan"
          min={min}
          max={max}
          step={PRICE_STEP}
          value={value}
          aria-label="Price to try"
          onChange={(event) => setPrice(Number(event.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
        />
        <span className="flow-try-value">{formatPaise(value)}</span>
      </div>
    </div>
  );
}

function AnswerCard({ turn, onOpenChat }: { turn: FlowTurn; onOpenChat?: (messageId: string) => void }) {
  const receipt = turn.receipt;
  const verdict = receipt?.verdict ? VERDICT[receipt.verdict] : null;
  const sources = receipt?.sources?.length ?? 0;
  const meta = sources > 0 ? `${sources} ${sources === 1 ? "source" : "sources"}` : (duration(turn.at, turn.doneAt) ?? "");
  const body = verdict
    ? firstSentence(turn.answer) || displayText(receipt?.verdict_reason ?? "") || "…"
    : turn.running
      ? "…"
      : turn.answer || "No answer yet.";
  return (
    <article className={verdict ? "flow-a verdict" : "flow-a"}>
      <div className="flow-a-head">
        <Orb size={16} live={turn.running} thinking={turn.running} />
        <span>{turn.running ? "Working…" : "Answer"}</span>
        <span className="flow-a-meta">{meta}</span>
      </div>
      {verdict ? (
        <>
          <b className="flow-a-verdict">{verdict}</b>
          <p className="flow-a-body">{markedText(body)}</p>
          <div className="flow-a-facts">
            <div><small>Floor holds</small><b>{percentText(receipt?.floor_probability)}</b></div>
            <div><small>Lowest</small><b>{lowestText(receipt)}</b></div>
            <div><small>Safer</small><b>{saferText(receipt)}</b></div>
          </div>
        </>
      ) : (
        <p className="flow-a-body">{markedText(body)}</p>
      )}
      {onOpenChat && !turn.running && turn.answerId && (
        <button type="button" className="flow-a-more nodrag nopan" onClick={() => onOpenChat(turn.answerId!)}>
          Open in chat
        </button>
      )}
    </article>
  );
}

type QuestionNodeData = { turn: FlowTurn };
type StepNodeData = { step: FlowStep };
type AnswerNodeData = { turn: FlowTurn; hasVerdict: boolean; onOpenChat?: (messageId: string) => void };
type TryNodeData = { receipt: ProjectionPayload; answerId: string | null; onOpenChat?: (messageId: string) => void };
type BranchNodeData = { branch: Branch };

type FlowNode =
  | Node<QuestionNodeData, "question">
  | Node<StepNodeData, "step">
  | Node<AnswerNodeData, "answer">
  | Node<TryNodeData, "try">
  | Node<BranchNodeData, "branch">;

type FlowEdgeData = {
  gradient?: readonly [string, string];
  stroke?: string;
  dashed?: boolean;
  live?: boolean;
  straight?: boolean;
  directLabel?: string;
};

export type FlowEdgeType = Edge<FlowEdgeData, "flow">;

function QuestionNode({ data }: NodeProps<Node<QuestionNodeData, "question">>) {
  return (
    <div className="flow-node-box">
      <Handle id="prev" type="target" position={Position.Top} className="flow-handle-subtle" isConnectable={false} />
      <QuestionCard turn={data.turn} />
      <Handle id="out" type="source" position={Position.Right} className="flow-handle flow-handle-cobalt" isConnectable={false} />
      <Handle id="next" type="source" position={Position.Bottom} className="flow-handle-subtle" isConnectable={false} />
    </div>
  );
}

function StepNode({ data }: NodeProps<Node<StepNodeData, "step">>) {
  return (
    <div className="flow-node-box">
      <Handle id="in" type="target" position={Position.Left} className="flow-handle flow-handle-cyan" isConnectable={false} />
      <StepCard step={data.step} />
      <Handle id="out" type="source" position={Position.Right} className="flow-handle flow-handle-cyan" isConnectable={false} />
    </div>
  );
}

function AnswerNode({ data }: NodeProps<Node<AnswerNodeData, "answer">>) {
  return (
    <div className="flow-node-box">
      <Handle id="in" type="target" position={Position.Left} className="flow-handle flow-handle-lime" isConnectable={false} />
      <AnswerCard turn={data.turn} onOpenChat={data.onOpenChat} />
      <Handle id="branch" type="source" position={Position.Right} className="flow-handle-subtle" isConnectable={false} />
      <Handle id="try" type="source" position={Position.Bottom} className="flow-handle-subtle" isConnectable={false} />
    </div>
  );
}

function TryNode({ data }: NodeProps<Node<TryNodeData, "try">>) {
  return (
    <div className="flow-node-box">
      <Handle id="in" type="target" position={Position.Top} className="flow-handle-subtle" isConnectable={false} />
      <TryCard receipt={data.receipt} answerId={data.answerId} onOpenChat={data.onOpenChat} />
    </div>
  );
}

function BranchNode({ data }: NodeProps<Node<BranchNodeData, "branch">>) {
  return (
    <div className="flow-node-box">
      <Handle id="in" type="target" position={Position.Left} className="flow-handle-subtle" isConnectable={false} />
      <button type="button" className="flow-branch nodrag nopan" onClick={data.branch.run}>
        <small>{data.branch.kind}</small>
        <b>{data.branch.text}</b>
      </button>
    </div>
  );
}

function FlowEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps<FlowEdgeType>) {
  const gradId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [path, labelX, labelY] = data?.straight
    ? getStraightPath({ sourceX, sourceY, targetX, targetY })
    : getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const gradient = data?.gradient;
  const stroke = gradient ? `url(#${gradId})` : (data?.stroke ?? "rgba(255,255,255,.25)");
  return (
    <>
      {gradient && (
        <defs>
          <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1={sourceX} y1={sourceY} x2={targetX} y2={targetY}>
            <stop offset="0" stopColor={gradient[0]} />
            <stop offset="1" stopColor={gradient[1]} />
          </linearGradient>
        </defs>
      )}
      <BaseEdge
        path={path}
        className={data?.live ? "flow-wire live" : "flow-wire"}
        style={{
          stroke,
          strokeWidth: 2,
          strokeDasharray: data?.dashed ? "4 6" : undefined,
        }}
      />
      {data?.directLabel && (
        <EdgeLabelRenderer>
          <span
            className="flow-direct"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {data.directLabel}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const NODE_TYPES = { question: QuestionNode, step: StepNode, answer: AnswerNode, try: TryNode, branch: BranchNode };
const EDGE_TYPES = { flow: FlowEdge };

// eslint-disable-next-line react-refresh/only-export-components
export function buildGraph(
  turns: readonly FlowTurn[],
  onOpenChat?: (messageId: string) => void,
): { nodes: FlowNode[]; edges: FlowEdgeType[] } {
  const nodes: FlowNode[] = [];
  const edges: FlowEdgeType[] = [];
  const anySteps = turns.some((turn) => turn.steps.length > 0);
  const Q_X = 0;
  const STEP_X = 360;
  const ANS_X = anySteps ? 740 : 520;
  const BRANCH_X = ANS_X + 490;
  let cursorY = 0;

  turns.forEach((turn, turnIndex) => {
    const branches = branchesOf(turn.receipt, turn.answerId, onOpenChat);
    const hypothetical = turn.receipt?.hypothetical;
    const hasTry = Boolean(turn.receipt && Array.isArray(turn.receipt.curve) && isRecord(hypothetical) && typeof hypothetical.amount_paise === "number" && hypothetical.amount_paise > 0);
    const stepsH = turn.steps.length > 0 ? turn.steps.length * 145 - 25 : 0;
    const ansBaseH = turn.receipt?.verdict ? 260 : 190;
    const ansTotalH = ansBaseH + (hasTry ? 115 : 0);
    const branchH = branches.length > 0 ? branches.length * 88 - 16 : 0;
    const turnH = Math.max(120, stepsH, ansTotalH, branchH);

    const qId = `q-${turn.id}`;
    const qY = cursorY + Math.max(0, (turnH - 110) / 2);
    nodes.push({ id: qId, type: "question", position: { x: Q_X, y: qY }, style: { width: 280 }, data: { turn } });

    const ansId = `a-${turn.id}`;
    const ansY = cursorY + Math.max(0, (turnH - ansTotalH) / 2);
    nodes.push({
      id: ansId,
      type: "answer",
      position: { x: ANS_X, y: ansY },
      style: { width: 420 },
      data: { turn, hasVerdict: Boolean(turn.receipt?.verdict), onOpenChat },
    });

    const live = turnIndex === turns.length - 1 && turn.running;
    if (turn.steps.length === 0) {
      edges.push({
        id: `${qId}-${ansId}`,
        source: qId,
        sourceHandle: "out",
        target: ansId,
        targetHandle: "in",
        type: "flow",
        data: { gradient: [COBALT, LIME], straight: true, live, directLabel: "answered from the conversation" },
      });
    } else {
      const stepStartY = cursorY + Math.max(0, (turnH - stepsH) / 2);
      turn.steps.forEach((step, index) => {
        const stepId = `step-${turn.id}-${step.id}-${index}`;
        nodes.push({
          id: stepId,
          type: "step",
          position: { x: STEP_X, y: stepStartY + index * 145 },
          style: { width: 300 },
          data: { step },
        });
        edges.push(
          {
            id: `${qId}-${stepId}`,
            source: qId,
            sourceHandle: "out",
            target: stepId,
            targetHandle: "in",
            type: "flow",
            data: { gradient: [COBALT, CYAN], live },
          },
          {
            id: `${stepId}-${ansId}`,
            source: stepId,
            sourceHandle: "out",
            target: ansId,
            targetHandle: "in",
            type: "flow",
            data: { gradient: [CYAN, LIME], live },
          },
        );
      });
    }

    if (hasTry && turn.receipt) {
      const tryId = `try-${turn.id}`;
      nodes.push({
        id: tryId,
        type: "try",
        position: { x: ANS_X, y: ansY + ansBaseH + 24 },
        style: { width: 420 },
        data: { receipt: turn.receipt, answerId: turn.answerId, onOpenChat },
      });
      edges.push({
        id: `${ansId}-${tryId}`,
        source: ansId,
        sourceHandle: "try",
        target: tryId,
        targetHandle: "in",
        type: "flow",
        data: { straight: true, dashed: true, stroke: "rgba(255,255,255,.28)" },
      });
    }

    branches.forEach((branch, index) => {
      const bId = `branch-${turn.id}-${branch.key}`;
      nodes.push({
        id: bId,
        type: "branch",
        position: { x: BRANCH_X, y: ansY + index * 88 },
        style: { width: 190 },
        data: { branch },
      });
      edges.push({
        id: `${ansId}-${bId}`,
        source: ansId,
        sourceHandle: "branch",
        target: bId,
        targetHandle: "in",
        type: "flow",
        data: { dashed: true, stroke: "rgba(255,255,255,.28)" },
      });
    });

    if (turnIndex > 0) {
      const prevQId = `q-${turns[turnIndex - 1]!.id}`;
      edges.push({
        id: `${prevQId}-${qId}`,
        source: prevQId,
        sourceHandle: "next",
        target: qId,
        targetHandle: "prev",
        type: "flow",
        data: { straight: true, dashed: true, stroke: "rgba(255,255,255,.16)" },
      });
    }

    cursorY += turnH + 72;
  });

  return { nodes, edges };
}

function FlowCanvas({ fit, onOpenChat }: { fit: boolean; onOpenChat?: (messageId: string) => void }) {
  const messages = useAuiState((state) => state.thread.messages) as unknown as readonly Message[];
  const running = useAuiState((state) => state.thread.isRunning);
  const turns = useMemo(() => toTurns(messages, running), [messages, running]);
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 860px)").matches);
  const { fitView } = useReactFlow();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    const query = window.matchMedia("(max-width: 860px)");
    const update = () => setCompact(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const { nodes, edges } = useMemo(() => buildGraph(turns, onOpenChat), [turns, onOpenChat]);

  useEffect(() => {
    if (!compact && nodes.length > 0) {
      void fitView({ padding: 0.16, duration: reducedMotion ? 0 : 220 });
    }
  }, [fit, compact, nodes.length, fitView, reducedMotion]);

  if (!turns.length) {
    return (
      <div className="flow-empty">
        <Orb size={56} />
        <p>Ask something in Chat and its work shows up here as a graph.</p>
      </div>
    );
  }

  if (compact) {
    return (
      <div className="flow-mobile" aria-label="The agent's work, as a list">
        {turns.map((turn) => {
          const branches = branchesOf(turn.receipt, turn.answerId, onOpenChat);
          return (
            <section key={turn.id} className="flow-mobile-turn">
              <QuestionCard turn={turn} />
              {turn.steps.map((step) => (
                <StepCard key={step.id} step={step} />
              ))}
              <AnswerCard turn={turn} onOpenChat={onOpenChat} />
              {branches.map((branch) => (
                <button key={branch.key} type="button" className="flow-branch" onClick={branch.run}>
                  <small>{branch.kind}</small>
                  <b>{branch.text}</b>
                </button>
              ))}
            </section>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flow-shell flow-graph">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        proOptions={{ hideAttribution: true }}
        fitView
        fitViewOptions={{ padding: 0.16 }}
        minZoom={0.35}
        maxZoom={1.6}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        panOnScroll
        zoomOnPinch
        aria-label="The agent's work, as a graph"
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="rgba(255, 255, 255, 0.08)" />
        <Controls showInteractive={false} />
        <MiniMap
          className="flow-minimap"
          pannable
          zoomable
          maskColor="rgba(14, 15, 12, 0.68)"
          nodeColor={(node) => {
            if (node.type === "question") return COBALT;
            if (node.type === "answer" && (node.data as AnswerNodeData).hasVerdict) return LIME;
            if (node.type === "branch") return "transparent";
            return "#282b23";
          }}
          nodeStrokeColor={(node) => (node.type === "branch" ? "rgba(255,255,255,0.35)" : "transparent")}
        />
      </ReactFlow>
    </div>
  );
}

export function FlowView({ fit = false, onOpenChat }: { fit?: boolean; onOpenChat?: (messageId: string) => void }) {
  return (
    <ReactFlowProvider>
      <FlowCanvas fit={fit} onOpenChat={onOpenChat} />
    </ReactFlowProvider>
  );
}
