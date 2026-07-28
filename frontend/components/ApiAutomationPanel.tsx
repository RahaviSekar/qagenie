"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Network,
  PlayCircle,
  Search,
  XCircle,
} from "lucide-react";
import clsx from "clsx";
import { api, API_BASE } from "@/lib/api";

type LogLine = { message: string; level: string; ts?: string };

type Endpoint = {
  operationId: string;
  method: string;
  path: string;
  tags: string[];
  authRequired: boolean;
  dependsOn: string[];
  produces: string | null;
};

type DiscoverResult = {
  info: { title?: string; version?: string };
  baseUrl: string;
  endpointCount: number;
  endpoints: Endpoint[];
  executionOrder: string[];
};

type ResultRow = {
  operationId: string;
  method: string;
  path: string;
  testId: string;
  category: "positive" | "negative" | "boundary" | "security";
  name: string;
  expectedStatus: number;
  actualStatus: number;
  durationMs: number;
  passed: boolean;
  errors: string[];
  note: string | null;
};

type RunSummary = {
  total: number;
  passed: number;
  failed: number;
  passRate: number;
  byCategory: Record<string, { total: number; passed: number }>;
};

type RunResult = {
  id: string;
  specName: string;
  baseUrl: string;
  mode: "live-gemini" | "mock";
  ranAt: string;
  summary: RunSummary;
  results: ResultRow[];
};

const CATEGORY_ORDER: ResultRow["category"][] = ["positive", "negative", "boundary", "security"];

const DEFAULT_SPEC_PATH = "backend/api-automation/specs/sample-openapi.json";

export function ApiAutomationPanel({ appendLog }: { appendLog: (l: LogLine) => void }) {
  const [specPath, setSpecPath] = useState(DEFAULT_SPEC_PATH);
  const [baseUrlOverride, setBaseUrlOverride] = useState("");

  const [discovering, setDiscovering] = useState(false);
  const [discoverResult, setDiscoverResult] = useState<DiscoverResult | null>(null);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const [history, setHistory] = useState<RunResult[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState<string | null>("positive");

  const loadHistory = async () => {
    setHistoryLoading(true);
    try {
      const runs = await api<RunResult[]>("/api/api-automation/history");
      setHistory(runs);
    } catch (e) {
      appendLog({ message: `Failed to load API automation history: ${(e as Error).message}`, level: "error" });
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const discover = async () => {
    if (!specPath.trim()) {
      appendLog({ message: "Enter a spec path or URL first.", level: "error" });
      return;
    }
    setDiscovering(true);
    setDiscoverError(null);
    setDiscoverResult(null);
    appendLog({ message: `Discovering endpoints from ${specPath}…`, level: "step" });
    try {
      const result = await api<DiscoverResult>("/api/api-automation/discover", {
        method: "POST",
        json: { specPath: specPath.trim() },
      });
      setDiscoverResult(result);
      appendLog({ message: `Found ${result.endpointCount} endpoint(s).`, level: "success" });
    } catch (e) {
      setDiscoverError((e as Error).message);
      appendLog({ message: `Discovery failed: ${(e as Error).message}`, level: "error" });
    } finally {
      setDiscovering(false);
    }
  };

  const runSuite = async () => {
    if (!specPath.trim()) {
      appendLog({ message: "Enter a spec path or URL first.", level: "error" });
      return;
    }
    setRunning(true);
    setRunError(null);
    setRunResult(null);
    appendLog({ message: "Generating and executing AI API test suite…", level: "step" });
    try {
      const result = await api<RunResult>("/api/api-automation/run", {
        method: "POST",
        json: {
          specPath: specPath.trim(),
          baseUrl: baseUrlOverride.trim() || undefined,
        },
      });
      setRunResult(result);
      appendLog({
        message: `Run complete: ${result.summary.passed}/${result.summary.total} passed (${result.summary.passRate}%)`,
        level: result.summary.failed === 0 ? "success" : "step",
      });
      loadHistory();
    } catch (e) {
      setRunError((e as Error).message);
      appendLog({ message: `Run failed: ${(e as Error).message}`, level: "error" });
    } finally {
      setRunning(false);
    }
  };

  const loadHistoryRun = async (id: string) => {
    try {
      const result = await api<RunResult>(`/api/api-automation/report/${id}`);
      setRunResult(result);
    } catch (e) {
      appendLog({ message: `Failed to load run: ${(e as Error).message}`, level: "error" });
    }
  };

  return (
    <div className="space-y-6">
      {/* Config + actions */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
        <div className="mb-4 flex items-center gap-2">
          <Network className="h-5 w-5 text-indigo-300" />
          <h2 className="text-lg font-semibold text-white">AI API Automation</h2>
        </div>
        <p className="mb-4 text-sm text-slate-400">
          Point this at an OpenAPI/Swagger spec. It discovers endpoints, infers execution order, generates
          positive/negative/boundary/security test cases with AI, and runs them against a live base URL.
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-400">Spec path or URL</span>
            <input
              value={specPath}
              onChange={(e) => setSpecPath(e.target.value)}
              placeholder="/absolute/path/to/openapi.json or https://.../swagger.json"
              className="w-full rounded-lg border border-white/10 bg-zinc-900/60 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-indigo-400/50 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-400">
              Base URL override <span className="text-slate-600">(optional — defaults to the spec&apos;s server)</span>
            </span>
            <input
              value={baseUrlOverride}
              onChange={(e) => setBaseUrlOverride(e.target.value)}
              placeholder="https://api.yourapp.com"
              className="w-full rounded-lg border border-white/10 bg-zinc-900/60 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-indigo-400/50 focus:outline-none"
            />
          </label>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={discover}
            disabled={discovering}
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:bg-white/10 disabled:opacity-50"
          >
            {discovering ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Discover endpoints
          </button>
          <button
            type="button"
            onClick={runSuite}
            disabled={running}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white shadow-glow transition-colors hover:bg-indigo-400 disabled:opacity-50"
          >
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}
            Generate &amp; run full suite
          </button>
        </div>

        {discoverError && <p className="mt-3 text-sm text-rose-300">{discoverError}</p>}
        {runError && <p className="mt-3 text-sm text-rose-300">{runError}</p>}
      </div>

      {/* Discover results */}
      {discoverResult && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl border border-white/10 bg-white/5 p-6"
        >
          <h3 className="mb-1 text-sm font-semibold text-white">
            {discoverResult.info.title || "API"} — {discoverResult.endpointCount} endpoint(s)
          </h3>
          <p className="mb-4 text-xs text-slate-500">Base URL: {discoverResult.baseUrl || "(none in spec)"}</p>

          <div className="mb-4 flex flex-wrap gap-1.5">
            {discoverResult.executionOrder.map((id, i) => (
              <span
                key={id}
                className="inline-flex items-center gap-1 rounded-full border border-indigo-500/20 bg-indigo-500/10 px-2.5 py-1 text-xs text-indigo-200"
              >
                {i + 1}. {id}
              </span>
            ))}
          </div>

          <div className="overflow-x-auto rounded-lg border border-white/10">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/5 text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-medium">Method</th>
                  <th className="px-3 py-2 font-medium">Path</th>
                  <th className="px-3 py-2 font-medium">Auth</th>
                  <th className="px-3 py-2 font-medium">Depends on</th>
                  <th className="px-3 py-2 font-medium">Produces</th>
                </tr>
              </thead>
              <tbody>
                {discoverResult.endpoints.map((e) => (
                  <tr key={e.operationId} className="border-t border-white/5 text-slate-300">
                    <td className="px-3 py-2 font-mono">{e.method}</td>
                    <td className="px-3 py-2 font-mono">{e.path}</td>
                    <td className="px-3 py-2">{e.authRequired ? "yes" : "—"}</td>
                    <td className="px-3 py-2">{e.dependsOn.join(", ") || "—"}</td>
                    <td className="px-3 py-2">{e.produces || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </motion.div>
      )}

      {/* Run results */}
      {runResult && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl border border-white/10 bg-white/5 p-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">{runResult.specName}</h3>
              <p className="text-xs text-slate-500">
                {runResult.baseUrl} · {new Date(runResult.ranAt).toLocaleString()} ·{" "}
                <span
                  className={clsx(
                    "rounded-full px-2 py-0.5 text-[11px]",
                    runResult.mode === "live-gemini"
                      ? "bg-emerald-500/10 text-emerald-300"
                      : "bg-amber-500/10 text-amber-300"
                  )}
                >
                  {runResult.mode === "live-gemini" ? "Live Gemini" : "Mock (no GEMINI_API_KEY)"}
                </span>
              </p>
            </div>
            <a
              href={`${API_BASE}/api/api-automation/report/${runResult.id}?format=html`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open full HTML report
            </a>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <SummaryCard label="Total" value={runResult.summary.total} />
            <SummaryCard label="Passed" value={runResult.summary.passed} tone="good" />
            <SummaryCard label="Failed" value={runResult.summary.failed} tone={runResult.summary.failed ? "bad" : undefined} />
            <SummaryCard label="Pass rate" value={`${runResult.summary.passRate}%`} />
          </div>

          <div className="space-y-2">
            {CATEGORY_ORDER.filter((c) => runResult.summary.byCategory[c]).map((category) => {
              const stats = runResult.summary.byCategory[category];
              const rows = runResult.results.filter((r) => r.category === category);
              const isOpen = expandedCategory === category;
              return (
                <div key={category} className="overflow-hidden rounded-lg border border-white/10">
                  <button
                    type="button"
                    onClick={() => setExpandedCategory(isOpen ? null : category)}
                    className="flex w-full items-center justify-between bg-white/5 px-4 py-2.5 text-sm text-slate-200 hover:bg-white/[0.08]"
                  >
                    <span className="flex items-center gap-2 capitalize">
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      {category}
                    </span>
                    <span className={clsx("text-xs", stats.passed === stats.total ? "text-emerald-300" : "text-amber-300")}>
                      {stats.passed}/{stats.total} passed
                    </span>
                  </button>
                  {isOpen && (
                    <div className="divide-y divide-white/5">
                      {rows.map((r) => (
                        <div key={r.testId} className="flex items-start gap-3 px-4 py-2.5 text-xs">
                          {r.passed ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          ) : (
                            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-slate-200">{r.name}</p>
                            <p className="mt-0.5 text-slate-500">
                              expected {r.expectedStatus} · got {r.actualStatus} · {r.durationMs}ms
                            </p>
                            {r.errors.length > 0 && (
                              <p className="mt-0.5 text-rose-300/90">{r.errors.join("; ")}</p>
                            )}
                            {r.note && <p className="mt-0.5 text-slate-500 italic">{r.note}</p>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </motion.div>
      )}

      {/* History */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Past runs</h3>
          {historyLoading && <Loader2 className="h-4 w-4 animate-spin text-slate-500" />}
        </div>
        {history.length === 0 ? (
          <p className="text-sm text-slate-500">No runs yet — generate and run a suite above.</p>
        ) : (
          <div className="space-y-1.5">
            {history.map((run) => (
              <button
                key={run.id}
                type="button"
                onClick={() => loadHistoryRun(run.id)}
                className="flex w-full items-center justify-between rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2 text-left text-xs text-slate-300 hover:bg-white/[0.06]"
              >
                <span className="truncate">
                  {run.specName} · {run.baseUrl}
                </span>
                <span className="ml-2 shrink-0 text-slate-500">
                  {run.summary.passed}/{run.summary.total} ({run.summary.passRate}%) ·{" "}
                  {new Date(run.ranAt).toLocaleString()}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone?: "good" | "bad";
}) {
  return (
    <div className="rounded-lg border border-white/10 bg-zinc-900/40 px-3 py-2.5 text-center">
      <p
        className={clsx(
          "text-lg font-semibold",
          tone === "good" ? "text-emerald-300" : tone === "bad" ? "text-rose-300" : "text-white"
        )}
      >
        {value}
      </p>
      <p className="text-[11px] text-slate-500">{label}</p>
    </div>
  );
}
