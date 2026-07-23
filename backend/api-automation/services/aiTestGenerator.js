// Test case generation for a single endpoint.
// Mirrors backend/services/aiService.js conventions (model chain, retry,
// JSON-fence stripping) so this drops in cleanly once a real GEMINI_API_KEY
// is available. Falls back to a deterministic, rule-based generator so the
// full pipeline is demonstrable and useful with zero API key.

const { log } = require("../../services/logEmitter");

let GoogleGenerativeAI = null;
try {
  ({ GoogleGenerativeAI } = require("@google/generative-ai"));
} catch (_) {
  // package not installed yet in this environment — mock mode will be used
}

function hasGeminiKey() {
  return Boolean(process.env.GEMINI_API_KEY) && Boolean(GoogleGenerativeAI);
}

function modelChain() {
  const primary = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();
  const extra = (
    process.env.GEMINI_MODEL_FALLBACKS ||
    "gemini-2.0-flash,gemini-2.5-flash-lite,gemini-2.0-flash-lite"
  )
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return [primary, ...extra];
}

function stripJsonFences(text) {
  if (!text) return "[]";
  return text.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
}

async function callGemini(prompt) {
  const genai = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  let lastErr;
  for (const modelName of modelChain()) {
    try {
      const model = genai.getGenerativeModel({ model: modelName });
      const result = await model.generateContent(prompt);
      return result.response.text();
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("All Gemini models failed");
}

function samplePropValue(name, schema) {
  const type = schema?.type;
  if (type === "integer") return 2;
  if (type === "number") return 19.99;
  if (type === "boolean") return true;
  if (/email/i.test(name)) return "qa-genie-test@example.com";
  if (/name/i.test(name)) return "QA Genie Test";
  if (/sku/i.test(name)) return "SKU-TEST-1";
  return `test-${name}`;
}

function sampleBody(schema) {
  if (!schema?.properties) return {};
  const body = {};
  for (const [key, propSchema] of Object.entries(schema.properties)) {
    body[key] = samplePropValue(key, propSchema);
  }
  return body;
}

function badTypeFor(schema) {
  if (schema?.type === "number" || schema?.type === "integer") return "not-a-number";
  if (schema?.type === "boolean") return "not-a-boolean";
  return 12345; // wrong type for an expected string
}

// Picks the best field to mutate for boundary/security cases: prefer a
// non-id, string-typed field (e.g. "name", "email") over an id field like
// "productId", since mutating an id doesn't exercise business-logic
// validation the way mutating a real content field does. Falls back to the
// first property if nothing better is available.
function pickTargetProperty(schema) {
  const entries = Object.entries(schema?.properties || {});
  const nonIdString = entries.find(([key, s]) => !/Id$/.test(key) && (s?.type === "string" || !s?.type));
  if (nonIdString) return [...nonIdString, false];
  const [name, s] = entries[0] || [];
  return [name, s, /Id$/.test(name || "")]; // true => had to fall back to an id field
}

/**
 * Deterministic rule-based generator, used when no Gemini key is present.
 * Produces the same *categories* (positive/negative/boundary/security) the
 * AI prompt asks for, so the rest of the pipeline behaves identically.
 */
function mockGenerate(endpoint) {
  const cases = [];
  const validBody = endpoint.requestBodySchema ? sampleBody(endpoint.requestBodySchema) : undefined;
  const successStatus = Object.keys(endpoint.responses).find((s) => s.startsWith("2")) || "200";

  // --- Positive ---
  cases.push({
    id: `${endpoint.operationId}-pos-happy`,
    category: "positive",
    name: `${endpoint.method} ${endpoint.path} — valid request succeeds`,
    body: validBody,
    expectedStatus: Number(successStatus),
  });

  // --- Negative ---
  if (endpoint.requestBodySchema?.required?.length) {
    const missingField = endpoint.requestBodySchema.required[0];
    const body = { ...validBody };
    delete body[missingField];
    cases.push({
      id: `${endpoint.operationId}-neg-missing-field`,
      category: "negative",
      name: `${endpoint.method} ${endpoint.path} — missing required field "${missingField}"`,
      body,
      expectedStatus: 400,
    });
  }
  if (endpoint.authRequired) {
    cases.push({
      id: `${endpoint.operationId}-neg-no-auth`,
      category: "negative",
      name: `${endpoint.method} ${endpoint.path} — missing authentication`,
      body: validBody,
      expectedStatus: 401,
      skipAuth: true,
    });
  }
  const idParam = endpoint.pathParams.find((p) => /id$/i.test(p.name));
  if (idParam) {
    cases.push({
      id: `${endpoint.operationId}-neg-invalid-id`,
      category: "negative",
      name: `${endpoint.method} ${endpoint.path} — non-existent id returns 404`,
      body: validBody,
      pathOverrides: { [idParam.name]: "does-not-exist-123" },
      expectedStatus: 404,
    });
  }

  // --- Boundary ---
  if (endpoint.requestBodySchema?.properties) {
    const [firstProp, firstSchema, isIdFallback] = pickTargetProperty(endpoint.requestBodySchema);
    if (firstProp) {
      cases.push({
        id: `${endpoint.operationId}-bound-empty-string`,
        category: "boundary",
        name: `${endpoint.method} ${endpoint.path} — empty string for "${firstProp}"`,
        body: { ...validBody, [firstProp]: "" },
        targetField: firstProp,
        expectedStatus: 400,
      });
      cases.push({
        id: `${endpoint.operationId}-bound-wrong-type`,
        category: "boundary",
        name: `${endpoint.method} ${endpoint.path} — wrong data type for "${firstProp}"`,
        body: { ...validBody, [firstProp]: badTypeFor(firstSchema) },
        targetField: firstProp,
        expectedStatus: 400,
      });
      // Large-payload only makes sense for real content fields, not ids —
      // mutating a foreign-key id just produces "not found", not a boundary signal.
      if (!isIdFallback) {
        cases.push({
          id: `${endpoint.operationId}-bound-large-payload`,
          category: "boundary",
          name: `${endpoint.method} ${endpoint.path} — very long value for "${firstProp}"`,
          body: { ...validBody, [firstProp]: "x".repeat(5000) },
          targetField: firstProp,
          expectedStatus: Number(successStatus), // many APIs accept this; flagged for review either way
          note: "Confirms API either accepts long input gracefully or rejects with 400 — not a 500.",
        });
      }
    }
  }

  // --- Security ---
  // Skipped entirely when the only available field is an id (SQL/XSS payloads
  // in a foreign-key field just produce a routine "not found", not a
  // meaningful security signal).
  if (endpoint.requestBodySchema?.properties) {
    const [firstProp, , isIdFallback] = pickTargetProperty(endpoint.requestBodySchema);
    if (firstProp && !isIdFallback) {
      cases.push({
        id: `${endpoint.operationId}-sec-sql-injection`,
        category: "security",
        name: `${endpoint.method} ${endpoint.path} — SQL injection payload in "${firstProp}"`,
        body: { ...validBody, [firstProp]: "' OR '1'='1'; DROP TABLE users;--" },
        targetField: firstProp,
        expectedStatus: Number(successStatus),
        note: "Must not execute as SQL or crash the server (no 500).",
      });
      cases.push({
        id: `${endpoint.operationId}-sec-xss`,
        category: "security",
        name: `${endpoint.method} ${endpoint.path} — XSS payload in "${firstProp}"`,
        body: { ...validBody, [firstProp]: "<script>alert(1)</script>" },
        targetField: firstProp,
        expectedStatus: Number(successStatus),
        note: "Response must not reflect the raw script tag unescaped.",
      });
    }
  }
  if (endpoint.authRequired) {
    cases.push({
      id: `${endpoint.operationId}-sec-tampered-token`,
      category: "security",
      name: `${endpoint.method} ${endpoint.path} — tampered/invalid bearer token`,
      body: validBody,
      expectedStatus: 401,
      overrideToken: "tampered.invalid.token",
    });
  }

  return cases;
}

async function aiGenerate(endpoint) {
  const prompt = `You are a senior API QA engineer. Given this REST endpoint definition (JSON), generate test cases as a JSON array only (no markdown fences, no prose).

Endpoint:
${JSON.stringify(
    {
      method: endpoint.method,
      path: endpoint.path,
      pathParams: endpoint.pathParams,
      requestBodySchema: endpoint.requestBodySchema,
      responses: endpoint.responses,
      authRequired: endpoint.authRequired,
    },
    null,
    2,
  )}

Generate test cases across these categories: positive, negative, boundary, security.
Each test case object must have exactly these fields:
{ "id": "string", "category": "positive|negative|boundary|security", "name": "string", "body": object|null, "pathOverrides": object|null, "expectedStatus": number, "skipAuth": boolean|null, "overrideToken": string|null, "note": string|null }
Return ONLY the JSON array.`;

  try {
    log(`Generating AI test cases for ${endpoint.method} ${endpoint.path}…`, "step");
    const text = await callGemini(prompt);
    const parsed = JSON.parse(stripJsonFences(text));
    if (Array.isArray(parsed) && parsed.length) return parsed;
    throw new Error("Empty or invalid AI response");
  } catch (e) {
    log(`AI generation failed for ${endpoint.path} (${e.message}); using rule-based fallback.`, "error");
    return mockGenerate(endpoint);
  }
}

async function generateTestsForEndpoint(endpoint) {
  if (hasGeminiKey()) {
    return aiGenerate(endpoint);
  }
  return mockGenerate(endpoint);
}

module.exports = { generateTestsForEndpoint, hasGeminiKey, mockGenerate };
