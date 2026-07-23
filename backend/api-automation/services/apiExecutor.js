// Executes test cases against a real running API, resolving dependencies
// between endpoints as it goes (login -> token -> create -> use created id).

const { log } = require("../../services/logEmitter");
const { generateTestsForEndpoint } = require("./aiTestGenerator");
const { validateResult } = require("./validator");

function singularize(tag) {
  if (!tag) return tag;
  return tag.endsWith("s") ? tag.slice(0, -1) : tag;
}

// A bare path param named "id" refers to THIS endpoint's own resource
// (e.g. "id" on /products/{id} means the product's id, not some generic
// "id" key) — so the resource-specific key (e.g. "productId", derived from
// the endpoint's own tag) must be tried BEFORE the literal param name.
function fillPath(routePath, pathParams, context, overrides = {}, resourceTags = []) {
  let filled = routePath;
  const resourceSingular = singularize(resourceTags[0]);
  for (const p of pathParams) {
    let value = overrides[p.name];
    if (value === undefined) {
      const resourceKey = resourceSingular ? `${resourceSingular}Id` : null;
      const genericKey = /id$/i.test(p.name) ? p.name : `${p.name}Id`;
      value = (resourceKey && context[resourceKey]) ?? context[genericKey] ?? context[p.name] ?? "1";
    }
    filled = filled.replace(`{${p.name}}`, encodeURIComponent(value));
  }
  return filled;
}

// Body fields like "productId"/"customerId" should be resolved from
// context (the real id created earlier in the run) UNLESS that exact field
// is the one deliberately being tampered with by this test case.
function resolveBodyIds(body, context, targetField) {
  if (!body || typeof body !== "object") return body;
  const resolved = { ...body };
  for (const key of Object.keys(resolved)) {
    if (key === targetField) continue;
    const m = key.match(/^(.*)Id$/);
    if (!m) continue;
    if (context[key] !== undefined) {
      resolved[key] = context[key];
    }
  }
  return resolved;
}

async function executeOne(baseUrl, endpoint, testCase, context) {
  const url = new URL(
    fillPath(endpoint.path, endpoint.pathParams, context, testCase.pathOverrides || {}, endpoint.tags),
    baseUrl,
  );
  const headers = { "Content-Type": "application/json" };

  if (endpoint.authRequired && !testCase.skipAuth) {
    const token = testCase.overrideToken || context.token;
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const resolvedBody = resolveBodyIds(testCase.body, context, testCase.targetField);
  const init = { method: endpoint.method, headers };
  if (resolvedBody !== undefined && resolvedBody !== null && endpoint.method !== "GET" && endpoint.method !== "DELETE") {
    init.body = JSON.stringify(resolvedBody);
  }

  const startedAt = Date.now();
  try {
    const res = await fetch(url.toString(), init);
    const rawText = await res.text();
    let body;
    try {
      body = rawText ? JSON.parse(rawText) : undefined;
    } catch {
      body = undefined;
    }
    return {
      status: res.status,
      body,
      rawText,
      durationMs: Date.now() - startedAt,
      url: url.toString(),
      method: endpoint.method,
    };
  } catch (e) {
    return {
      status: 0,
      error: e.message,
      durationMs: Date.now() - startedAt,
      url: url.toString(),
      method: endpoint.method,
    };
  }
}

/**
 * Runs the full suite: generates tests per endpoint (if not pre-generated),
 * executes them in dependency order, chains produced values into context,
 * and validates each result.
 *
 * @param {object} opts
 * @param {string} opts.baseUrl
 * @param {Array} opts.nodes - dependency-graph-annotated endpoints
 * @param {Array} opts.order - operationIds in execution order
 * @param {object} [opts.pregeneratedTests] - operationId -> testCase[] (skips AI call if provided)
 * @param {object} [opts.seedContext] - initial values for context, e.g. login credentials handled separately
 */
async function runSuite({ baseUrl, nodes, order, pregeneratedTests = {}, seedContext = {} }) {
  const byId = new Map(nodes.map((n) => [n.operationId, n]));
  const context = { ...seedContext };
  const results = [];

  for (const operationId of order) {
    const endpoint = byId.get(operationId);
    if (!endpoint) continue;

    const testCases = pregeneratedTests[operationId] || (await generateTestsForEndpoint(endpoint));
    log(`Running ${testCases.length} test case(s) for ${endpoint.method} ${endpoint.path}…`, "step");

    let happyPathResult = null;

    for (const testCase of testCases) {
      const actual = await executeOne(baseUrl, endpoint, testCase, context);
      const validation = validateResult(testCase, endpoint, actual);

      results.push({
        operationId,
        method: endpoint.method,
        path: endpoint.path,
        testId: testCase.id,
        category: testCase.category,
        name: testCase.name,
        expectedStatus: testCase.expectedStatus,
        actualStatus: actual.status,
        durationMs: actual.durationMs,
        passed: validation.passed,
        errors: validation.errors,
        note: testCase.note || null,
      });

      if (validation.passed) {
        log(`PASS  ${testCase.name}`, "success");
      } else {
        log(`FAIL  ${testCase.name} — ${validation.errors.join("; ")}`, "error");
      }

      // Feed the happy-path result forward so later endpoints can chain off it.
      if (testCase.category === "positive" && validation.passed && actual.body) {
        happyPathResult = actual.body;
      }
    }

    if (endpoint.produces && happyPathResult) {
      if (endpoint.produces === "token" && happyPathResult.token) {
        context.token = happyPathResult.token;
      } else if (happyPathResult.id) {
        context[endpoint.produces] = happyPathResult.id;
      }
    }
  }

  return { results, context };
}

module.exports = { runSuite, executeOne, fillPath };
