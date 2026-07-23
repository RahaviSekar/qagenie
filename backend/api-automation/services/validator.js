// Deterministic contract validation — no AI needed for this part, it's just
// comparing the actual response against the spec, the same way a strict
// human reviewer would (Scenario 5: contract validation).

function typeMatches(value, expectedType) {
  if (expectedType == null) return true;
  switch (expectedType) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return value !== null && typeof value === "object" && !Array.isArray(value);
    default:
      return true;
  }
}

function validateAgainstSchema(payload, schema, pathPrefix = "$") {
  const errors = [];
  if (!schema) return errors;

  if (schema.type === "array") {
    if (!Array.isArray(payload)) {
      errors.push(`${pathPrefix}: expected array, got ${typeof payload}`);
      return errors;
    }
    // Validate the first element's shape as a representative sample.
    if (payload.length && schema.items) {
      errors.push(...validateAgainstSchema(payload[0], schema.items, `${pathPrefix}[0]`));
    }
    return errors;
  }

  if (schema.type === "object" || schema.properties) {
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      errors.push(`${pathPrefix}: expected object, got ${Array.isArray(payload) ? "array" : typeof payload}`);
      return errors;
    }
    for (const requiredField of schema.required || []) {
      if (!(requiredField in payload)) {
        errors.push(`${pathPrefix}: missing required field "${requiredField}"`);
      }
    }
    for (const [field, fieldSchema] of Object.entries(schema.properties || {})) {
      if (!(field in payload)) continue;
      const value = payload[field];
      if (!typeMatches(value, fieldSchema.type)) {
        errors.push(
          `${pathPrefix}.${field}: expected type "${fieldSchema.type}", got "${Array.isArray(value) ? "array" : typeof value}"`,
        );
      }
    }
    return errors;
  }

  if (!typeMatches(payload, schema.type)) {
    errors.push(`${pathPrefix}: expected type "${schema.type}", got "${typeof payload}"`);
  }
  return errors;
}

/**
 * Validates one executed test's actual result against its expectations.
 * @returns {{ passed: boolean, errors: string[] }}
 */
function validateResult(testCase, endpoint, actual) {
  const errors = [];

  if (actual.error) {
    errors.push(`Request failed: ${actual.error}`);
    return { passed: false, errors };
  }

  if (actual.status >= 500) {
    errors.push(`Server error: HTTP ${actual.status} (this always fails, regardless of expected status)`);
  }

  if (testCase.expectedStatus != null && actual.status !== testCase.expectedStatus) {
    errors.push(`Expected HTTP ${testCase.expectedStatus}, got ${actual.status}`);
  }

  const responseSpec = endpoint.responses?.[String(actual.status)];
  if (responseSpec?.schema && actual.body !== undefined && actual.status < 400) {
    errors.push(...validateAgainstSchema(actual.body, responseSpec.schema));
  }

  // Security-category guardrail: even if a status "passes", reflected script
  // tags in the body are always a finding worth surfacing.
  if (testCase.category === "security" && typeof actual.rawText === "string") {
    if (/<script>alert\(1\)<\/script>/.test(actual.rawText)) {
      errors.push("Response reflects raw <script> payload unescaped (possible XSS risk)");
    }
  }

  return { passed: errors.length === 0, errors };
}

module.exports = { validateResult, validateAgainstSchema };
