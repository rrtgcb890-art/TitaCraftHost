import "dotenv/config";
import express from "express";
import helmet from "helmet";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD || "";
const HOST_AGENT_URL = (process.env.HOST_AGENT_URL || "").replace(/\/$/, "");
const HOST_AGENT_TOKEN = process.env.HOST_AGENT_TOKEN || "";
const PUBLIC_ADDRESS = process.env.PUBLIC_ADDRESS || "SET_HOST_PUBLIC_ADDRESS";
const MAX_MEMORY_MB = Number(process.env.MAX_MEMORY_MB || 8192);
const MAX_DISK_GB = Number(process.env.MAX_DISK_GB || 50);
const sessions = new Map();
const loginFailures = new Map();
const SESSION_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

setInterval(() => {
  const now = Date.now();
  for (const [token, expires] of sessions) if (expires <= now) sessions.delete(token);
  for (const [ip, entry] of loginFailures) if (entry.resetAt <= now) loginFailures.delete(ip);
}, 60 * 1000).unref();

if (DASHBOARD_PASSWORD.length < 12) {
  console.error("Set DASHBOARD_PASSWORD to a unique password of at least 12 characters.");
  process.exit(1);
}
if (!HOST_AGENT_URL || !HOST_AGENT_TOKEN || HOST_AGENT_TOKEN.length < 32) {
  console.error("Set HOST_AGENT_URL and a random HOST_AGENT_TOKEN (at least 32 characters).");
  process.exit(1);
}

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use((req, res, next) => {
  const isPluginUpload = req.method === "POST" && /^\/api\/servers\/[a-z0-9-]+\/plugins$/.test(req.path);
  express.json({ limit: isPluginUpload ? "13mb" : "20kb" })(req, res, next);
});

function equalSecret(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function sessionFor(req) {
  const token = String(req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const expires = sessions.get(token);
  if (!expires || expires < Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}
function requireSession(req, res, next) {
  if (!sessionFor(req)) return res.status(401).json({ error: "Please sign in again." });
  next();
}
async function agent(pathname, options = {}) {
  const response = await fetch(HOST_AGENT_URL + pathname, {
    ...options,
    signal: AbortSignal.timeout(12000),
    headers: {
      authorization: `Bearer ${HOST_AGENT_TOKEN}`,
      accept: "application/json",
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...options.headers
    }
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { error: "Host agent returned an invalid response." }; }
  if (!response.ok) throw new Error(data.error || `Host agent HTTP ${response.status}`);
  return data;
}

app.get("/api/status", async (_req, res) => {
  try {
    const health = await agent("/health", { headers: { authorization: "" } });
    res.json({ ok: true, engine: "TitanCraft Engine", node: health.service, configured: true });
  } catch {
    res.status(503).json({ ok: false, engine: "TitanCraft Engine", configured: true, note: "The host node is not reachable yet." });
  }
});
app.post("/api/login", (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  let attempts = loginFailures.get(ip);
  if (!attempts || attempts.resetAt <= now) attempts = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
  if (attempts.count >= LOGIN_MAX_FAILURES) {
    res.set("Retry-After", String(Math.max(1, Math.ceil((attempts.resetAt - now) / 1000))));
    return res.status(429).json({ error: "Too many sign-in attempts. Try again later." });
  }
  if (!equalSecret(req.body?.password, DASHBOARD_PASSWORD)) {
    attempts.count += 1;
    loginFailures.set(ip, attempts);
    if (loginFailures.size > 10000) loginFailures.delete(loginFailures.keys().next().value);
    return res.status(401).json({ error: "Incorrect dashboard password." });
  }
  loginFailures.delete(ip);
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, Date.now() + SESSION_MS);
  res.json({ token, expiresIn: SESSION_MS });
});
app.post("/api/logout", requireSession, (req, res) => {
  const token = String(req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  sessions.delete(token);
  res.json({ ok: true });
});
app.get("/api/servers", requireSession, async (_req, res) => {
  try { res.json({ servers: await agent("/v1/servers") }); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
app.post("/api/servers", requireSession, async (req, res) => {
  const name = String(req.body?.name || "").trim();
  const edition = req.body?.edition === "bedrock" ? "bedrock" : req.body?.edition === "java" ? "java" : "";
  const version = String(req.body?.version || "").trim();
  const memoryMb = Number(req.body?.memoryMb);
  const diskGb = Number(req.body?.diskGb);
  const maxPlayers = Number(req.body?.maxPlayers);
  if (!/^[\p{L}\p{N} _-]{3,32}$/u.test(name)) return res.status(400).json({ error: "Server name must be 3â32 letters, numbers, spaces, _ or -." });
  if (!edition) return res.status(400).json({ error: "Choose Java or Bedrock." });
  if (!/^[0-9A-Za-z._+-]{1,24}$/.test(version)) return res.status(400).json({ error: "Invalid Minecraft version format." });
  if (!Number.isInteger(memoryMb) || memoryMb < 512 || memoryMb > MAX_MEMORY_MB) return res.status(400).json({ error: `RAM must be between 512 and ${MAX_MEMORY_MB} MB.` });
  if (!Number.isInteger(diskGb) || diskGb < 1 || diskGb > MAX_DISK_GB) return res.status(400).json({ error: `Storage request must be between 1 and ${MAX_DISK_GB} GB.` });
  if (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > 100) return res.status(400).json({ error: "Player limit must be between 1 and 100." });
  const id = (name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 14) || "server") + "-" + crypto.randomBytes(3).toString("hex");
  try {
    const result = await agent("/v1/servers", { method: "POST", body: JSON.stringify({ id, name, edition, version, memoryMb, diskGb, maxPlayers }) });
    res.status(201).json({ ...result, address: PUBLIC_ADDRESS });
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.post("/api/servers/:id/:action", requireSession, async (req, res) => {
  if (!/^[a-z0-9][a-z0-9-]{2,23}$/.test(req.params.id) || !["start", "stop", "restart"].includes(req.params.action)) return res.status(400).json({ error: "Invalid server action." });
  try { res.json(await agent(`/v1/servers/${encodeURIComponent(req.params.id)}/${req.params.action}`, { method: "POST" })); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
app.get("/api/servers/:id/memory", requireSession, async (req, res) => {
  if (!/^[a-z0-9][a-z0-9-]{2,23}$/.test(req.params.id)) return res.status(400).json({ error: "Invalid server ID." });
  try { res.json(await agent(`/v1/servers/${encodeURIComponent(req.params.id)}/memory`)); }
  catch (e) { res.status(502).json({ error: e.message }); }
});

app.get("/api/servers/:id/console", requireSession, async (req, res) => {
  if (!/^[a-z0-9][a-z0-9-]{2,23}$/.test(req.params.id)) return res.status(400).json({ error: "Invalid server ID." });
  try {
    const logs = await agent(`/v1/servers/${encodeURIComponent(req.params.id)}/console?lines=100`);
    res.json(logs);
  } catch (e) { res.status(502).json({ error: e.message }); }
});


app.post("/api/servers/:id/command", requireSession, async (req, res) => {
  if (!/^[a-z0-9][a-z0-9-]{2,23}$/.test(req.params.id)) return res.status(400).json({ error: "Invalid server ID." });
  try { res.json(await agent(`/v1/servers/${encodeURIComponent(req.params.id)}/command`, { method: "POST", body: JSON.stringify({ command: req.body?.command }) })); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
app.get("/api/servers/:id/plugins", requireSession, async (req, res) => {
  if (!/^[a-z0-9][a-z0-9-]{2,23}$/.test(req.params.id)) return res.status(400).json({ error: "Invalid server ID." });
  try { res.json(await agent(`/v1/servers/${encodeURIComponent(req.params.id)}/plugins`)); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
app.post("/api/servers/:id/plugins", requireSession, async (req, res) => {
  if (!/^[a-z0-9][a-z0-9-]{2,23}$/.test(req.params.id)) return res.status(400).json({ error: "Invalid server ID." });
  try { res.status(201).json(await agent(`/v1/servers/${encodeURIComponent(req.params.id)}/plugins`, { method: "POST", body: JSON.stringify({ name: req.body?.name, base64: req.body?.base64 }) })); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
app.delete("/api/servers/:id/plugins/:name", requireSession, async (req, res) => {
  if (!/^[a-z0-9][a-z0-9-]{2,23}$/.test(req.params.id)) return res.status(400).json({ error: "Invalid server ID." });
  try { res.json(await agent(`/v1/servers/${encodeURIComponent(req.params.id)}/plugins/${encodeURIComponent(req.params.name)}`, { method: "DELETE" })); }
  catch (e) { res.status(502).json({ error: e.message }); }
});

app.use(express.static(path.join(root, "public"), { index: "index.html" }));
app.listen(PORT, "0.0.0.0", () => console.log(`TitanCraftHost control API listening on ${PORT}`));
