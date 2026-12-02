import express from "express";
import Docker from "dockerode";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const app = express();
const docker = new Docker({ socketPath: process.env.DOCKER_SOCKET || "/var/run/docker.sock" });
const PORT = Number(process.env.PORT || 8787);
const TOKEN = process.env.HOST_AGENT_TOKEN || "";
const DATA_DIR = path.resolve(process.env.DATA_DIR || "/srv/titancrafthost");
const MAX_SERVERS = Number(process.env.MAX_SERVERS || 5);
const MAX_MEMORY_MB = Number(process.env.MAX_MEMORY_MB || 8192);
const MAX_DISK_GB = Number(process.env.MAX_DISK_GB || 50);
if (TOKEN.length < 32) {
  console.error("HOST_AGENT_TOKEN must be a random secret of at least 32 characters.");
  process.exit(1);
}
fs.mkdirSync(DATA_DIR, { recursive: true });
app.disable("x-powered-by");
app.use(express.json({ limit: "16kb" }));
app.use((req, res, next) => {
  if (req.path === "/health") return next();
  const actual = Buffer.from(req.get("authorization") || "");
  const expected = Buffer.from(`Bearer ${TOKEN}`);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return res.status(401).json({ error: "Unauthorized" });
  next();
});
const validId = id => /^[a-z0-9][a-z0-9-]{2,23}$/.test(String(id || ""));
const bounded = (value, min, max) => Math.max(min, Math.min(max, Number(value) || min));
const tags = { managed: "titancrafthost.managed", id: "titancrafthost.id", edition: "titancrafthost.edition", disk: "titancrafthost.disk-gb", version: "titancrafthost.version" };
async function listManaged() {
  return docker.listContainers({ all: true, filters: { label: [`${tags.managed}=true`] } });
}
async function getManaged(id) {
  const container = docker.getContainer(`tch-${id}`);
  const info = await container.inspect();
  if (info.Config.Labels?.[tags.managed] !== "true" || info.Config.Labels?.[tags.id] !== id) throw new Error("Managed server not found.");
  return container;
}
app.get("/health", async (_req, res) => {
  try { await docker.ping(); res.json({ ok: true, service: "TitanCraft Engine Node" }); }
  catch { res.status(503).json({ ok: false, error: "Docker is unavailable." }); }
});
app.get("/v1/servers", async (_req, res) => {
  try {
    const rows = await listManaged();
    res.json(rows.map(c => ({
      id: c.Labels[tags.id], name: c.Names?.[0]?.replace(/^\//, ""), state: c.State,
      status: c.Status, edition: c.Labels[tags.edition], version: c.Labels[tags.version],
      diskGb: Number(c.Labels[tags.disk] || 0), ports: c.Ports
    })));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post("/v1/servers", async (req, res) => {
  try {
    const body = req.body || {};
    const id = String(body.id || "").toLowerCase();
    const name = String(body.name || id).trim().slice(0, 40);
    const edition = body.edition;
    const version = String(body.version || "").trim();
    if (!validId(id)) return res.status(400).json({ error: "Invalid server ID." });
    if (!["java", "bedrock"].includes(edition)) return res.status(400).json({ error: "Choose Java or Bedrock." });
    if (!/^[0-9A-Za-z._+-]{1,24}$/.test(version)) return res.status(400).json({ error: "Invalid version." });
    const memoryMb = Number(body.memoryMb), diskGb = Number(body.diskGb), maxPlayers = Number(body.maxPlayers);
    if (!Number.isInteger(memoryMb) || memoryMb < 512 || memoryMb > MAX_MEMORY_MB) return res.status(400).json({ error: "RAM request exceeds this node's limit." });
    if (!Number.isInteger(diskGb) || diskGb < 1 || diskGb > MAX_DISK_GB) return res.status(400).json({ error: "Storage request exceeds this node's limit." });
    if (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > 100) return res.status(400).json({ error: "Player limit must be 1–100." });
    const rows = await listManaged();
    if (rows.length >= MAX_SERVERS) return res.status(409).json({ error: "Node server limit reached." });
    if (rows.some(c => c.Labels[tags.id] === id)) return res.status(409).json({ error: "Server ID already exists." });
    const portStart = edition === "bedrock" ? 19132 : 25565;
    const portKey = edition === "bedrock" ? "19132/udp" : "25565/tcp";
    const protocol = edition === "bedrock" ? "udp" : "tcp";
    const usedPorts = new Set(rows.flatMap(c => (c.Ports || []).filter(p => p.Type === protocol).map(p => p.PublicPort)));
    let port = portStart;
    while (usedPorts.has(port) && port < portStart + 1000) port++;
    if (port >= portStart + 1000) return res.status(409).json({ error: "No free game port is available." });
    const directory = path.join(DATA_DIR, id);
    fs.mkdirSync(directory, { recursive: true });
    const env = edition === "java"
      ? ["EULA=TRUE", "TYPE=PAPER", `VERSION=${version}`, `MEMORY=${Math.max(384, memoryMb - 256)}M`, `MAX_PLAYERS=${maxPlayers}`, "ONLINE_MODE=TRUE"]
      : ["EULA=TRUE", `VERSION=${version}`, `SERVER_NAME=${name || "TitanCraftHost"}`, `MAX_PLAYERS=${maxPlayers}`];
    const image = edition === "java" ? "itzg/minecraft-server:java21" : "itzg/minecraft-bedrock-server:latest";
    const container = await docker.createContainer({
      Image: image, name: `tch-${id}`, Env: env, WorkingDir: "/data",
      Labels: { [tags.managed]: "true", [tags.id]: id, [tags.edition]: edition, [tags.disk]: String(diskGb), [tags.version]: version },
      HostConfig: {
        Binds: [`${directory}:/data`], Memory: memoryMb * 1024 * 1024,
        MemorySwap: memoryMb * 1024 * 1024, NanoCpus: 2_000_000_000, PidsLimit: 512,
        RestartPolicy: { Name: "unless-stopped" },
        PortBindings: { [portKey]: [{ HostPort: String(port) }] }
      },
      ExposedPorts: { [portKey]: {} }
    });
    await container.start();
    res.status(201).json({
      id, name, edition, version, port, state: "starting", memoryMb, diskGb, maxPlayers,
      address: process.env.PUBLIC_ADDRESS || "SET_HOST_PUBLIC_ADDRESS",
      note: "Disk size is recorded as an allocation request; hard filesystem quota enforcement is not implemented yet."
    });
  } catch (e) { res.status(500).json({ error: e.message || "Could not create server." }); }
});
app.post("/v1/servers/:id/:action", async (req, res) => {
  const { id, action } = req.params;
  if (!validId(id) || !["start", "stop", "restart"].includes(action)) return res.status(400).json({ error: "Invalid server action." });
  try {
    const c = await getManaged(id);
    if (action === "start") await c.start();
    if (action === "stop") await c.stop({ t: 15 });
    if (action === "restart") await c.restart({ t: 15 });
    res.json({ ok: true, id, action });
  } catch (e) { res.status(404).json({ error: e.message }); }
});
app.get("/v1/servers/:id/console", async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid server ID." });
  try {
    const c = await getManaged(req.params.id);
    const output = await c.logs({ stdout: true, stderr: true, tail: bounded(req.query.lines, 10, 200), timestamps: true });
    const logs = output.toString("utf8").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
    res.json({ logs });
  } catch (e) { res.status(404).json({ error: e.message }); }
});
app.listen(PORT, "0.0.0.0", () => console.log(`TitanCraft Engine Node listening on ${PORT}`));
