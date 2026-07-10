/**
 * Walk Playwright JSON reporter output and list each test with status + error text.
 */
function looksLikePlaywrightReport(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  if (Array.isArray(obj.suites)) return true;
  if (Array.isArray(obj.errors)) return true;
  if (obj.stats && typeof obj.stats === "object") return true;
  if (obj.config && typeof obj.config === "object") return true;
  return false;
}

function extractBalancedJsonCandidates(raw) {
  const text = String(raw || "");
  const candidates = [];
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
      continue;
    }

    if (ch === "}") {
      if (depth > 0) depth -= 1;
      if (depth === 0 && start >= 0) {
        candidates.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }

  return candidates;
}

function walkForTests(node, out, inheritedTitle = "") {
  if (!node || typeof node !== "object") return;

  const nodeTitle = node.title || inheritedTitle;

  if (Array.isArray(node.specs)) {
    for (const spec of node.specs) {
      const specTitle = spec.title || inheritedTitle || "Unnamed test";
      if (Array.isArray(spec.tests)) {
        for (const t of spec.tests) {
          const res = Array.isArray(t.results) && t.results.length ? t.results[t.results.length - 1] : null;
          const titlePath =
            Array.isArray(t.titlePath) && t.titlePath.length ? t.titlePath.join(" › ") : specTitle;
          out.push({
            title: t.title || specTitle,
            fullTitle: titlePath,
            status: res?.status || t.status || "unknown",
            durationMs: typeof res?.duration === "number" ? res.duration : null,
            errorMessage: res?.error?.message || (typeof res?.error === "string" ? res.error : null) || null,
            specLine: res?.error?.location?.line ?? res?.errorLocation?.line ?? null,
          });
        }
      }
      if (Array.isArray(spec.suites)) {
        for (const nested of spec.suites) walkForTests(nested, out, specTitle);
      }
    }
  }

  if (Array.isArray(node.tests) && !Array.isArray(node.specs)) {
    for (const t of node.tests) {
      const res = Array.isArray(t.results) && t.results.length ? t.results[t.results.length - 1] : null;
      const titlePath = Array.isArray(t.titlePath) && t.titlePath.length ? t.titlePath.join(" › ") : "";
      const title = t.title || nodeTitle || titlePath || "Unnamed test";
      out.push({
        title,
        fullTitle: titlePath || title,
        status: res?.status || t.status || "unknown",
        durationMs: typeof res?.duration === "number" ? res.duration : null,
        errorMessage: res?.error?.message || (typeof res?.error === "string" ? res.error : null) || null,
        specLine: res?.error?.location?.line ?? res?.errorLocation?.line ?? null,
      });
    }
  }

  if (Array.isArray(node.suites)) {
    for (const s of node.suites) walkForTests(s, out, nodeTitle);
  }
}

function tryParsePlaywrightJsonReport(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  try {
    const direct = JSON.parse(text);
    if (looksLikePlaywrightReport(direct)) return direct;
  } catch {
    /* fall through */
  }

  const candidates = extractBalancedJsonCandidates(raw);
  for (let i = candidates.length - 1; i >= 0; i--) {
    const slice = candidates[i].trim();
    if (slice.length < 50) continue;
    try {
      const parsed = JSON.parse(slice);
      if (looksLikePlaywrightReport(parsed)) return parsed;
    } catch {
      /* continue */
    }
  }
  return null;
}

function extractGlobalErrors(json) {
  if (!json || !Array.isArray(json.errors)) return [];
  return json.errors.map((e) => ({
    title: "Generated test file — load error",
    fullTitle: e.location?.file || "spec",
    status: "failed",
    durationMs: null,
    errorMessage: e.message || "Unknown error loading spec",
    specLine: e.location?.line ?? null,
  }));
}

function extractTestsFromPlaywrightJson(json) {
  if (!json || typeof json !== "object") return [];
  const out = [];
  walkForTests(json, out);
  if (out.length === 0) {
    out.push(...extractGlobalErrors(json));
  }
  return out;
}

module.exports = { tryParsePlaywrightJsonReport, extractTestsFromPlaywrightJson };
