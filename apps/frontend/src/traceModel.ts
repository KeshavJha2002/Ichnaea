import dagre from "dagre";
import { MarkerType, Position, type Edge, type Node } from "@xyflow/react";

export type TraceEvent = {
  sequence: number;
  event: string;
  [key: string]: unknown;
};

export type CallNodeData = {
  kind: "call";
  callId: number;
  left?: number;
  right?: number;
  depth: number;
  childRole: string;
  active: boolean;
  baseCase: boolean;
  returned: boolean;
  collapsed: boolean;
  hiddenChildCount: number;
  functionName?: string;
  params?: string[];
  returnValue?: number;
  bestValue?: number;
};

export type BranchNodeData = {
  kind: "branch";
  branchId: number;
  callId: number;
  left: number;
  right: number;
  i: number;
  iteration: number;
  formula: string;
  active: boolean;
  visited: boolean;
  collapsed: boolean;
  hiddenChildCount: number;
  candidate?: number;
  bestUpdated?: number;
};

export type FlowNodeData = CallNodeData | BranchNodeData;
export type TraceFlowNode = Node<FlowNodeData, "traceNode">;

type TraceStartRecord = TraceEvent & { event: "trace_start"; dup?: unknown[] };
type CallRecord = TraceEvent & {
  event: "call_enter";
  callId: number;
  parentCallId: number;
  depth: number;
  function?: string;
  left?: number;
  right?: number;
  triggeringBranchId?: number;
  childRole?: "root" | "left" | "right";
};
type BranchRecord = TraceEvent & {
  event: "branch_enter";
  branchId: number;
  callId: number;
  iteration: number;
  left: number;
  right: number;
  i: number;
};

export type TraceGraph = {
  traceStart?: TraceStartRecord;
  calls: Map<number, CallRecord>;
  branches: Map<number, BranchRecord>;
  childEdges: Array<{ branchId: number; childCallId: number; role: "left" | "right" }>;
  callEdges: Array<{ parentCallId: number; childCallId: number }>;
  callParams: Map<number, string[]>;
};

export type ReplayState = {
  currentSequence: number;
  activeCallId?: number;
  activeBranchId?: number;
  baseCaseCallIds: Set<number>;
  returnedCallIds: Set<number>;
  returnValues: Map<number, number>;
  returnedEdges: Set<string>;
  branchCandidates: Map<number, number>;
  branchBestUpdates: Map<number, number>;
  callBestValues: Map<number, number>;
  callParams: Map<number, string[]>;
  finalAnswer?: number;
};

const callNodeId = (callId: number) => `call-${callId}`;
const branchNodeId = (branchId: number) => `branch-${branchId}`;
const returnEdgeId = (callId: number, parentCallId: number) => `return-${callId}-${parentCallId}`;
const layoutPositionCache = new WeakMap<TraceGraph, Map<string, { x: number; y: number }>>();

export function parseJsonlTrace(source: string): TraceEvent[] {
  return source
    .split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), lineNumber: index + 1 }))
    .filter(({ line }) => Boolean(line))
    .map(({ line, lineNumber }) => {
      try {
        return JSON.parse(line) as TraceEvent;
      } catch (error) {
        const message = error instanceof Error ? error.message : "invalid JSON";
        throw new Error(`Invalid trace JSONL at line ${lineNumber}: ${message}`);
      }
    })
    .filter((event) => typeof event.sequence === "number" && typeof event.event === "string")
    .sort((a, b) => a.sequence - b.sequence);
}

export function buildTraceGraph(events: TraceEvent[]): TraceGraph {
  const traceStart = events.find((event): event is TraceStartRecord => event.event === "trace_start");
  const calls = new Map<number, CallRecord>();
  const branches = new Map<number, BranchRecord>();
  const childEdges: TraceGraph["childEdges"] = [];
  const callEdges: TraceGraph["callEdges"] = [];
  const callParams = new Map<number, string[]>();

  for (const event of events) {
    if (isCallEnter(event)) {
      calls.set(event.callId, event);
      if (event.parentCallId > 0) {
        callEdges.push({
          parentCallId: event.parentCallId,
          childCallId: event.callId
        });
      }

      if (typeof event.triggeringBranchId === "number" && event.triggeringBranchId > 0) {
        childEdges.push({
          branchId: event.triggeringBranchId,
          childCallId: event.callId,
          role: event.childRole === "left" ? "left" : "right"
        });
      }
    }

    if (isBranchEnter(event)) {
      branches.set(event.branchId, event);
    }

    if (event.event === "function_param" && typeof event.callId === "number") {
      const params = callParams.get(event.callId) ?? [];
      const name = typeof event.name === "string" ? event.name : "param";
      params.push(`${name}: ${formatTraceValue(event.value)}`);
      callParams.set(event.callId, params);
    }
  }

  if (calls.size === 0) {
    throw new Error("call_enter event is missing");
  }

  return { traceStart, calls, branches, childEdges, callEdges, callParams };
}

export function getAllCollapsibleNodeIds(graph: TraceGraph) {
  return new Set([
    ...[...graph.calls.keys()].map(callNodeId),
    ...[...graph.branches.keys()].map(branchNodeId)
  ]);
}

export function getRevealPathNodeIds(graph: TraceGraph, activeCallId?: number, activeBranchId?: number): Set<string> {
  const reveal = new Set<string>();
  const targetNodeId = activeBranchId !== undefined ? branchNodeId(activeBranchId) : activeCallId !== undefined ? callNodeId(activeCallId) : null;

  if (!targetNodeId) {
    for (const call of graph.calls.values()) {
      if (call.parentCallId === 0) {
        reveal.add(callNodeId(call.callId));
      }
    }
    return reveal;
  }

  let currentNodeId: string | null = targetNodeId;
  while (currentNodeId) {
    reveal.add(currentNodeId);
    currentNodeId = getParentNodeId(graph, currentNodeId);
  }

  return reveal;
}

export function getActiveFlowNodeId(replay: ReplayState): string | null {
  if (replay.activeBranchId !== undefined) {
    return branchNodeId(replay.activeBranchId);
  }

  if (replay.activeCallId !== undefined) {
    return callNodeId(replay.activeCallId);
  }

  return null;
}

export function reduceReplay(events: TraceEvent[], currentSequence: number): ReplayState {
  const state: ReplayState = {
    currentSequence,
    baseCaseCallIds: new Set(),
    returnedCallIds: new Set(),
    returnValues: new Map(),
    returnedEdges: new Set(),
    branchCandidates: new Map(),
    branchBestUpdates: new Map(),
    callBestValues: new Map(),
    callParams: new Map()
  };

  for (const event of events) {
    if (event.sequence > currentSequence) {
      break;
    }

    if (isCallEnter(event)) {
      state.activeCallId = event.callId;
      state.activeBranchId = undefined;
    }

    if (event.event === "function_param" && typeof event.callId === "number") {
      const params = state.callParams.get(event.callId) ?? [];
      const name = typeof event.name === "string" ? event.name : "param";
      params.push(`${name}: ${formatTraceValue(event.value)}`);
      state.callParams.set(event.callId, params);
    }

    if (isBranchEnter(event)) {
      state.activeCallId = event.callId;
      state.activeBranchId = event.branchId;
    }

    if (event.event === "base_case" && typeof event.callId === "number" && typeof event.returnValue === "number") {
      state.activeCallId = event.callId;
      state.baseCaseCallIds.add(event.callId);
      state.returnValues.set(event.callId, event.returnValue);
    }

    if (
      event.event === "candidate_computed" &&
      typeof event.callId === "number" &&
      typeof event.branchId === "number" &&
      typeof event.candidate === "number"
    ) {
      state.activeCallId = event.callId;
      state.activeBranchId = event.branchId;
      state.branchCandidates.set(event.branchId, event.candidate);
    }

    if (
      event.event === "best_updated" &&
      typeof event.callId === "number" &&
      typeof event.branchId === "number" &&
      typeof event.newBest === "number"
    ) {
      state.activeCallId = event.callId;
      state.activeBranchId = event.branchId;
      state.branchBestUpdates.set(event.branchId, event.newBest);
      state.callBestValues.set(event.callId, event.newBest);
    }

    if (
      event.event === "child_returned" &&
      typeof event.parentCallId === "number" &&
      typeof event.branchId === "number" &&
      typeof event.childCallId === "number"
    ) {
      state.activeCallId = event.parentCallId;
      state.activeBranchId = event.branchId;
      state.returnedEdges.add(returnEdgeId(event.childCallId, event.parentCallId));
    }

    if (event.event === "call_return" && typeof event.callId === "number" && typeof event.parentCallId === "number") {
      state.activeCallId = event.parentCallId || event.callId;
      state.returnedCallIds.add(event.callId);
      if (typeof event.value === "number") {
        state.returnValues.set(event.callId, event.value);
      }
      if (event.parentCallId > 0) {
        state.returnedEdges.add(returnEdgeId(event.callId, event.parentCallId));
      } else if (typeof event.value === "number") {
        state.finalAnswer = event.value;
      }
    }
  }

  return state;
}

export function makeFlowElements(
  graph: TraceGraph,
  replay: ReplayState,
  collapsedNodeIds = new Set<string>()
): { nodes: TraceFlowNode[]; edges: Edge[] } {
  const hiddenNodeIds = getHiddenNodeIds(graph, collapsedNodeIds);
  const nodes: TraceFlowNode[] = [];
  const edges: Edge[] = [];

  for (const call of graph.calls.values()) {
    nodes.push({
      id: callNodeId(call.callId),
      type: "traceNode",
      position: { x: 0, y: 0 },
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: {
        kind: "call",
        callId: call.callId,
        left: call.left,
        right: call.right,
        depth: call.depth,
        childRole: call.childRole ?? (call.parentCallId === 0 ? "root" : "call"),
        functionName: typeof call.function === "string" ? call.function : undefined,
        active: replay.activeCallId === call.callId,
        baseCase: replay.baseCaseCallIds.has(call.callId),
        returned: replay.returnedCallIds.has(call.callId),
        collapsed: collapsedNodeIds.has(callNodeId(call.callId)),
        hiddenChildCount: countHiddenDescendants(graph, callNodeId(call.callId), hiddenNodeIds),
        params: replay.callParams.get(call.callId) ?? graph.callParams.get(call.callId),
        returnValue: replay.returnValues.get(call.callId),
        bestValue: replay.callBestValues.get(call.callId)
      },
      hidden: hiddenNodeIds.has(callNodeId(call.callId))
    });
  }

  for (const branch of graph.branches.values()) {
    const dup = Array.isArray(graph.traceStart?.dup) ? graph.traceStart.dup : [];
    nodes.push({
      id: branchNodeId(branch.branchId),
      type: "traceNode",
      position: { x: 0, y: 0 },
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: {
        kind: "branch",
        branchId: branch.branchId,
        callId: branch.callId,
        left: branch.left,
        right: branch.right,
        i: branch.i,
        iteration: branch.iteration,
        formula: `f(${branch.left}, ${branch.i}) + ${dup[branch.left] ?? "?"}*${dup[branch.i] ?? "?"}*${dup[branch.right] ?? "?"} + f(${branch.i}, ${branch.right})`,
        active: replay.activeBranchId === branch.branchId,
        visited: branch.sequence <= replay.currentSequence,
        collapsed: collapsedNodeIds.has(branchNodeId(branch.branchId)),
        hiddenChildCount: countHiddenDescendants(graph, branchNodeId(branch.branchId), hiddenNodeIds),
        candidate: replay.branchCandidates.get(branch.branchId),
        bestUpdated: replay.branchBestUpdates.get(branch.branchId)
      },
      hidden: hiddenNodeIds.has(branchNodeId(branch.branchId))
    });

    edges.push({
      id: `call-${branch.callId}-branch-${branch.branchId}`,
      source: callNodeId(branch.callId),
      target: branchNodeId(branch.branchId),
      type: "smoothstep",
      label: "evaluates",
      labelStyle: {
        fill: replay.activeBranchId === branch.branchId ? "#1d4ed8" : "#365267",
        fontWeight: 800
      },
      animated: replay.activeBranchId === branch.branchId,
      style: {
        stroke: replay.activeBranchId === branch.branchId ? "#2563eb" : "#94a3b8",
        strokeWidth: replay.activeBranchId === branch.branchId ? 3 : 1.8
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: replay.activeBranchId === branch.branchId ? "#2563eb" : "#94a3b8",
        width: 28,
        height: 28,
        strokeWidth: 2
      },
      zIndex: replay.activeBranchId === branch.branchId ? 10 : 1
    });
  }

  if (graph.branches.size === 0) {
    for (const edge of graph.callEdges) {
      const returned = replay.returnedEdges.has(returnEdgeId(edge.childCallId, edge.parentCallId));
      edges.push({
        id: `call-${edge.parentCallId}-call-${edge.childCallId}`,
        source: callNodeId(edge.parentCallId),
        target: callNodeId(edge.childCallId),
        type: "smoothstep",
        label: returned ? `returned ${replay.returnValues.get(edge.childCallId) ?? ""}` : "calls",
        labelStyle: {
          fill: returned ? "#15803d" : replay.activeCallId === edge.childCallId ? "#0e7490" : "#365267",
          fontWeight: 800
        },
        animated: replay.activeCallId === edge.childCallId || returned,
        style: {
          stroke: returned ? "#16a34a" : replay.activeCallId === edge.childCallId ? "#0891b2" : "#cbd5e1",
          strokeWidth: returned || replay.activeCallId === edge.childCallId ? 3 : 1.8,
          strokeDasharray: returned ? "6 5" : undefined
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: returned ? "#16a34a" : replay.activeCallId === edge.childCallId ? "#0891b2" : "#cbd5e1",
          width: 28,
          height: 28,
          strokeWidth: 2
        },
        zIndex: returned || replay.activeCallId === edge.childCallId ? 10 : 1
      });
    }
  }

  for (const child of graph.childEdges) {
    const parentBranch = graph.branches.get(child.branchId);
    const parentCallId = parentBranch?.callId ?? 0;
    const returned = parentCallId > 0 && replay.returnedEdges.has(returnEdgeId(child.childCallId, parentCallId));
    edges.push({
      id: `branch-${child.branchId}-call-${child.childCallId}`,
      source: branchNodeId(child.branchId),
      target: callNodeId(child.childCallId),
      type: "smoothstep",
      label: returned
        ? `${child.role} returned ${replay.returnValues.get(child.childCallId) ?? ""}`
        : `${child.role} call`,
      labelStyle: {
        fill: returned ? "#15803d" : replay.activeCallId === child.childCallId ? "#0e7490" : "#365267",
        fontWeight: 800
      },
      animated: replay.activeCallId === child.childCallId || returned,
      style: {
        stroke: returned ? "#16a34a" : replay.activeCallId === child.childCallId ? "#0891b2" : "#cbd5e1",
        strokeWidth: returned || replay.activeCallId === child.childCallId ? 3 : 1.8,
        strokeDasharray: returned ? "6 5" : undefined
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: returned ? "#16a34a" : replay.activeCallId === child.childCallId ? "#0891b2" : "#cbd5e1",
        width: 28,
        height: 28,
        strokeWidth: 2
      },
      zIndex: returned || replay.activeCallId === child.childCallId ? 10 : 1
    });
  }

  const cachedPositions = layoutPositionCache.get(graph);
  if (cachedPositions) {
    return {
      nodes: nodes.map((node) => ({
        ...node,
        position: cachedPositions.get(node.id) ?? node.position
      })),
      edges: edges.map((edge) => ({
        ...edge,
        hidden: hiddenNodeIds.has(edge.source) || hiddenNodeIds.has(edge.target)
      }))
    };
  }

  const laidOut = layoutElements(nodes, edges);
  layoutPositionCache.set(
    graph,
    new Map(laidOut.nodes.map((node) => [node.id, node.position]))
  );

  return {
    nodes: laidOut.nodes,
    edges: laidOut.edges.map((edge) => ({
      ...edge,
      hidden: hiddenNodeIds.has(edge.source) || hiddenNodeIds.has(edge.target)
    }))
  };
}

function getHiddenNodeIds(graph: TraceGraph, collapsedNodeIds: Set<string>) {
  const hidden = new Set<string>();

  for (const nodeId of collapsedNodeIds) {
    for (const childId of getChildNodeIds(graph, nodeId)) {
      collectDescendants(graph, childId, hidden);
    }
  }

  for (const nodeId of collapsedNodeIds) {
    hidden.delete(nodeId);
  }

  return hidden;
}

function collectDescendants(graph: TraceGraph, nodeId: string, hidden: Set<string>) {
  if (hidden.has(nodeId)) {
    return;
  }

  hidden.add(nodeId);
  for (const childId of getChildNodeIds(graph, nodeId)) {
    collectDescendants(graph, childId, hidden);
  }
}

function countHiddenDescendants(graph: TraceGraph, nodeId: string, hiddenNodeIds: Set<string>) {
  const descendantIds = new Set<string>();
  for (const childId of getChildNodeIds(graph, nodeId)) {
    collectDescendants(graph, childId, descendantIds);
  }

  let count = 0;
  for (const descendantId of descendantIds) {
    if (hiddenNodeIds.has(descendantId)) {
      count += 1;
    }
  }

  return count;
}

function getChildNodeIds(graph: TraceGraph, nodeId: string) {
  if (nodeId.startsWith("call-")) {
    const callId = Number(nodeId.slice("call-".length));
    if (graph.branches.size === 0) {
      return graph.callEdges
        .filter((edge) => edge.parentCallId === callId)
        .map((edge) => callNodeId(edge.childCallId));
    }

    return [...graph.branches.values()]
      .filter((branch) => branch.callId === callId)
      .map((branch) => branchNodeId(branch.branchId));
  }

  if (nodeId.startsWith("branch-")) {
    const branchId = Number(nodeId.slice("branch-".length));
    return graph.childEdges
      .filter((edge) => edge.branchId === branchId)
      .map((edge) => callNodeId(edge.childCallId));
  }

  return [];
}

function getParentNodeId(graph: TraceGraph, nodeId: string): string | null {
  if (nodeId.startsWith("call-")) {
    const callId = Number(nodeId.slice("call-".length));
    const call = graph.calls.get(callId);
    if (call && call.parentCallId > 0) {
      return callNodeId(call.parentCallId);
    }

    const parentBranch = graph.childEdges.find((edge) => edge.childCallId === callId);
    return parentBranch ? branchNodeId(parentBranch.branchId) : null;
  }

  if (nodeId.startsWith("branch-")) {
    const branchId = Number(nodeId.slice("branch-".length));
    const branch = graph.branches.get(branchId);
    return branch ? callNodeId(branch.callId) : null;
  }

  return null;
}

function formatTraceValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function isCallEnter(event: TraceEvent): event is CallRecord {
  return (
    event.event === "call_enter" &&
    typeof event.callId === "number" &&
    typeof event.parentCallId === "number" &&
    typeof event.depth === "number"
  );
}

function isBranchEnter(event: TraceEvent): event is BranchRecord {
  return (
    event.event === "branch_enter" &&
    typeof event.branchId === "number" &&
    typeof event.callId === "number" &&
    typeof event.iteration === "number" &&
    typeof event.left === "number" &&
    typeof event.right === "number" &&
    typeof event.i === "number"
  );
}

function layoutElements(nodes: TraceFlowNode[], edges: Edge[]): { nodes: TraceFlowNode[]; edges: Edge[] } {
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({
    rankdir: "TB",
    ranksep: 96,
    nodesep: 54,
    marginx: 40,
    marginy: 40
  });

  for (const node of nodes) {
    graph.setNode(node.id, {
      width: node.data.kind === "call" ? 180 : 250,
      height: node.data.kind === "call" ? 106 : 116
    });
  }

  for (const edge of edges) {
    graph.setEdge(edge.source, edge.target);
  }

  dagre.layout(graph);

  return {
    nodes: nodes.map((node) => {
      const point = graph.node(node.id);
      const width = node.data.kind === "call" ? 180 : 250;
      const height = node.data.kind === "call" ? 106 : 116;
      return {
        ...node,
        position: {
          x: point.x - width / 2,
          y: point.y - height / 2
        }
      };
    }),
    edges
  };
}
