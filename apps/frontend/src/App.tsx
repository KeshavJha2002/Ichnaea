import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  type ReactFlowInstance,
  type NodeProps,
  useEdgesState,
  useNodesState
} from "@xyflow/react";
import { FileJson, Focus, Image, Loader2, Pause, Play, RotateCcw, Send, SkipForward, X } from "lucide-react";
import {
  fetchDemoManifest,
  fetchDemoSampleArtifacts,
  fetchJobResult,
  fetchJobStatus,
  submitCode,
  type DemoSample,
  type JobResultResponse
} from "./api";
import {
  buildTraceGraph,
  getActiveFlowNodeId,
  getAllCollapsibleNodeIds,
  getRevealPathNodeIds,
  makeFlowElements,
  parseJsonlTrace,
  reduceReplay,
  type TraceFlowNode,
  type TraceEvent
} from "./traceModel";

const PLAY_INTERVAL_MS = 650;
const RESULT_POLL_INTERVAL_MS = 1000;
const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";

type RunState = "idle" | "submitting" | "queued" | "running" | "completed" | "failed";

export function App() {
  const [code, setCode] = useState("");
  const [demoSamples, setDemoSamples] = useState<DemoSample[]>([]);
  const [selectedDemoId, setSelectedDemoId] = useState<string | null>(null);
  const [runState, setRunState] = useState<RunState>("idle");
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState("idle");
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [events, setEvents] = useState<TraceEvent[]>([]);
  const [staticTreeSvg, setStaticTreeSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [artifactError, setArtifactError] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [focusMode, setFocusMode] = useState(true);
  const [staticTreeOpen, setStaticTreeOpen] = useState(false);
  const [flowInstance, setFlowInstance] = useState<ReactFlowInstance<TraceFlowNode> | null>(null);
  const [collapsedNodeIds, setCollapsedNodeIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!DEMO_MODE) {
      return;
    }

    let cancelled = false;
    fetchDemoManifest()
      .then(async (manifest) => {
        if (cancelled) {
          return;
        }
        setDemoSamples(manifest.samples);
        const firstSample = manifest.samples[0];
        if (firstSample) {
          await loadDemoSample(firstSample);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setRunState("failed");
          setError(loadError instanceof Error ? loadError.message : "Failed to load demo samples.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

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
  const activeNodeId = useMemo(() => getActiveFlowNodeId(replay), [replay]);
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
    if (!traceGraph) {
      return;
    }

    const revealPath = getRevealPathNodeIds(traceGraph, replay.activeCallId, replay.activeBranchId);
    setCollapsedNodeIds((current) => {
      let changed = false;
      const next = new Set(current);
      for (const nodeId of revealPath) {
        if (next.delete(nodeId)) {
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [replay.activeBranchId, replay.activeCallId, traceGraph]);

  useEffect(() => {
    if (!focusMode || !flowInstance || !activeNodeId) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      void flowInstance.fitView({
        nodes: [{ id: activeNodeId }],
        duration: 520,
        padding: 1.8,
        maxZoom: 1.35
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [activeNodeId, flowInstance, focusMode, nodes]);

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

  const handleSubmit = useCallback(async () => {
    if (DEMO_MODE) {
      return;
    }

    setRunState("submitting");
    setStatus("submitting");
    setError(null);
    setArtifactError(null);
    setEvents([]);
    setStaticTreeSvg(null);
    setStaticTreeOpen(false);
    setPlaying(false);

    try {
      const result = await submitCode(code);
      setJobId(result.job_id);
      setStatus(result.status);
      setExpiresAt(result.expires_at);
      setRunState(statusToRunState(result.status));
      await pollJobResult(result.job_id);
    } catch (submitError) {
      setRunState("failed");
      setError(submitError instanceof Error ? submitError.message : "Failed to submit code.");
    }
  }, [code]);

  const refreshStatus = useCallback(async () => {
    if (DEMO_MODE || !jobId) {
      return;
    }

    try {
      const result = await fetchJobStatus(jobId);
      setStatus(result.status);
      setRunState(statusToRunState(result.status));
      if (result.status === "completed") {
        await pollJobResult(jobId);
      }
    } catch (statusError) {
      setError(statusError instanceof Error ? statusError.message : "Failed to refresh job status.");
    }
  }, [jobId]);

  const handleDemoSelect = useCallback(async (sample: DemoSample) => {
    await loadDemoSample(sample);
  }, []);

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

  async function pollJobResult(signedJobId: string) {
    setRunState("running");

    while (true) {
      const result = await fetchJobResult(signedJobId);
      setStatus(result.status);
      setRunState(statusToRunState(result.status));

      if (!result.terminal) {
        await sleep(RESULT_POLL_INTERVAL_MS);
        continue;
      }

      applyTerminalResult(result);
      return;
    }
  }

  function applyTerminalResult(result: JobResultResponse) {
    if ("static_json" in result) {
      try {
        setStaticTreeSvg(result.static_tree_svg);
        setEvents(parseJsonlTrace(result.trace_jsonl));
        setArtifactError(null);
        setRunState("completed");
      } catch (loadError) {
        setRunState("failed");
        setArtifactError(loadError instanceof Error ? loadError.message : "Failed to parse trace artifacts.");
      }
      return;
    }

    setRunState("failed");
    setError(formatJobError("error" in result ? result.error : null));
  }

  async function loadDemoSample(sample: DemoSample) {
    setSelectedDemoId(sample.id);
    setRunState("running");
    setStatus("loading demo");
    setJobId(null);
    setExpiresAt(null);
    setError(null);
    setArtifactError(null);
    setEvents([]);
    setStaticTreeSvg(null);
    setStaticTreeOpen(false);
    setPlaying(false);

    try {
      const artifacts = await fetchDemoSampleArtifacts(sample);
      setCode(artifacts.source);
      setStaticTreeSvg(artifacts.static_tree_svg);
      setEvents(parseJsonlTrace(artifacts.trace_jsonl));
      setStatus(sample.title);
      setRunState("completed");
    } catch (loadError) {
      setRunState("failed");
      setStatus("demo load failed");
      setError(loadError instanceof Error ? loadError.message : "Failed to load demo sample.");
    }
  }

  const progress = events.length > 0 ? Math.round((currentIndex / maxIndex) * 100) : 0;
  const canSubmit = !DEMO_MODE && (runState === "idle" || runState === "completed" || runState === "failed") && code.trim().length > 0;

  return (
    <main className="app-shell">
      <section className="topbar">
        <div>
          <p className="eyebrow">{DEMO_MODE ? "Static demo" : "Tracer frontend"}</p>
          <h1>{DEMO_MODE ? "C++ trace replay samples" : "C++ execution trace"}</h1>
        </div>
        <div className="metrics">
          <Metric label="Status" value={statusLabel(status)} />
          <Metric label="Events" value={events.length || "-"} />
          <Metric label="Answer" value={replay.finalAnswer ?? "-"} />
        </div>
      </section>

      <section className="workspace">
        <aside className="submit-panel">
          {DEMO_MODE ? (
            <div className="sample-panel">
              <div className="section-title">
                <span>Examples</span>
              </div>
              <div className="sample-list">
                {demoSamples.map((sample) => (
                  <button
                    className={sample.id === selectedDemoId ? "sample-button selected" : "sample-button"}
                    key={sample.id}
                    type="button"
                    onClick={() => void handleDemoSelect(sample)}
                  >
                    <strong>{sample.title}</strong>
                    <span>{sample.eventCount} events</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="panel-section">
            <div className="section-title">
              <span>Source</span>
              {DEMO_MODE ? (
                <span className="readonly-pill">Read only</span>
              ) : (
                <button className="text-button" type="button" onClick={() => setCode("")} disabled={code.length === 0}>
                  Clear
                </button>
              )}
            </div>
            <textarea
              className="code-editor"
              value={code}
              placeholder="Paste one self-contained C++ file here."
              readOnly={DEMO_MODE}
              spellCheck={false}
              onChange={(event) => setCode(event.currentTarget.value)}
            />
          </div>

          {!DEMO_MODE ? (
            <div className="action-row">
              <button className="submit-button" type="button" onClick={handleSubmit} disabled={!canSubmit}>
                {runState === "submitting" ? <Loader2 className="spin" size={18} /> : <Send size={18} />}
                Submit
              </button>
              <button className="icon-button" type="button" onClick={refreshStatus} disabled={!jobId} aria-label="Refresh status">
                <RotateCcw size={18} />
              </button>
            </div>
          ) : null}

          {!DEMO_MODE ? (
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
          ) : null}

          {error ? <div className="error-line">{error}</div> : null}
          {artifactError ? <div className="error-line">{artifactError}</div> : null}

          <div className="event-log">
            <div className="section-title">
              <span>Run result</span>
            </div>
            <p className="empty-copy">
              {runState === "idle"
                ? DEMO_MODE ? "Loading demo samples." : "Submit code to generate a trace."
                : runState === "completed"
                  ? DEMO_MODE ? "Sample trace loaded from bundled artifacts." : "Trace loaded from the completed job result."
                  : runState === "failed"
                    ? "Job stopped before a replayable trace was produced."
                    : DEMO_MODE ? "Loading selected sample..." : "Waiting for the job result..."}
            </p>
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
              <button className={focusMode ? "icon-button active" : "icon-button"} onClick={() => setFocusMode((value) => !value)} aria-label="Toggle focus mode" disabled={events.length === 0}>
                <Focus size={18} />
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
                nodeTypes={nodeTypes}
                onInit={setFlowInstance}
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

        </section>
      </section>
      {staticTreeSvg ? (
        <button className="static-tree-toast" type="button" onClick={() => setStaticTreeOpen(true)}>
          <Image size={18} />
          <span>Open generated tree image</span>
        </button>
      ) : null}

      {staticTreeOpen && staticTreeSvg ? (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Generated tree image">
          <button className="overlay-backdrop" type="button" aria-label="Close generated tree image" onClick={() => setStaticTreeOpen(false)} />
          <div className="static-tree-modal">
            <div className="static-tree-modal-bar">
              <strong>Generated recursion tree</strong>
              <button className="icon-button" type="button" aria-label="Close generated tree image" onClick={() => setStaticTreeOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="static-tree-image" dangerouslySetInnerHTML={{ __html: staticTreeSvg }} />
          </div>
        </div>
      ) : null}
    </main>
  );
}

function TraceNode({ data }: NodeProps<TraceFlowNode>) {
  if (data.kind === "call") {
    return (
      <div className={["trace-node", "call-node", data.active ? "active-call" : "", data.baseCase ? "base-case" : "", data.returned ? "returned" : ""].join(" ")}>
        <Handle className="flow-handle" type="target" position={Position.Top} />
        <div className="node-main">
          {data.functionName ?? (data.left !== undefined && data.right !== undefined ? `f(${data.left}, ${data.right})` : `call ${data.callId}`)}
        </div>
        {data.collapsed ? <div className="collapse-pill">{data.hiddenChildCount} hidden</div> : null}
        <div className="node-meta">
          <span>depth {data.depth}</span>
          <span>{data.childRole}</span>
        </div>
        {data.params && data.params.length > 0 ? <div className="node-params">{data.params.slice(0, 3).join(", ")}</div> : null}
        <div className="node-values">
          <span>best {data.bestValue ?? "-"}</span>
          <span>return {data.returnValue ?? "-"}</span>
        </div>
        <Handle className="flow-handle" type="source" position={Position.Bottom} />
      </div>
    );
  }

  return (
    <div className={["trace-node", "branch-node", data.active ? "active-branch" : "", data.bestUpdated !== undefined ? "best-branch" : "", data.visited ? "visited" : ""].join(" ")}>
      <Handle className="flow-handle" type="target" position={Position.Top} />
      <div className="node-main">i = {data.i}</div>
      {data.collapsed ? <div className="collapse-pill">{data.hiddenChildCount} hidden</div> : null}
      <div className="formula">{data.formula}</div>
      <div className="node-values">
        <span>candidate {data.candidate ?? "-"}</span>
        <span>best {data.bestUpdated ?? "-"}</span>
      </div>
      <Handle className="flow-handle" type="source" position={Position.Bottom} />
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

function formatJobError(error: unknown): string {
  if (!error) {
    return "Job failed.";
  }

  if (typeof error === "string") {
    return error;
  }

  try {
    return JSON.stringify(error, null, 2);
  } catch {
    return "Job failed.";
  }
}

async function sleep(durationMs: number): Promise<void> {
  await new Promise((resolve) => {
    window.setTimeout(resolve, durationMs);
  });
}
