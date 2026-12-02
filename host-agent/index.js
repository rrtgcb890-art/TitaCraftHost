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
app.use(express.json({ limit: "13mb" }));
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
    const rconPassword = crypto.randomBytes(24).toString("hex");
    if (edition === "java") env.push("ENABLE_RCON=TRUE", `RCON_PASSWORD=${rconPassword}`);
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
app.get("/v1/servers/:id/memory", async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid server ID." });
  try {
    const c = await getManaged(req.params.id);
    const info = await c.inspect();
    const limitBytes = Number(info.HostConfig?.Memory || 0);
    const running = Boolean(info.State?.Running);
    let usedBytes = 0;
    if (running) {
      const stats = await c.stats({ stream: false });
      usedBytes = Number(stats.memory_stats?.usage || 0);
      const cache = Number(stats.memory_stats?.stats?.cache || stats.memory_stats?.stats?.inactive_file || 0);
      usedBytes = Math.max(0, usedBytes - cache);
    }
    const memoryEnv = (info.Config?.Env || []).find(v => v.startsWith("MEMORY="));
    res.json({
      id: req.params.id, edition: info.Config.Labels?.[tags.edition] || "unknown", running,
      usedMb: Math.round(usedBytes / 1048576), limitMb: Math.round(limitBytes / 1048576),
      javaHeap: memoryEnv ? memoryEnv.slice(7) : null,
      note: running ? "Usage is measured from Docker container memory statistics; the displayed limit is this server's configured cap." : "Start the server to see live usage. Its configured RAM allocation is still shown."
    });
  } catch (e) { res.status(404).json({ error: e.message || "Could not read memory statistics." }); }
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

app.post("/v1/servers/:id/command", async (req, res) => {
  const { id } = req.params;
  const command = String(req.body?.command || "").trim();
  if (!validId(id)) return res.status(400).json({ error: "Invalid server ID." });
  if (!command || command.length > 160 || /[\\r\\n\\0]/.test(command)) return res.status(400).json({ error: "Command must be 1–160 characters on one line." });
  try {
    const c = await getManaged(id);
    const info = await c.inspect();
    if (info.Config.Labels?.[tags.edition] !== "java") return res.status(400).json({ error: "Interactive commands are currently supported for Java servers only." });
    const exec = await c.exec({ Cmd: ["rcon-cli", command], AttachStdout: true, AttachStderr: true, Tty: false });
    const stream = await exec.start({ hijack: true, stdin: false });
    let output = "";
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { stream.destroy(); reject(new Error("Command timed out.")); }, 8000);
      stream.on("data", chunk => { output += chunk.toString("utf8"); if (output.length > 12000) stream.destroy(); });
      stream.on("end", () => { clearTimeout(timer); resolve(); });
      stream.on("error", e => { clearTimeout(timer); reject(e); });
    });
    res.json({ ok: true, output: output.slice(0, 12000) });
  } catch (e) { res.status(502).json({ error: e.message || "Command failed." }); }
});
app.get("/v1/servers/:id/plugins", async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid server ID." });
  try {
    const c = await getManaged(req.params.id);
    const info = await c.inspect();
    if (info.Config.Labels?.[tags.edition] !== "java") return res.status(400).json({ error: "Plugins are available for Java servers only." });
    const directory = path.join(DATA_DIR, req.params.id, "plugins");
    fs.mkdirSync(directory, { recursive: true });
    res.json({ plugins: fs.readdirSync(directory).filter(name => /^[A-Za-z0-9_.-]+\\.jar$/i.test(name)).sort() });
  } catch (e) { res.status(404).json({ error: e.message }); }
});
app.post("/v1/servers/:id/plugins", async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid server ID." });
  const name = String(req.body?.name || "");
  const encoded = String(req.body?.base64 || "");
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\\.jar$/i.test(name) || name.includes("..")) return res.status(400).json({ error: "Use a simple .jar filename." });
  if (!encoded || encoded.length > 12 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return res.status(400).json({ error: "Plugin file is empty, invalid or larger than 9 MB." });
  try {
    const c = await getManaged(req.params.id);
    const info = await c.inspect();
    if (info.Config.Labels?.[tags.edition] !== "java") return res.status(400).json({ error: "Plugins are available for Java servers only." });
    const directory = path.join(DATA_DIR, req.params.id, "plugins");
    fs.mkdirSync(directory, { recursive: true });
    const bytes = Buffer.from(encoded, "base64");
    if (!bytes.length || bytes.length > 9 * 1024 * 1024) return res.status(400).json({ error: "Plugin file exceeds 9 MB." });
    fs.writeFileSync(path.join(directory, name), bytes, { flag: "wx" });
    res.status(201).json({ ok: true, name, note: "Restart the server to load the plugin. Only upload trusted plugin files." });
  } catch (e) { res.status(400).json({ error: e.code === "EEXIST" ? "A plugin with that filename already exists." : e.message }); }
});
app.delete("/v1/servers/:id/plugins/:name", async (req, res) => {
  if (!validId(req.params.id) || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\\.jar$/i.test(req.params.name) || req.params.name.includes("..")) return res.status(400).json({ error: "Invalid plugin filename." });
  try {
    const c = await getManaged(req.params.id);
    const info = await c.inspect();
    if (info.Config.Labels?.[tags.edition] !== "java") return res.status(400).json({ error: "Plugins are available for Java servers only." });
    const file = path.join(DATA_DIR, req.params.id, "plugins", req.params.name);
    if (!fs.existsSync(file)) return res.status(404).json({ error: "Plugin not found." });
    fs.unlinkSync(file);
    res.json({ ok: true, removed: req.params.name });
  } catch (e) { res.status(404).json({ error: e.message }); }
});

app.listen(PORT, "0.0.0.0", () => console.log(`TitanCraft Engine Node listening on ${PORT}`));
