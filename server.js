import "dotenv/config";
import express from "express";
import helmet from "helmet";
import crypto from "node:crypto";

const app = express();
app.disable("x-powered-by");
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(express.json({ limit: "20kb" }));

const required = ["PANEL_URL", "PANEL_APPLICATION_KEY", "DASHBOARD_PASSWORD", "PANEL_USER_ID", "PANEL_NEST_ID", "PANEL_EGG_JAVA_ID", "PANEL_EGG_BEDROCK_ID", "PANEL_DEFAULT_ALLOCATION_ID"];
const configured = required.every((key) => Boolean(process.env[key]));
const panelUrl = (process.env.PANEL_URL || "").replace(/\/$/, "");
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const sessions = new Map();
const sessionTtl = 12 * 60 * 60 * 1000;

app.post("/api/login", (req, res) => {
  if (!process.env.DASHBOARD_PASSWORD) return res.status(503).json({ error: "Dashboard password is not configured." });
  if (!safeEqual(req.body?.password, process.env.DASHBOARD_PASSWORD)) return res.status(401).json({ error: "Incorrect dashboard password." });
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, Date.now() + sessionTtl);
  res.json({ token, expiresIn: sessionTtl });
});
app.use("/api", (req, res, next) => {
  if (req.path === "/login" || req.path === "/status") return next();
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const expires = sessions.get(token);
  if (!expires || expires < Date.now()) { sessions.delete(token); return res.status(401).json({ error: "Please sign in again." }); }
  next();
});
app.get("/api/status", (_req, res) => res.json({ configured, provider: "Pterodactyl", note: configured ? "Panel settings detected. Check node, eggs, allocations and credentials before creating servers." : "Add the required settings to .env before using hosting features." }));

async function panelFetch(path, options = {}) {
  const response = await fetch(`${panelUrl}/api/application${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${process.env.PANEL_APPLICATION_KEY}`, Accept: "Application/vnd.pterodactyl.v1+json", "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.errors?.[0]?.detail || `Panel returned HTTP ${response.status}`);
  return data;
}
const requireConfig = (res) => {
  if (!configured) { res.status(503).json({ error: "Hosting is not configured. Complete the .env settings first." }); return false; }
  return true;
};

app.get("/api/servers", async (_req, res) => {
  if (!requireConfig(res)) return;
  try {
    const data = await panelFetch("/servers?per_page=100");
    res.json((data.data || []).filter(({ attributes: s }) => String(s.user) === String(process.env.PANEL_USER_ID)).map(({ attributes: s }) => ({
      id: s.id, identifier: s.identifier, name: s.name, status: s.status, memory: s.limits?.memory, disk: s.limits?.disk, suspended: s.suspended
    })));
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.post("/api/servers", async (req, res) => {
  if (!requireConfig(res)) return;
  const { name, game, version, memoryMb, diskMb, maxPlayers } = req.body || {};
  const safeName = String(name || "").trim().slice(0, 40);
  const memory = Number(memoryMb), disk = Number(diskMb), players = Number(maxPlayers);
  if (!/^[\w -]{3,40}$/.test(safeName)) return res.status(400).json({ error: "Server name must be 3–40 characters." });
  if (!["java", "bedrock"].includes(game)) return res.status(400).json({ error: "Choose Java or Bedrock." });
  if (!/^[0-9A-Za-z._+-]{1,30}$/.test(String(version || ""))) return res.status(400).json({ error: "Invalid version format." });
  if (!Number.isInteger(memory) || memory < 512 || memory > 71680 || !Number.isInteger(disk) || disk < 1024 || disk > 532480 || !Number.isInteger(players) || players < 1 || players > 1000) return res.status(400).json({ error: "Resource request is outside the supported limits." });
  try {
    const egg = Number(game === "java" ? process.env.PANEL_EGG_JAVA_ID : process.env.PANEL_EGG_BEDROCK_ID);
    const nest = Number(process.env.PANEL_NEST_ID);
    const allocation = Number(process.env.PANEL_DEFAULT_ALLOCATION_ID);
    const user = Number(process.env.PANEL_USER_ID);
    const image = game === "java" ? process.env.PANEL_DOCKER_IMAGE_JAVA : process.env.PANEL_DOCKER_IMAGE_BEDROCK;
    if (![egg, nest, allocation, user].every(Number.isInteger) || !image) throw new Error("Set valid panel IDs and the correct Docker image for each edition in .env.");
    const startup = game === "java" ? "java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar server.jar" : "./bedrock_server";
    const environment = game === "java"
      ? { SERVER_JARFILE: "server.jar", MINECRAFT_VERSION: String(version), BUILD_NUMBER: "latest", EULA: "TRUE" }
      : { SERVER_VERSION: String(version), SERVER_NAME: safeName, GAMEMODE: "survival", DIFFICULTY: "normal", CHEATS: "false" };
    const result = await panelFetch("/servers", { method: "POST", body: JSON.stringify({
      name: safeName, user, nest, egg, docker_image: image, startup, environment,
      limits: { memory, swap: 0, disk, io: 500, cpu: 0 },
      feature_limits: { databases: 1, backups: 2, allocations: 1 },
      allocation: { default: allocation }, start_on_completion: false
    })});
    const s = result.attributes || {};
    res.status(201).json({ message: "Server creation request submitted to your panel.", server: { id: s.id, identifier: s.identifier, name: s.name, status: s.status }, note: "Check the panel for installation progress and verify the egg supports the selected version." });
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.post("/api/servers/:id/power", async (req, res) => {
  if (!process.env.PANEL_CLIENT_KEY || !panelUrl) return res.status(503).json({ error: "Power controls need a Pterodactyl client API key with access to this server." });
  const signal = req.body?.signal;
  if (!["start", "stop", "restart", "kill"].includes(signal)) return res.status(400).json({ error: "Invalid power action." });
  try {
    const response = await fetch(`${panelUrl}/api/client/servers/${encodeURIComponent(req.params.id)}/power`, {
      method: "POST", headers: { Authorization: `Bearer ${process.env.PANEL_CLIENT_KEY}`, Accept: "Application/vnd.pterodactyl.v1+json", "Content-Type": "application/json" }, body: JSON.stringify({ signal })
    });
    if (!response.ok) throw new Error(`Power action failed: HTTP ${response.status}`);
    res.json({ ok: true, signal });
  } catch (e) { res.status(502).json({ error: e.message }); }
});

app.use(express.static("public"));
app.get("*", (_req, res) => res.sendFile(new URL("./public/index.html", import.meta.url).pathname));
const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`TitanCraftHost listening on port ${port}`));
