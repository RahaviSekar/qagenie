// Normalizes an OpenAPI 3.0 document into a flat, easy-to-use endpoint list.
// Deliberately dependency-free (no swagger-parser) so this module has zero
// new npm installs beyond what QA Genie already uses.

const fs = require("fs").promises;
const path = require("path");

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];

function resolveRef(spec, ref) {
  if (!ref || typeof ref !== "string" || !ref.startsWith("#/")) return null;
  const parts = ref.replace(/^#\//, "").split("/");
  let node = spec;
  for (const p of parts) {
    if (node == null) return null;
    node = node[p];
  }
  return node;
}

// Recursively resolve $ref pointers within a schema object (shallow-safe,
// avoids infinite loops on simple specs like the sample one).
function resolveSchema(spec, schema, depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 10) return schema;
  if (schema.$ref) {
    const resolved = resolveRef(spec, schema.$ref);
    return resolveSchema(spec, resolved, depth + 1);
  }
  if (schema.type === "array" && schema.items) {
    return { ...schema, items: resolveSchema(spec, schema.items, depth + 1) };
  }
  if (schema.type === "object" || schema.properties) {
    const properties = {};
    for (const [key, val] of Object.entries(schema.properties || {})) {
      properties[key] = resolveSchema(spec, val, depth + 1);
    }
    return { ...schema, properties };
  }
  return schema;
}

function extractRequestBodySchema(spec, operation) {
  const content = operation.requestBody?.content?.["application/json"];
  if (!content?.schema) return null;
  return resolveSchema(spec, content.schema);
}

function extractResponseSchemas(spec, operation) {
  const out = {};
  for (const [status, def] of Object.entries(operation.responses || {})) {
    const schema = def?.content?.["application/json"]?.schema;
    out[status] = {
      description: def.description || "",
      schema: schema ? resolveSchema(spec, schema) : null,
    };
  }
  return out;
}

function isAuthenticated(spec, operation) {
  if (Array.isArray(operation.security)) {
    return operation.security.length > 0;
  }
  return Array.isArray(spec.security) && spec.security.length > 0;
}

/**
 * Loads and normalizes an OpenAPI spec.
 * @param {string} specPathOrUrl - local file path or http(s) URL to a JSON spec
 * @returns {Promise<{ info: object, baseUrl: string, endpoints: Array }>}
 */
async function loadSpec(specPathOrUrl) {
  let raw;
  if (/^https?:\/\//i.test(specPathOrUrl)) {
    const res = await fetch(specPathOrUrl);
    if (!res.ok) throw new Error(`Failed to fetch spec: HTTP ${res.status}`);
    raw = await res.text();
  } else {
    raw = await fs.readFile(path.resolve(specPathOrUrl), "utf8");
  }
  const spec = JSON.parse(raw);
  return normalizeSpec(spec);
}

function normalizeSpec(spec) {
  const baseUrl = spec.servers?.[0]?.url || "";
  const endpoints = [];

  for (const [routePath, pathItem] of Object.entries(spec.paths || {})) {
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;

      const pathParams = (operation.parameters || [])
        .filter((p) => p.in === "path")
        .map((p) => ({ name: p.name, required: !!p.required, schema: p.schema || {} }));
      const queryParams = (operation.parameters || [])
        .filter((p) => p.in === "query")
        .map((p) => ({ name: p.name, required: !!p.required, schema: p.schema || {} }));

      endpoints.push({
        operationId: operation.operationId || `${method}_${routePath}`,
        method: method.toUpperCase(),
        path: routePath,
        tags: operation.tags || [],
        summary: operation.summary || "",
        authRequired: isAuthenticated(spec, operation),
        pathParams,
        queryParams,
        requestBodySchema: extractRequestBodySchema(spec, operation),
        responses: extractResponseSchemas(spec, operation),
      });
    }
  }

  return { info: spec.info || {}, baseUrl, endpoints, rawSpec: spec };
}

module.exports = { loadSpec, normalizeSpec, resolveSchema };
