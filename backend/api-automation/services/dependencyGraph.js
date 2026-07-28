// Infers execution order and data dependencies across endpoints, the way a
// human QA engineer would read "create needs a token, update needs an id
// from create, delete happens last" — without being told this explicitly.

function singularize(tag) {
  if (!tag) return tag;
  return tag.endsWith("s") ? tag.slice(0, -1) : tag;
}

function findAuthEndpoint(endpoints) {
  return endpoints.find(
    (e) => e.tags.includes("auth") || /login|token|auth/i.test(e.path),
  );
}

function findCreateEndpointForResource(endpoints, resourceSingular) {
  return endpoints.find(
    (e) =>
      e.method === "POST" &&
      e.pathParams.length === 0 &&
      e.tags.some((t) => singularize(t) === resourceSingular),
  );
}

/**
 * @param {Array} endpoints - normalized endpoints from specParser
 * @returns {{ nodes: Array, order: Array }}
 *   nodes: each endpoint annotated with `dependsOn` (array of operationIds)
 *          and `produces` (variable name this endpoint's response supplies, if any)
 *   order: operationIds in a valid execution order
 */
function buildDependencyGraph(endpoints) {
  const authEndpoint = findAuthEndpoint(endpoints);

  const nodes = endpoints.map((e) => {
    const dependsOn = new Set();
    let produces = null;

    if (authEndpoint && e.operationId !== authEndpoint.operationId && e.authRequired) {
      dependsOn.add(authEndpoint.operationId);
    }

    // Self-resource dependency: PUT/GET/DELETE /resource/{id} depends on the
    // POST /resource that created it.
    const idParam = e.pathParams.find((p) => /id$/i.test(p.name));
    if (idParam && e.method !== "POST") {
      const ownTagSingular = singularize(e.tags[0]);
      const creator = findCreateEndpointForResource(endpoints, ownTagSingular);
      if (creator && creator.operationId !== e.operationId) {
        dependsOn.add(creator.operationId);
      }
    }

    // Cross-resource dependency: request body fields like "productId",
    // "customerId" imply a dependency on that resource's create endpoint.
    const bodyProps = e.requestBodySchema?.properties
      ? Object.keys(e.requestBodySchema.properties)
      : [];
    for (const prop of bodyProps) {
      const m = prop.match(/^(.*)Id$/);
      if (!m) continue;
      const resourceSingular = m[1].toLowerCase();
      const creator = findCreateEndpointForResource(endpoints, resourceSingular);
      if (creator && creator.operationId !== e.operationId) {
        dependsOn.add(creator.operationId);
      }
    }

    // What does this endpoint hand off to later steps?
    if (e.method === "POST" && e.pathParams.length === 0) {
      const tagSingular = singularize(e.tags[0]) || "resource";
      produces = `${tagSingular}Id`;
    }
    if (authEndpoint && e.operationId === authEndpoint.operationId) {
      produces = "token";
    }

    return { ...e, dependsOn: Array.from(dependsOn), produces };
  });

  const order = topologicalSort(nodes);
  return { nodes, order };
}

function topologicalSort(nodes) {
  const byId = new Map(nodes.map((n) => [n.operationId, n]));
  const visited = new Set();
  const visiting = new Set();
  const result = [];

  function visit(id) {
    if (visited.has(id)) return;
    if (visiting.has(id)) return; // cycle guard - skip re-visiting
    visiting.add(id);
    const node = byId.get(id);
    if (node) {
      for (const dep of node.dependsOn) visit(dep);
    }
    visiting.delete(id);
    visited.add(id);
    result.push(id);
  }

  // Visit DELETE operations last by sorting the initial pass order.
  const sortedInitial = [...nodes].sort((a, b) => {
    const rank = (m) => (m === "DELETE" ? 1 : 0);
    return rank(a.method) - rank(b.method);
  });

  for (const n of sortedInitial) visit(n.operationId);
  return result;
}

module.exports = { buildDependencyGraph };
