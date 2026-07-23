const express = require("express");
const router = express.Router();
const fs = require("fs").promises;
const path = require("path");
const { v4: uuidv4 } = require("uuid");
const { log } = require("../../services/logEmitter");
const { loadSpec } = require("../services/specParser");
const { buildDependencyGraph } = require("../services/dependencyGraph");
const { generateTestsForEndpoint, hasGeminiKey } = require("../services/aiTestGenerator");
const { runSuite } = require("../services/apiExecutor");
const { summarize, toHtml } = require("../services/reportGenerator");

const historyPath = path.join(__dirname, "..", "data", "apiRegressionHistory.json");

async function readHistory() {
  try {
    const raw = await fs.readFile(historyPath, "utf8");
    return JSON.parse(raw);
  } catch {
    return { runs: [] };
  }
}

async function writeHistory(data) {
  await fs.writeFile(historyPath, JSON.stringify(data, null, 2), "utf8");
}

// POST /api/api-automation/discover
// body: { specPath: string } (local file path or URL to an OpenAPI JSON doc)
router.post("/discover", async (req, res) => {
  try {
    const { specPath } = req.body || {};
    if (!specPath) return res.status(400).json({ error: "specPath is required" });

    const spec = await loadSpec(specPath);
    const { nodes, order } = buildDependencyGraph(spec.endpoints);

    res.json({
      info: spec.info,
      baseUrl: spec.baseUrl,
      endpointCount: spec.endpoints.length,
      endpoints: nodes,
      executionOrder: order,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/api-automation/generate
// body: { specPath: string }
// Generates test cases per endpoint without executing them.
router.post("/generate", async (req, res) => {
  try {
    const { specPath } = req.body || {};
    if (!specPath) return res.status(400).json({ error: "specPath is required" });

    const spec = await loadSpec(specPath);
    const { nodes } = buildDependencyGraph(spec.endpoints);

    const testsByEndpoint = {};
    for (const node of nodes) {
      testsByEndpoint[node.operationId] = await generateTestsForEndpoint(node);
    }

    res.json({
      mode: hasGeminiKey() ? "live-gemini" : "mock",
      testsByEndpoint,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/api-automation/run
// body: { specPath: string, baseUrl?: string }
// Full pipeline: discover -> generate -> execute -> validate -> report -> save history.
router.post("/run", async (req, res) => {
  try {
    const { specPath, baseUrl: baseUrlOverride } = req.body || {};
    if (!specPath) return res.status(400).json({ error: "specPath is required" });

    log("API automation run started…", "step");
    const spec = await loadSpec(specPath);
    const { nodes, order } = buildDependencyGraph(spec.endpoints);
    const baseUrl = baseUrlOverride || spec.baseUrl;
    if (!baseUrl) return res.status(400).json({ error: "No baseUrl in spec and none provided in request" });

    const { results } = await runSuite({ baseUrl, nodes, order });
    const summary = summarize(results);

    const run = {
      id: `apirun-${uuidv4()}`,
      specName: spec.info?.title || specPath,
      baseUrl,
      mode: hasGeminiKey() ? "live-gemini" : "mock",
      ranAt: new Date().toISOString(),
      summary,
      results,
    };

    const history = await readHistory();
    history.runs = history.runs || [];
    history.runs.unshift(run);
    history.runs = history.runs.slice(0, 50); // keep last 50 runs
    await writeHistory(history);

    log(`API automation run complete: ${summary.passed}/${summary.total} passed`, "success");
    res.json(run);
  } catch (e) {
    log(`API automation run failed: ${e.message}`, "error");
    res.status(500).json({ error: e.message });
  }
});

// GET /api/api-automation/history
router.get("/history", async (_req, res) => {
  try {
    const history = await readHistory();
    res.json(history.runs || []);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/api-automation/report/:runId?format=html|json
router.get("/report/:runId", async (req, res) => {
  try {
    const history = await readHistory();
    const run = (history.runs || []).find((r) => r.id === req.params.runId);
    if (!run) return res.status(404).json({ error: "Run not found" });

    if (req.query.format === "html") {
      res.setHeader("Content-Type", "text/html");
      return res.send(
        toHtml({ baseUrl: run.baseUrl, specName: run.specName, mode: run.mode, ranAt: run.ranAt }, run.results),
      );
    }
    res.json(run);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
