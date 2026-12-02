import express from "express";
import Docker from "dockerode";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const app = express();
const docker = new Docker({ socketPath: process.env.DOCKER_SOCKET || "/var/run/docker.sock" });
const PORT = Number(process.env.PORT || 8787);
const API_TOKEN = process.env.HOST_AGENT_TOKEN;
const DATA_DIR = process.env.DATA_DIR || "/srv/titancrafthost";
const MAX_SERVERS = Number(process.env.MAX_SERVERS || 5);
const MAX_MEMORY_MB = Number(process.env.MAX_MEMORY_MB || 8192);
const MAX_DISK_GB = Number(process.env.MAX_DISK_GB || 50);

if (!API_TOKEN || API_TOKEN.length < 32) {
  console.error("HOST_AGENT_TOKEN must be set to a random value of at least 32 characters.");
  process.exit(1);
}
fs.mkdirSync(DATA_DIR, { recursive: true });
app.use(express.json({ limit: "32kb" }));
app.use((req, res, next) => {
  if (req.path === "/health") return next();
  const supplied = req.get("authorization") || "";
  const expected = `Bearer ${API_TOKEN}`;
  const a = Buffer.from(supplied), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: "Unauthorized" });
  next();
});
const safeId = (v) => /^[a-z0-9][a-z0-9-]{2,23}$/.test(String(v || ""));
const clamp = (v, min, max) => Math.max(min, Math.min(max, Number(v) || min));
const labels = { managed: "titancrafthost.managed", id: "titancrafthost.id", edition: "titancrafthost.edition" };
const managed = async () => {
  const all = await docker.listContainers({ all: true, filters: { label: [`${labels.managed}=true`] } });
  return all;
};
app.get("/health", async (_req, res) => {
  try { await docker.ping(); res.json({ ok: true, service: "TitanCraftHost Host Agent" }); }
  catch { res.status(503).json({ ok: false, error: "Docker is unavailable" }); }
});
app.get("/v1/servers", async (_req, res) => {
  const rows = await managed();
  res.json(rows.map(c => ({ id: c.Labels[labels.id], name: c.Names?.[0]?.replace(/^\//, ""), state: c.State, status: c.Status, edition: c.Labels[labels.edition], ports: c.Ports })));
});
app.post("/v1/servers", async (req, res) => {
  try {
    const id = String(req.body.id || "").toLowerCase();
    const edition = req.body.edition === "bedrock" ? "bedrock" : "java";
    if (!safeId(id)) return res.status(400).json({ error: "Server ID must be 3–24 lowercase letters, numbers or hyphens." });
    const current = await managed();
    if (current.length >= MAX_SERVERS) return res.status(409).json({ error: "Host server limit reached." });
    if (current.some(c => c.Labels[labels.id] === id)) return res.status(409).json({ error: "That server ID already exists." });
    const memoryMb = clamp(req.body.memoryMb, 512, MAX_MEMORY_MB);
    const diskGb = clamp(req.body.diskGb, 1, MAX_DISK_GB);
    const portStart = edition === "bedrock" ? 19132 : 25565;
    const usedPorts = new Set(current.flatMap(c => (c.Ports || []).map(p => p.PublicPort)));
    let port = portStart;
    while (usedPorts.has(port) && port < portStart + 1000) port++;
    if (port >= portStart + 1000) return res.status(409).json({ error: "No free game port is available." });
    const dir = path.join(DATA_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    const env = edition === "java"
      ? ["EULA=TRUE", "TYPE=PAPER", `MEMORY=${Math.max(512, memoryMb - 256)}M`, `MAX_PLAYERS=${clamp(req.body.maxPlayers, 1, 50)}`, "ONLINE_MODE=TRUE"]
      : ["EULA=TRUE", "SERVER_NAME=TitanCraftHost", `MAX_PLAYERS=${clamp(req.body.maxPlayers, 1, 50)}`];
    const container = await docker.createContainer({
      Image: edition === "java" ? "itzg/minecraft-server:java21" : "itzg/minecraft-bedrock-server:latest",
      name: `tch-${id}`, Env: env, WorkingDir: "/data",
      Labels: { [labels.managed]: "true", [labels.id]: id, [labels.edition]: edition },
      HostConfig: {
        Binds: [`${dir}:/data`], Memory: memoryMb * 1024 * 1024,
        NanoCpus: 2_000_000_000, PidsLimit: 512, RestartPolicy: { Name: "unless-stopped" },
        PortBindings: { [edition === "java" ? "25565/tcp" : "19132/udp"]: [{ HostPort: String(port) }] }
      },
      ExposedPorts: { [edition === "java" ? "25565/tcp" : "19132/udp"]: {} }
    });
    await container.start();
    res.status(201).json({ id, edition, port, address: process.env.PUBLIC_ADDRESS || "YOUR_SERVER_IP", state: "starting", memoryMb, diskQuotaGb: diskGb, note: "Disk quota is recorded for planning; filesystem quota enforcement must be configured on the host." });
  } catch (e) { res.status(500).json({ error: e.message || "Could not create server" }); }
});
app.post("/v1/servers/:id/:action", async (req, res) => {
  const { id, action } = req.params;
  if (!safeId(id) || !["start", "stop", "restart"].includes(action)) return res.status(400).json({ error: "Invalid request" });
  try {
    const c = docker.getContainer(`tch-${id}`);
    const info = await c.inspect();
    if (info.Config.Labels[labels.managed] !== "true") return res.status(404).json({ error: "Server not found" });
    if (action === "start") await c.start();
    if (action === "stop") await c.stop({ t: 15 });
    if (action === "restart") await c.restart({ t: 15 });
    res.json({ ok: true, id, action });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.get("/v1/servers/:id/console", async (req, res) => {
  if (!safeId(req.params.id)) return res.status(400).json({ error: "Invalid server ID" });
  try {
    const c = docker.getContainer(`tch-${req.params.id}`);
    const info = await c.inspect();
    if (info.Config.Labels[labels.managed] !== "true") return res.status(404).json({ error: "Server not found" });
    const logs = await c.logs({ stdout: true, stderr: true, tail: clamp(req.query.lines, 10, 200), timestamps: true });
    res.type("text/plain").send(logs.toString("utf8").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ""));
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.listen(PORT, "0.0.0.0", () => console.log(`TitanCraftHost Host Agent listening on ${PORT}`));
