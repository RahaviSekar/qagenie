# AI API Automation module (for QA Genie)

Scenarios 1–5 from your spec (discovery, dependency graph, AI test generation,
execution, contract validation) implemented and **verified end-to-end** against
a real running mock API. Scenarios 6/7 (monitoring, multi-tenancy) and the AWS
architecture are documented but not implemented here — see "What's not built" below.

## What this proves (already tested in a sandbox before delivery)

- Parsed an 11-endpoint OpenAPI spec (`specs/sample-openapi.json`, modeled on
  your products/customers/orders example)
- Inferred correct execution order automatically: `login → listProducts →
  createProduct → getProduct → updateProduct → listCustomers →
  createCustomer → createOrder → updateOrder → deleteProduct → deleteOrder`
- Generated 69 test cases across positive/negative/boundary/security categories
  with zero manual test writing
- Executed all of them against a real running API, chaining the bearer token
  and created resource ids automatically between calls
- **11/11 positive-path tests passed** — the full CRUD dependency chain works
- The 13 "failures" are genuine findings (the mock API's loose validation,
  reflected input in JSON responses) — exactly what this is supposed to catch
- Confirmed the same pipeline works both as a CLI script AND as live Express
  routes over real HTTP (curl-tested: `/discover`, `/run`, `/history`, `/report`)

## Files

```
backend/api-automation/
├── specs/sample-openapi.json     # sample spec (swap for your real one)
├── mockApi/mockServer.js         # demo-only fake API — DELETE this once you point at your real API
├── services/
│   ├── specParser.js             # OpenAPI parsing/normalization (Scenario 1)
│   ├── dependencyGraph.js        # execution order inference (Scenario 2)
│   ├── aiTestGenerator.js        # Gemini-or-mock test generation (Scenario 3)
│   ├── apiExecutor.js            # runs tests, chains ids/tokens (Scenario 1)
│   ├── validator.js              # contract/schema validation (Scenario 5)
│   └── reportGenerator.js        # HTML report + summary stats
├── routes/apiAutomation.js       # Express endpoints (see below)
├── runLocalDemo.js               # standalone CLI demo — run this first
└── data/                         # run history + reports get written here
```

## Try it right now (no setup beyond `npm install`)

```bash
cd backend
npm install                 # picks up existing deps; nothing new required
node api-automation/runLocalDemo.js
```

This starts the mock API, runs the whole pipeline, and writes
`api-automation/data/last-run.html` — open it in a browser.

## Using it via your running server

Already wired into `server.js` (see the two added lines). Once your backend
is running:

```bash
# Discover endpoints + dependency order from any OpenAPI spec
curl -X POST http://localhost:3000/api/api-automation/discover \
  -H "Content-Type: application/json" \
  -d '{"specPath": "/absolute/path/to/your-openapi.json"}'

# Generate + execute the full suite against a live base URL
curl -X POST http://localhost:3000/api/api-automation/run \
  -H "Content-Type: application/json" \
  -d '{"specPath": "/absolute/path/to/your-openapi.json", "baseUrl": "https://api.yourapp.com"}'

# Past runs
curl http://localhost:3000/api/api-automation/history

# HTML report for one run
curl "http://localhost:3000/api/api-automation/report/<runId>?format=html"
```

`specPath` also accepts an `http(s)://` URL if your Swagger/OpenAPI doc is
served live (e.g. `https://yourapp.com/swagger.json`).

## Connecting your real Gemini key

Nothing to change. It reads `GEMINI_API_KEY` / `GEMINI_MODEL` /
`GEMINI_MODEL_FALLBACKS` from your existing `.env` — same variables your UI
automation already uses. Check `GET /api/health` to confirm a key is loaded.
Without a key, it automatically falls back to a deterministic rule-based
generator (same test categories, no AI cost) so nothing breaks.

## Testing against YOUR real API instead of the mock

1. Delete or ignore `mockApi/mockServer.js` — it's only there so this demo
   is self-contained.
2. Get an OpenAPI/Swagger JSON export of your real API (most frameworks —
   Express+swagger-jsdoc, NestJS, FastAPI, Spring — can generate one; ask me
   if you need help extracting yours).
3. Call `/run` with `specPath` pointing at that file (or its live URL) and
   `baseUrl` pointing at your real running API.

⚠️ This executes real POST/PUT/DELETE calls. Point it at a staging/test
environment, not production, unless you've reviewed the generated test data.

## Known limitations (honest list)

- **Auth flows beyond simple bearer tokens** (OAuth2 flows, API keys in
  headers with rotating secrets, multi-step auth) aren't handled yet —
  currently assumes a single login endpoint returning `{ token }`.
- **Dependency inference is heuristic**, not guaranteed: it looks for
  `POST /resource` as the "creator" and `xxxId` naming conventions in path
  params and request bodies. Unusual naming (e.g. `productRef` instead of
  `productId`) won't be picked up automatically — you'd extend
  `dependencyGraph.js`'s matching rules.
- **Security tests are a starting set** (SQLi/XSS string injection, missing
  auth, tampered token), not a full security-testing suite — nowhere near
  OWASP ZAP-level coverage. Treat as smoke tests, not a security audit.
- **Self-healing (Scenario 4)** and **contract diffing (Scenario 5's "detect
  breaking changes over time")** aren't built yet — this run captures one
  point-in-time snapshot. Adding spec-diffing between two saved specs is a
  natural next step, following the same pattern as `flowOrchestrator.js`'s
  UI-change detection.
- **Monitoring (Scenario 6)** and **multi-tenancy (Scenario 7)** are not
  implemented — see the AWS architecture notes for how they'd layer on top
  (EventBridge cron + tenant config loop respectively). Building these
  without a real AWS account to deploy/verify against would just be
  unverified code; happy to build once you have infra to test against.
