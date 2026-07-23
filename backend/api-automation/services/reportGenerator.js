function summarize(results) {
  const byCategory = {};
  let passed = 0;
  for (const r of results) {
    byCategory[r.category] = byCategory[r.category] || { total: 0, passed: 0 };
    byCategory[r.category].total += 1;
    if (r.passed) {
      byCategory[r.category].passed += 1;
      passed += 1;
    }
  }
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    passRate: results.length ? Math.round((passed / results.length) * 100) : 0,
    byCategory,
  };
}

function toHtml(runMeta, results) {
  const summary = summarize(results);
  const rows = results
    .map(
      (r) => `<tr class="${r.passed ? "pass" : "fail"}">
  <td>${r.method} ${r.path}</td>
  <td>${r.category}</td>
  <td>${r.name}</td>
  <td>${r.expectedStatus}</td>
  <td>${r.actualStatus}</td>
  <td>${r.durationMs}ms</td>
  <td>${r.passed ? "PASS" : "FAIL"}</td>
  <td>${(r.errors || []).join("<br/>")}</td>
</tr>`,
    )
    .join("\n");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>API Automation Report</title>
<style>
  body { font-family: -apple-system, Segoe UI, sans-serif; margin: 2rem; color: #1a1a1a; }
  h1 { margin-bottom: 0.25rem; }
  .meta { color: #666; margin-bottom: 1.5rem; }
  .summary { display: flex; gap: 1.5rem; margin-bottom: 1.5rem; }
  .card { border: 1px solid #ddd; border-radius: 8px; padding: 0.75rem 1.25rem; }
  table { border-collapse: collapse; width: 100%; font-size: 0.9rem; }
  th, td { border: 1px solid #ddd; padding: 6px 10px; text-align: left; vertical-align: top; }
  th { background: #f5f5f5; }
  tr.pass { background: #f0fff4; }
  tr.fail { background: #fff5f5; }
</style>
</head>
<body>
  <h1>API Automation Report</h1>
  <div class="meta">Base URL: ${runMeta.baseUrl} &nbsp;|&nbsp; Spec: ${runMeta.specName} &nbsp;|&nbsp; Mode: ${runMeta.mode} &nbsp;|&nbsp; Run at: ${runMeta.ranAt}</div>
  <div class="summary">
    <div class="card"><strong>${summary.total}</strong><br/>Total tests</div>
    <div class="card"><strong>${summary.passed}</strong><br/>Passed</div>
    <div class="card"><strong>${summary.failed}</strong><br/>Failed</div>
    <div class="card"><strong>${summary.passRate}%</strong><br/>Pass rate</div>
  </div>
  <table>
    <thead><tr><th>Endpoint</th><th>Category</th><th>Test</th><th>Expected</th><th>Actual</th><th>Duration</th><th>Result</th><th>Errors</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;
}

module.exports = { summarize, toHtml };
