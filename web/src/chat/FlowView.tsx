import { createContext, useContext, useEffect, useEffectEvent, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuiState, type ToolCallMessagePartStatus } from "@assistant-ui/react";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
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
import { ArrowLeft, ChevronRight, FileText, Workflow } from "lucide-react";
import { toolErrorMessage, toolOutcome, toolOutcomeMeta, type ToolOutcome } from "../components/tool-fallback.aui";
import { askAgent } from "../ask";
import { sentAt } from "../components/thread.aui";
import { clockTime, formatPaise } from "../format";
import { Orb } from "../Orb";
import type { ProjectionPayload } from "../projection";
import { parseVerdictReceipt } from "../projectionReceipt";
import { displayText } from "./display-text";
import { stepSummary } from "./flow-steps";
import { toolLabel } from "./tool-copy";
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
  status?: ToolCallMessagePartStatus;
  approval?: { approved?: boolean; resolution?: unknown; isAutomatic?: boolean };
  interrupt?: unknown;
  name?: string;
  data?: unknown;
};

type Message = {
  id: string;
  role: string;
  content: readonly Part[];
  createdAt?: Date;
  metadata?: {
    custom?: { server_id?: string; created_at?: string };
    timing?: { streamStartTime?: number; totalStreamTime?: number };
  };
};

export type FlowStep = {
  id: string;
  toolName: string;
  args: unknown;
  result: unknown;
  status: ToolOutcome;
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
const FLOW_FIT = { padding: { x: 28, top: 28, bottom: 128 }, maxZoom: 1 } as const;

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
  if (!value || typeof value !== "object" || depth > 4) return null;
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
  const outcome = toolOutcome(part);
  const waiting = part.interrupt !== undefined || (
    part.approval && part.approval.approved === undefined &&
    part.approval.resolution === undefined && !part.approval.isAutomatic
  );
  return {
    toolName: name,
    args: part.args ?? part.input,
    result: part.result,
    status: waiting && part.result === undefined && (outcome === "complete" || outcome === "running")
      ? "waiting"
      : outcome === "complete" && part.result === undefined ? "running" : outcome,
  };
}

function statementOf(part: Part): string | null {
  const data = isRecord(part.data) ? part.data : null;
  if (!data) return null;
  if (part.type !== "data-statement" && !(part.type === "data" && part.name === "statement")) return null;
  return typeof data.filename === "string" && data.filename ? data.filename : "statement";
}

// eslint-disable-next-line react-refresh/only-export-components
export function toTurns(messages: readonly Message[], running: boolean): FlowTurn[] {
  const turns: FlowTurn[] = [];
  let current: FlowTurn | null = null;
  for (const message of messages) {
    if (message.role === "user") {
      const text = message.content.filter((p) => p.type === "text").map((p) => p.text ?? "").join(" ").trim();
      current = {
        id: message.id,
        answerId: null,
        question: text,
        file: message.content.map(statementOf).find(Boolean) ?? null,
        at: dateOf(sentAt(message)),
        doneAt: null,
        steps: [],
        answer: "",
        receipt: null,
        running: false,
      };
      turns.push(current);
      continue;
    }
    if (message.role !== "assistant") continue;
    if (!current) {
      current = {
        id: message.id,
        answerId: null,
        question: "The agent started",
        file: null,
        at: dateOf(sentAt(message)),
        doneAt: null,
        steps: [],
        answer: "",
        receipt: null,
        running: false,
      };
      turns.push(current);
    }
    current.answerId = messageId(message);
    const timing = message.metadata?.timing;
    const ended =
      timing?.streamStartTime !== undefined && timing.totalStreamTime !== undefined
        ? timing.streamStartTime + timing.totalStreamTime
        : message.createdAt;
    current.doneAt = dateOf(ended) ?? current.doneAt;
    for (const part of message.content) {
      const tool = toolOf(part);
      if (tool) {
        current.steps.push({ id: part.toolCallId ?? `${messageId(message)}-${current.steps.length}`, ...tool });
        current.answer = "";
      }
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
  for (const turn of turns) {
    if (turn.running) continue;
    for (const step of turn.steps) {
      if (step.status === "running") step.status = "unconfirmed";
    }
  }
  return turns;
}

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

const needsReview = (step: FlowStep) => step.status !== "complete" && step.status !== "running";
const stepCount = (steps: readonly FlowStep[]) => `${steps.length} ${steps.length === 1 ? "step" : "steps"}`;

function WorkCard({ steps, onInspect }: { steps: FlowStep[]; onInspect: () => void }) {
  const complete = steps.filter((step) => step.status === "complete").length;
  const issues = steps.filter(needsReview).length;
  const active = steps.length - complete - issues;
  return (
    <article className="flow-work">
      <span className="flow-work-label"><Workflow size={16} aria-hidden="true" /> Tool activity</span>
      <strong>{steps.length > 0 ? stepCount(steps) : "Starting…"}</strong>
      {steps.length > 0 && (
        <>
          <p className="flow-work-status">
            {complete > 0 && <span>{complete} complete</span>}
            {active > 0 && <span>{active} running</span>}
            {issues > 0 && <span className="flow-work-issues">{issues} to review</span>}
          </p>
          <button type="button" className="flow-work-button nodrag nopan" onClick={onInspect}>
            Inspect steps <ChevronRight size={15} aria-hidden="true" />
          </button>
        </>
      )}
    </article>
  );
}

function StepDetail({ step, index }: { step: FlowStep; index: number }) {
  const summary = stepSummary(step.toolName, step.args, step.result);
  const status = step.status === "waiting" ? "Needs input" : toolOutcomeMeta(step.status) ?? "Complete";
  const error = needsReview(step) ? toolErrorMessage(step.result) : null;
  return (
    <details className="flow-inspector-step" data-status={step.status}>
      <summary>
        <span className="flow-step-index">{index + 1}</span>
        <strong>{step.status === "complete" ? summary.title : toolLabel(step.toolName)}</strong>
        <span className="flow-step-status">{status}</span>
        <ChevronRight size={15} aria-hidden="true" />
      </summary>
      <div className="flow-inspector-details">
        <code className="flow-step-id">{summary.id}</code>
        {error && <p className="flow-work-issues">{displayText(error)}</p>}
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
      </div>
    </details>
  );
}

function WorkInspector({ turn, onClose, onOpenChat }: {
  turn: FlowTurn;
  onClose: () => void;
  onOpenChat?: (messageId: string) => void;
}) {
  const [issuesOnly, setIssuesOnly] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const issues = turn.steps.filter(needsReview).length;
  const filtered = issuesOnly && issues > 0;
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className="flow-inspector" aria-labelledby="flow-inspector-title">
      <div className="flow-inspector-inner">
        <div className="flow-inspector-actions">
          <button type="button" className="flow-back" onClick={onClose}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to flow
          </button>
          {onOpenChat && turn.answerId && (
            <button type="button" className="flow-work-button" onClick={() => onOpenChat(turn.answerId!)}>
              Open in chat
            </button>
          )}
        </div>
        <div className="flow-inspector-header">
          <div>
            <h2 id="flow-inspector-title" ref={heading} tabIndex={-1}>Tool activity</h2>
            <p>{stepCount(turn.steps)} · {displayText(firstSentence(turn.question || turn.file || "This turn"))}</p>
          </div>
          {issues > 0 && (
            <button type="button" className="flow-work-button" aria-pressed={filtered} onClick={() => setIssuesOnly(!filtered)}>
              Needs review ({issues})
            </button>
          )}
        </div>
        <div className="flow-inspector-steps">
          {turn.steps.map((step, index) => !filtered || needsReview(step)
            ? <StepDetail key={`${step.id}-${index}`} step={step} index={index} />
            : null)}
        </div>
      </div>
    </section>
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
        <span className="flow-step-id flow-try-note">opens a draft in Chat</span>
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
          onKeyUp={(event) => {
            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) {
              commit();
            }
          }}
        />
        <span className="flow-try-value">{formatPaise(value)}</span>
      </div>
    </div>
  );
}

function AnswerCard({ turn, onOpenChat }: { turn: FlowTurn; onOpenChat?: (messageId: string) => void }) {
  const receipt = turn.running ? null : turn.receipt;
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

type FlowNode = Node<{ branchIndex?: number }, "question" | "work" | "answer" | "try" | "branch">;
const FlowNodeContent = createContext<{
  turn: FlowTurn;
  receipt: ProjectionPayload | null;
  branches: Branch[];
  onInspect: () => void;
  onOpenChat?: (messageId: string) => void;
} | null>(null);

function useFlowNodeContent() {
  const content = useContext(FlowNodeContent);
  if (!content) throw new Error("Flow nodes require a turn.");
  return content;
}

type FlowEdgeData = {
  gradient?: readonly [string, string];
  stroke?: string;
  dashed?: boolean;
  straight?: boolean;
  directLabel?: string;
};

export type FlowEdgeType = Edge<FlowEdgeData, "flow">;

function QuestionNode() {
  const { turn } = useFlowNodeContent();
  return (
    <div className="flow-node-box">
      <QuestionCard turn={turn} />
      <Handle id="out" type="source" position={Position.Right} className="flow-handle flow-handle-cobalt" isConnectable={false} />
    </div>
  );
}

function WorkNode() {
  const { turn, onInspect } = useFlowNodeContent();
  return (
    <div className="flow-node-box">
      <Handle id="in" type="target" position={Position.Left} className="flow-handle flow-handle-cyan" isConnectable={false} />
      <WorkCard steps={turn.steps} onInspect={onInspect} />
      <Handle id="out" type="source" position={Position.Right} className="flow-handle flow-handle-cyan" isConnectable={false} />
    </div>
  );
}

function AnswerNode() {
  const { turn, onOpenChat } = useFlowNodeContent();
  return (
    <div className="flow-node-box">
      <Handle id="in" type="target" position={Position.Left} className="flow-handle flow-handle-lime" isConnectable={false} />
      <AnswerCard turn={turn} onOpenChat={onOpenChat} />
      <Handle id="branch" type="source" position={Position.Right} className="flow-handle-subtle" isConnectable={false} />
      <Handle id="try" type="source" position={Position.Bottom} className="flow-handle-subtle" isConnectable={false} />
    </div>
  );
}

function TryNode() {
  const { turn, receipt, onOpenChat } = useFlowNodeContent();
  return (
    <div className="flow-node-box">
      <Handle id="in" type="target" position={Position.Top} className="flow-handle-subtle" isConnectable={false} />
      {receipt && <TryCard receipt={receipt} answerId={turn.answerId} onOpenChat={onOpenChat} />}
    </div>
  );
}

function BranchNode({ data }: NodeProps<FlowNode>) {
  const { branches } = useFlowNodeContent();
  const branch = branches[data.branchIndex ?? -1];
  if (!branch) return null;
  return (
    <div className="flow-node-box">
      <Handle id="in" type="target" position={Position.Left} className="flow-handle-subtle" isConnectable={false} />
      <button type="button" className="flow-branch nodrag nopan" onClick={branch.run}>
        <small>{branch.kind}</small>
        <b>{branch.text}</b>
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
        className={gradient ? "flow-wire flow-route" : "flow-wire"}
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

const NODE_TYPES = { question: QuestionNode, work: WorkNode, answer: AnswerNode, try: TryNode, branch: BranchNode };
const EDGE_TYPES = { flow: FlowEdge };

// eslint-disable-next-line react-refresh/only-export-components
export function buildGraph({ turnId, hasWork, hasTry, branchCount }: {
  turnId: string;
  hasWork: boolean;
  hasTry: boolean;
  branchCount: number;
}): { nodes: FlowNode[]; edges: FlowEdgeType[] } {
  const qId = `q-${turnId}`;
  const ansId = `a-${turnId}`;
  const workId = `work-${turnId}`;
  const ansX = hasWork ? 588 : 480;
  const origin: [number, number] = [0, 0.5];
  const nodes: FlowNode[] = [{
    id: qId, type: "question", position: { x: 0, y: 0 }, origin,
    style: { width: 254 }, data: {},
  }];
  const edges: FlowEdgeType[] = [];
  const connect = (source: string, target: string, gradient: readonly [string, string], directLabel?: string) => {
    edges.push({
      id: `${source}-${target}`, source, sourceHandle: "out", target, targetHandle: "in",
      type: "flow", data: { gradient, straight: true, directLabel },
    });
  };

  if (hasWork) {
    nodes.push({
      id: workId, type: "work", position: { x: 310, y: 0 }, origin,
      style: { width: 222 }, data: {},
    });
    connect(qId, workId, [COBALT, CYAN]);
    connect(workId, ansId, [CYAN, LIME]);
  } else {
    connect(qId, ansId, [COBALT, LIME], "answered from the conversation");
  }

  nodes.push({
    id: ansId, type: "answer", position: { x: ansX, y: 0 }, origin,
    style: { width: 370 }, data: {},
  });

  if (hasTry) {
    const tryId = `try-${turnId}`;
    nodes.push({
      id: tryId, type: "try", position: { x: ansX, y: 155 },
      style: { width: 370 }, data: {},
    });
    edges.push({
      id: `${ansId}-${tryId}`, source: ansId, sourceHandle: "try", target: tryId, targetHandle: "in",
      type: "flow", data: { straight: true, dashed: true, stroke: "rgba(255,255,255,.28)" },
    });
  }

  for (let index = 0; index < branchCount; index++) {
    const id = `branch-${turnId}-${index}`;
    nodes.push({
      id, type: "branch", origin, position: { x: ansX + 428, y: (index - (branchCount - 1) / 2) * 104 },
      style: { width: 190 }, data: { branchIndex: index },
    });
    edges.push({
      id: `${ansId}-${id}`, source: ansId, sourceHandle: "branch", target: id, targetHandle: "in",
      type: "flow", data: { dashed: true, stroke: "rgba(255,255,255,.28)" },
    });
  }
  return { nodes, edges };
}

function FlowCanvas({ turn, onInspect, onOpenChat }: {
  turn: FlowTurn;
  onInspect: () => void;
  onOpenChat?: (messageId: string) => void;
}) {
  const { fitView } = useReactFlow();
  const { id: turnId, running } = turn;
  const receipt = running ? null : turn.receipt;
  const branches = branchesOf(receipt, turn.answerId, onOpenChat);
  const branchCount = branches.length;
  const hasWork = running || turn.steps.length > 0;
  const hasTry = (receipt?.hypothetical?.amount_paise ?? 0) > 0;
  // Replacing node objects clears React Flow's measurements and hides the nodes until remeasured.
  const { nodes, edges } = useMemo(
    () => buildGraph({ turnId, hasWork, hasTry, branchCount }),
    [turnId, hasWork, hasTry, branchCount],
  );

  const fitLayout = useEffectEvent(() => { void fitView(FLOW_FIT); });
  useEffect(() => {
    fitLayout();
  }, [nodes]);

  return (
    <FlowNodeContent.Provider value={{ turn, receipt, branches, onInspect, onOpenChat }}>
      <div className="flow-shell flow-graph" data-running={running}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          proOptions={{ hideAttribution: true }}
          fitView
          fitViewOptions={FLOW_FIT}
          minZoom={0.35}
          maxZoom={1.6}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          panOnScroll
          zoomOnPinch
          aria-label="Selected turn, as a graph"
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="rgba(255, 255, 255, 0.08)" />
          <Controls position="top-right" orientation="horizontal" showInteractive={false} fitViewOptions={FLOW_FIT} />
        </ReactFlow>
      </div>
    </FlowNodeContent.Provider>
  );
}

export function FlowView({ composer, onOpenChat }: { composer: ReactNode; onOpenChat?: (messageId: string) => void }) {
  const messages = useAuiState((state) => state.thread.messages) as unknown as readonly Message[];
  const running = useAuiState((state) => state.thread.isRunning);
  const turns = useMemo(() => toTurns(messages, running), [messages, running]);
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 900px)").matches);
  const [selection, setSelection] = useState<{ turnId: string; latestId: string } | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const pickerId = useId();
  const layout = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 900px)");
    const update = () => setCompact(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const latest = turns.at(-1);
  const selected = selection && selection.latestId === latest?.id
    ? turns.find((turn) => turn.id === selection.turnId)
    : undefined;
  const turn = selected ?? latest;
  const footer = <div className="flow-composer">{composer}</div>;
  if (!latest || !turn) {
    return (
      <div className="flow-layout">
        <div className="flow-empty"><Orb size={56} /><p>Send a message to see its flow.</p></div>
        {footer}
      </div>
    );
  }

  const inspect = () => setInspectId(turn.id);
  const closeInspector = () => {
    setInspectId(null);
    layout.current?.focus();
  };
  const turnLabel = (item: FlowTurn) => displayText(firstSentence(item.question || item.file || "Attachment"));
  const receipt = turn.running ? null : turn.receipt;

  return (
    <div className="flow-layout" ref={layout} tabIndex={-1}>
      {turns.length > 1 && (
        <div className="flow-turn-picker">
          <label htmlFor={pickerId}>Turn</label>
          <select id={pickerId} value={selected?.id ?? ""} onChange={(event) => {
            setSelection({ turnId: event.target.value, latestId: latest.id });
            setInspectId(null);
          }}>
            <option value="">Latest · {turnLabel(latest)}</option>
            {turns.slice(0, -1).reverse().map((item) => (
              <option key={item.id} value={item.id}>{turnLabel(item)}</option>
            ))}
          </select>
        </div>
      )}
      {inspectId === turn.id ? (
        <WorkInspector key={turn.id} turn={turn} onClose={closeInspector} onOpenChat={onOpenChat} />
      ) : compact ? (
        <div className="flow-mobile" aria-label="Selected turn, as a list">
          <section className="flow-mobile-turn">
            <QuestionCard turn={turn} />
            {(turn.running || turn.steps.length > 0) && <WorkCard steps={turn.steps} onInspect={inspect} />}
            <AnswerCard turn={turn} onOpenChat={onOpenChat} />
            {receipt && <TryCard receipt={receipt} answerId={turn.answerId} onOpenChat={onOpenChat} />}
            {branchesOf(receipt, turn.answerId, onOpenChat).map((branch) => (
              <button key={branch.key} type="button" className="flow-branch" onClick={branch.run}>
                <small>{branch.kind}</small>
                <b>{branch.text}</b>
              </button>
            ))}
          </section>
        </div>
      ) : (
        <ReactFlowProvider key={turn.id}>
          <FlowCanvas turn={turn} onInspect={inspect} onOpenChat={onOpenChat} />
        </ReactFlowProvider>
      )}
      {footer}
    </div>
  );
}
