import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  type NodeMouseHandler,
  type NodeProps,
  useEdgesState,
  useNodesState
} from "@xyflow/react";
import { FileJson, Loader2, Pause, Play, RotateCcw, Send, SkipForward } from "lucide-react";
import {
  fetchArtifact,
  fetchJobStatus,
  submitCode,
  subscribeToJobEvents,
  type JobEventMessage
} from "./api";
import {
  buildTraceGraph,
  getAllCollapsibleNodeIds,
  makeFlowElements,
  parseJsonlTrace,
  reduceReplay,
  type TraceFlowNode,
  type TraceEvent
} from "./traceModel";

const PLAY_INTERVAL_MS = 650;

const defaultCode = `#include <bits/stdc++.h>
using namespace std;

class Solution {
public:
    int maxCoins(vector<int>& nums) {
        int n = nums.size();
        vector<int> a(n + 2, 1);
        for (int i = 0; i < n; i++) a[i + 1] = nums[i];
        function<int(int, int)> solve = [&](int left, int right) -> int {
            if (left + 1 == right) return 0;
            int best = 0;
            for (int i = left + 1; i < right; i++) {
                int candidate = solve(left, i) + a[left] * a[i] * a[right] + solve(i, right);
                best = max(best, candidate);
            }
            return best;
        };
        return solve(0, n + 1);
    }
};

int main() {
    vector<int> nums = {3, 1, 5, 8};
    Solution solution;
    cout << solution.maxCoins(nums) << "\\n";
}`;

type RunState = "idle" | "submitting" | "queued" | "running" | "completed" | "failed";

export function App() {
  const [code, setCode] = useState(defaultCode);
  const [runState, setRunState] = useState<RunState>("idle");
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState("idle");
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [messages, setMessages] = useState<JobEventMessage[]>([]);
  const [events, setEvents] = useState<TraceEvent[]>([]);
  const [staticJson, setStaticJson] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [artifactError, setArtifactError] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [collapsedNodeIds, setCollapsedNodeIds] = useState<Set<string>>(new Set());

  const graph = useMemo(() => {
    if (events.length === 0) {
      return null;
    }

    try {
      return buildTraceGraph(events);
    } catch (graphError) {
      return graphError instanceof Error ? graphError : null;
    }
  }, [events]);

  const graphError = graph instanceof Error ? graph.message : null;
  const traceGraph = graph instanceof Error ? null : graph;
  const maxIndex = Math.max(events.length - 1, 0);
  const currentEvent = events[currentIndex];

  useEffect(() => {
    if (traceGraph) {
      setCollapsedNodeIds(getAllCollapsibleNodeIds(traceGraph));
      setCurrentIndex(0);
      setPlaying(false);
    }
  }, [traceGraph]);

  const replay = useMemo(
    () => reduceReplay(events, currentEvent?.sequence ?? 0),
    [currentEvent?.sequence, events]
  );
  const elements = useMemo(
    () => (traceGraph ? makeFlowElements(traceGraph, replay, collapsedNodeIds) : { nodes: [], edges: [] }),
    [collapsedNodeIds, replay, traceGraph]
  );
  const nodeTypes = useMemo(() => ({ traceNode: TraceNode }), []);
  const [nodes, setNodes, onNodesChange] = useNodesState<TraceFlowNode>(elements.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(elements.edges);

  useEffect(() => {
    setNodes(elements.nodes);
    setEdges(elements.edges);
  }, [elements, setEdges, setNodes]);

  useEffect(() => {
    if (!playing) {
      return;
    }

    const timer = window.setInterval(() => {
      setCurrentIndex((index) => {
        if (index >= maxIndex) {
          setPlaying(false);
          return index;
        }
        return index + 1;
      });
    }, PLAY_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [maxIndex, playing]);

  useEffect(() => {
    if (!jobId) {
      return;
    }

    const source = subscribeToJobEvents(
      jobId,
      (message) => {
        setMessages((current) => [message, ...current].slice(0, 40));
        const nextStatus = readStatus(message.data);
        if (nextStatus) {
          setStatus(nextStatus);
          setRunState(statusToRunState(nextStatus));
        }

        if (message.event === "execution_completed") {
          void loadArtifacts(jobId);
        }

        if (message.event.endsWith("_failed") || message.event === "stream_error") {
          setRunState("failed");
        }
      },
      (message) => {
        setMessages((current) => [{ event: "event_source_error", data: { message } }, ...current].slice(0, 40));
      }
    );

    return () => source.close();
  }, [jobId]);

  const handleSubmit = useCallback(async () => {
    setRunState("submitting");
    setStatus("submitting");
    setError(null);
    setArtifactError(null);
    setEvents([]);
    setStaticJson(null);
    setMessages([]);
    setPlaying(false);

    try {
      const result = await submitCode(code);
      setJobId(result.job_id);
      setStatus(result.status);
      setExpiresAt(result.expires_at);
      setRunState(statusToRunState(result.status));
    } catch (submitError) {
      setRunState("failed");
      setError(submitError instanceof Error ? submitError.message : "Failed to submit code.");
    }
  }, [code]);

  const refreshStatus = useCallback(async () => {
    if (!jobId) {
      return;
    }

    try {
      const result = await fetchJobStatus(jobId);
      setStatus(result.status);
      setRunState(statusToRunState(result.status));
      if (result.status === "completed") {
        await loadArtifacts(jobId);
      }
    } catch (statusError) {
      setError(statusError instanceof Error ? statusError.message : "Failed to refresh job status.");
    }
  }, [jobId]);

  const replayTrace = useCallback(() => {
    setCurrentIndex(0);
    setPlaying(false);
    if (traceGraph) {
      setCollapsedNodeIds(getAllCollapsibleNodeIds(traceGraph));
    }
  }, [traceGraph]);

  const stepForward = useCallback(() => {
    setPlaying(false);
    setCurrentIndex((index) => Math.min(index + 1, maxIndex));
  }, [maxIndex]);

  const togglePlayback = useCallback(() => {
    if (events.length === 0) {
      return;
    }

    if (currentIndex >= maxIndex) {
      setCurrentIndex(0);
    }
    setPlaying((value) => !value);
  }, [currentIndex, events.length, maxIndex]);

  const toggleNodeCollapse = useCallback<NodeMouseHandler<TraceFlowNode>>((_, node) => {
    setCollapsedNodeIds((current) => {
      const next = new Set(current);
      if (next.has(node.id)) {
        next.delete(node.id);
      } else {
        next.add(node.id);
      }
      return next;
    });
  }, []);

  async function loadArtifacts(signedJobId: string) {
    try {
      const [staticSource, traceSource] = await Promise.all([
        fetchArtifact(signedJobId, "static_json"),
        fetchArtifact(signedJobId, "trace_jsonl")
      ]);
      setStaticJson(formatJson(staticSource));
      setEvents(parseJsonlTrace(traceSource));
      setArtifactError(null);
    } catch (loadError) {
      setArtifactError(loadError instanceof Error ? loadError.message : "Failed to load artifacts.");
    }
  }

  const progress = events.length > 0 ? Math.round((currentIndex / maxIndex) * 100) : 0;
  const canSubmit = runState !== "submitting" && code.trim().length > 0;

  return (
    <main className="app-shell">
      <section className="topbar">
        <div>
          <p className="eyebrow">Tracer frontend</p>
          <h1>C++ execution trace</h1>
        </div>
        <div className="metrics">
          <Metric label="Status" value={statusLabel(status)} />
          <Metric label="Events" value={events.length || "-"} />
          <Metric label="Answer" value={replay.finalAnswer ?? "-"} />
        </div>
      </section>

      <section className="workspace">
        <aside className="submit-panel">
          <div className="panel-section">
            <div className="section-title">
              <span>Source</span>
              <button className="text-button" type="button" onClick={() => setCode(defaultCode)}>
                Reset
              </button>
            </div>
            <textarea
              className="code-editor"
              value={code}
              spellCheck={false}
              onChange={(event) => setCode(event.currentTarget.value)}
            />
          </div>

          <div className="action-row">
            <button className="submit-button" type="button" onClick={handleSubmit} disabled={!canSubmit}>
              {runState === "submitting" ? <Loader2 className="spin" size={18} /> : <Send size={18} />}
              Submit
            </button>
            <button className="icon-button" type="button" onClick={refreshStatus} disabled={!jobId} aria-label="Refresh status">
              <RotateCcw size={18} />
            </button>
          </div>

          <div className="job-card">
            <div>
              <span className="job-label">Job</span>
              <strong>{jobId ?? "No job submitted"}</strong>
            </div>
            <div>
              <span className="job-label">Expires</span>
              <strong>{expiresAt ? new Date(expiresAt).toLocaleString() : "-"}</strong>
            </div>
          </div>

          {error ? <div className="error-line">{error}</div> : null}
          {artifactError ? <div className="error-line">{artifactError}</div> : null}

          <div className="event-log">
            <div className="section-title">
              <span>SSE progress</span>
            </div>
            {messages.length === 0 ? (
              <p className="empty-copy">Submit code to start the event stream.</p>
            ) : (
              messages.map((message, index) => (
                <div className="log-row" key={`${message.event}-${index}`}>
                  <span>{message.event}</span>
                  <pre>{JSON.stringify(message.data, null, 2)}</pre>
                </div>
              ))
            )}
          </div>
        </aside>

        <section className="replay-panel">
          <div className="replay-toolbar">
            <div className="control-row">
              <button className="icon-button primary" onClick={togglePlayback} aria-label={playing ? "Pause" : "Play"} disabled={events.length === 0}>
                {playing ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <button className="icon-button" onClick={stepForward} aria-label="Next event" disabled={events.length === 0}>
                <SkipForward size={18} />
              </button>
              <button className="icon-button" onClick={replayTrace} aria-label="Replay from start" disabled={events.length === 0}>
                <RotateCcw size={18} />
              </button>
            </div>

            <div className="timeline-wrap">
              <input
                className="timeline"
                type="range"
                min={0}
                max={maxIndex}
                value={currentIndex}
                disabled={events.length === 0}
                onChange={(event) => {
                  setPlaying(false);
                  setCurrentIndex(Number(event.currentTarget.value));
                }}
              />
              <div className="progress-line">
                <span>{progress}%</span>
                <span>
                  {events.length > 0 ? currentIndex + 1 : 0} / {events.length}
                </span>
              </div>
            </div>

            <div className="current-event">
              <span>{currentEvent?.event ?? "waiting"}</span>
              <strong>{currentEvent?.sequence ?? "-"}</strong>
            </div>
          </div>

          <div className="flow-wrap">
            {traceGraph ? (
              <ReactFlow
                nodes={nodes}
                edges={edges}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeClick={toggleNodeCollapse}
                nodeTypes={nodeTypes}
                fitView
                fitViewOptions={{ padding: 0.18 }}
                minZoom={0.08}
              >
                <Background color="#dbe3ef" gap={22} />
                <MiniMap pannable zoomable nodeStrokeWidth={3} />
                <Controls />
              </ReactFlow>
            ) : (
              <div className="flow-empty">
                <FileJson size={34} />
                <span>{graphError ?? "Completed trace artifacts will render here."}</span>
              </div>
            )}
          </div>

          <div className="artifact-drawer">
            <div className="artifact-card">
              <span className="event-type">{currentEvent?.event ?? "Current trace event"}</span>
              <pre>{currentEvent ? JSON.stringify(currentEvent, null, 2) : "No trace event loaded."}</pre>
            </div>
            <div className="artifact-card">
              <span className="event-type">static_json</span>
              <pre>{staticJson ?? "No static artifact loaded."}</pre>
            </div>
          </div>
        </section>
      </section>
    </main>
  );
}

function TraceNode({ data }: NodeProps<TraceFlowNode>) {
  if (data.kind === "call") {
    return (
      <div className={["trace-node", "call-node", data.active ? "active-call" : "", data.baseCase ? "base-case" : "", data.returned ? "returned" : ""].join(" ")}>
        <Handle className="flow-handle" type="target" position={Position.Left} />
        <div className="node-main">f({data.left}, {data.right})</div>
        {data.collapsed ? <div className="collapse-pill">{data.hiddenChildCount} hidden</div> : null}
        <div className="node-meta">
          <span>depth {data.depth}</span>
          <span>{data.childRole}</span>
        </div>
        <div className="node-values">
          <span>best {data.bestValue ?? "-"}</span>
          <span>return {data.returnValue ?? "-"}</span>
        </div>
        <Handle className="flow-handle" type="source" position={Position.Right} />
      </div>
    );
  }

  return (
    <div className={["trace-node", "branch-node", data.active ? "active-branch" : "", data.bestUpdated !== undefined ? "best-branch" : "", data.visited ? "visited" : ""].join(" ")}>
      <Handle className="flow-handle" type="target" position={Position.Left} />
      <div className="node-main">i = {data.i}</div>
      {data.collapsed ? <div className="collapse-pill">{data.hiddenChildCount} hidden</div> : null}
      <div className="formula">{data.formula}</div>
      <div className="node-values">
        <span>candidate {data.candidate ?? "-"}</span>
        <span>best {data.bestUpdated ?? "-"}</span>
      </div>
      <Handle className="flow-handle" type="source" position={Position.Right} />
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function readStatus(data: unknown): string | null {
  if (data && typeof data === "object" && "status" in data) {
    const status = (data as { status?: unknown }).status;
    return typeof status === "string" ? status : null;
  }

  return null;
}

function statusToRunState(status: string): RunState {
  if (status === "completed") {
    return "completed";
  }

  if (status.includes("failed") || status.includes("error") || status === "timed_out" || status === "purged") {
    return "failed";
  }

  if (status === "ready_s1") {
    return "queued";
  }

  return "running";
}

function statusLabel(status: string) {
  return status.replace(/_/g, " ");
}

function formatJson(source: string): string {
  try {
    return JSON.stringify(JSON.parse(source), null, 2);
  } catch {
    return source;
  }
}
