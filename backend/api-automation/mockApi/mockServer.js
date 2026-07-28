// A small, real Express API implementing the sample-openapi.json contract.
// This exists so the AI API automation pipeline has something real to call.
// Swap this out for your actual application's API — the pipeline doesn't care.

const express = require("express");
const crypto = require("crypto");

function createMockApiApp() {
  const app = express();
  app.use(express.json());

  const db = {
    products: new Map(),
    customers: new Map(),
    orders: new Map(),
  };
  const VALID_TOKEN_PREFIX = "mock-token-";

  function id() {
    return crypto.randomBytes(6).toString("hex");
  }

  function requireAuth(req, res, next) {
    const auth = req.get("authorization") || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    if (!token || !token.startsWith(VALID_TOKEN_PREFIX)) {
      return res.status(401).json({ error: "Missing or invalid bearer token" });
    }
    next();
  }

  app.post("/auth/login", (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(401).json({ error: "username and password required" });
    }
    return res.json({ token: VALID_TOKEN_PREFIX + id() });
  });

  // ---- Products ----
  app.get("/products", requireAuth, (_req, res) => {
    res.json(Array.from(db.products.values()));
  });

  app.post("/products", requireAuth, (req, res) => {
    const { name, price, sku } = req.body || {};
    if (!name || typeof price !== "number") {
      return res.status(400).json({ error: "name and numeric price are required" });
    }
    const product = { id: id(), name, price, sku: sku || null };
    db.products.set(product.id, product);
    res.status(201).json(product);
  });

  app.get("/products/:id", requireAuth, (req, res) => {
    const p = db.products.get(req.params.id);
    if (!p) return res.status(404).json({ error: "Product not found" });
    res.json(p);
  });

  app.put("/products/:id", requireAuth, (req, res) => {
    const p = db.products.get(req.params.id);
    if (!p) return res.status(404).json({ error: "Product not found" });
    const { name, price, sku } = req.body || {};
    if (name != null) p.name = name;
    if (price != null) p.price = price;
    if (sku != null) p.sku = sku;
    res.json(p);
  });

  app.delete("/products/:id", requireAuth, (req, res) => {
    if (!db.products.has(req.params.id)) return res.status(404).json({ error: "Product not found" });
    db.products.delete(req.params.id);
    res.status(204).end();
  });

  // ---- Customers ----
  app.get("/customers", requireAuth, (_req, res) => {
    res.json(Array.from(db.customers.values()));
  });

  app.post("/customers", requireAuth, (req, res) => {
    const { email, name } = req.body || {};
    if (!email || !name) {
      return res.status(400).json({ error: "email and name are required" });
    }
    const customer = { id: id(), email, name };
    db.customers.set(customer.id, customer);
    res.status(201).json(customer);
  });

  // ---- Orders ----
  app.post("/orders", requireAuth, (req, res) => {
    const { productId, customerId, quantity } = req.body || {};
    if (!productId || !customerId || typeof quantity !== "number") {
      return res.status(400).json({ error: "productId, customerId and numeric quantity are required" });
    }
    if (!db.products.has(productId)) {
      return res.status(400).json({ error: `Unknown productId ${productId}` });
    }
    if (!db.customers.has(customerId)) {
      return res.status(400).json({ error: `Unknown customerId ${customerId}` });
    }
    const order = { id: id(), productId, customerId, quantity, status: "created" };
    db.orders.set(order.id, order);
    res.status(201).json(order);
  });

  app.put("/orders/:id", requireAuth, (req, res) => {
    const o = db.orders.get(req.params.id);
    if (!o) return res.status(404).json({ error: "Order not found" });
    const { status } = req.body || {};
    if (!status) return res.status(400).json({ error: "status is required" });
    o.status = status;
    res.json(o);
  });

  app.delete("/orders/:id", requireAuth, (req, res) => {
    if (!db.orders.has(req.params.id)) return res.status(404).json({ error: "Order not found" });
    db.orders.delete(req.params.id);
    res.status(204).end();
  });

  return app;
}

module.exports = { createMockApiApp };
