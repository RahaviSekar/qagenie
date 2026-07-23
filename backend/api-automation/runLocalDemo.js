#!/usr/bin/env node
// Run with: node backend/api-automation/runLocalDemo.js
// Proves the full pipeline end-to-end against a real (mock) running API.

const path = require("path");
const fs = require("fs");
const { createMockApiApp } = require("./mockApi/mockServer");
const { loadSpec } = require("./services/specParser");
const { buildDependencyGraph } = require("./services/dependencyGraph");
const { runSuite } = require("./services/apiExecutor");
const { generateTestsForEndpoint, hasGeminiKey } = require("./services/aiTestGenerator");
const { summarize, toHtml } = require("./services/reportGenerator");

const PORT = 4100;
const SPEC_PATH = path.join(__dirname, "specs", "sample-openapi.json");

async function main() {
  console.log("=".repeat(70));
  console.log("QA Genie — AI API Automation — local end-to-end demo");
  console.log("=".repeat(70));

  console.log(`\nAI generation mode: ${hasGeminiKey() ? "LIVE Gemini" : "MOCK (rule-based fallback, no GEMINI_API_KEY found)"}`);

  // 1. Start the mock API this run will test against.
  const mockApp = createMockApiApp();
  const server = await new Promise((resolve) => {
    const s = mockApp.listen(PORT, () => resolve(s));
  });
  console.log(`\n[1/5] Mock API running at http://localhost:${PORT}`);

  try {
    // 2. Parse the spec.
    const spec = await loadSpec(SPEC_PATH);
    console.log(`[2/5] Parsed spec "${spec.info.title}" — ${spec.endpoints.length} endpoints discovered:`);
    for (const e of spec.endpoints) {
      console.log(`      ${e.method.padEnd(6)} ${e.path}`);
    }

    // 3. Build dependency graph.
    const { nodes, order } = buildDependencyGraph(spec.endpoints);
    console.log(`\n[3/5] Inferred execution order:`);
    order.forEach((id, i) => console.log(`      ${i + 1}. ${id}`));

    // 4. Generate test cases per endpoint (AI or mock).
    console.log(`\n[4/5] Generating test cases per endpoint...`);
    const pregeneratedTests = {};
    let totalGenerated = 0;
    for (const node of nodes) {
      const tests = await generateTestsForEndpoint(node);
      pregeneratedTests[node.operationId] = tests;
      totalGenerated += tests.length;
      console.log(`      ${node.method} ${node.path}: ${tests.length} test case(s) (${tests.map((t) => t.category).join(", ")})`);
    }
    console.log(`      Total: ${totalGenerated} test cases generated`);

    // 5. Execute against the mock API.
    console.log(`\n[5/5] Executing against http://localhost:${PORT} ...\n`);
    const { results } = await runSuite({
      baseUrl: `http://localhost:${PORT}`,
      nodes,
      order,
      pregeneratedTests,
      seedContext: {},
    });

    // Login test cases post with a plausible username/password, but the
    // executor needs *some* body for the login test itself — supply one
    // if the generator didn't (login has no id/auth deps so it's simple).
    const summary = summarize(results);

    console.log("\n" + "=".repeat(70));
    console.log("SUMMARY");
    console.log("=".repeat(70));
    console.log(`Total: ${summary.total}  Passed: ${summary.passed}  Failed: ${summary.failed}  Pass rate: ${summary.passRate}%`);
    for (const [cat, stats] of Object.entries(summary.byCategory)) {
      console.log(`  ${cat.padEnd(10)} ${stats.passed}/${stats.total} passed`);
    }

    const failed = results.filter((r) => !r.passed);
    if (failed.length) {
      console.log(`\nFailed tests (${failed.length}):`);
      for (const f of failed) {
        console.log(`  - [${f.category}] ${f.name}`);
        for (const err of f.errors) console.log(`      ${err}`);
      }
    }

    // Write reports to disk.
    const outDir = path.join(__dirname, "data");
    fs.mkdirSync(outDir, { recursive: true });
    const runMeta = {
      baseUrl: `http://localhost:${PORT}`,
      specName: spec.info.title,
      mode: hasGeminiKey() ? "live-gemini" : "mock",
      ranAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      path.join(outDir, "last-run.json"),
      JSON.stringify({ runMeta, summary, results }, null, 2),
    );
    fs.writeFileSync(path.join(outDir, "last-run.html"), toHtml(runMeta, results));
    console.log(`\nReports written to:\n  ${path.join(outDir, "last-run.json")}\n  ${path.join(outDir, "last-run.html")}`);
  } finally {
    server.close();
  }
}

main().catch((e) => {
  console.error("Demo failed:", e);
  process.exit(1);
});
