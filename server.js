import "dotenv/config";
import express from "express";
import helmet from "helmet";

const app = express();
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(express.json({ limit: "20kb" }));
app.use(express.static("public"));

const required = ["PANEL_URL", "PANEL_APPLICATION_KEY"];
const configured = required.every((k) => process.env[k]);
const panel = (path) => `${process.env.PANEL_URL.replace(/\/$/, "")}/api/application${path}`;

app.use((req, res, next) => {
  const origin = process.env.ALLOWED_ORIGIN;
  if (origin && req.headers.origin === origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

async function panelFetch(path, options = {}) {
  const response = await fetch(panel(path), {
    ...options,
    headers: {
      Authorization: `Bearer ${process.env.PANEL_APPLICATION_KEY}`,
      Accept: "Application/vnd.pterodactyl.v1+json",
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body?.errors?.[0]?.detail || `Panel returned HTTP ${response.status}`;
    throw new Error(message);
  }
  return body;
}

app.get("/api/status", (_req, res) => {
  res.json({
    configured,
    provider: "Pterodactyl",
    note: configured
      ? "Panel connection settings are present. Server creation still depends on a configured node, egg and free allocation."
      : "Add the Pterodactyl panel settings to .env to enable real provisioning."
  });
});

app.get("/api/servers", async (_req, res) => {
  if (!configured) return res.status(503).json({ error: "Hosting backend is not configured yet." });
  try {
    const data = await panelFetch("/servers?per_page=50");
    res.json((data.data || []).map(({ attributes: s }) => ({
      id: s.id, identifier: s.identifier, name: s.name,
      status: s.status, node: s.node, memory: s.limits?.memory,
      disk: s.limits?.disk, suspended: s.suspended
    })));
  } catch (e) { res.status(502).json({ error: e.message }); }
});

app.post("/api/servers", async (req, res) => {
  if (!configured) return res.status(503).json({ error: "Hosting backend is not configured yet." });

  const { name, game, version, memoryMb, diskMb, maxPlayers } = req.body || {};
  const safeName = String(name || "").trim().slice(0, 40);
  const mem = Number(memoryMb), disk = Number(diskMb), players = Number(maxPlayers);
  if (!/^[\w -]{3,40}$/.test(safeName)) return res.status(400).json({ error: "Server name must be 3–40 letters, numbers, spaces, _ or -." });
  if (!["java", "bedrock"].includes(game)) return res.status(400).json({ error: "Choose Java or Bedrock." });
  if (!Number.isInteger(mem) || mem < 512 || mem > 71680) return res.status(400).json({ error: "RAM must be between 512 MB and 71680 MB (70 GB maximum request)." });
  if (!Number.isInteger(disk) || disk < 1024 || disk > 532480) return res.status(400).json({ error: "Storage must be between 1024 MB and 532480 MB (520 GB maximum request)." });
  if (!Number.isInteger(players) || players < 1 || players > 1000) return res.status(400).json({ error: "Player limit must be between 1 and 1000. Truly unlimited players is not technically possible." });
  if (!/^[0-9A-Za-z._+-]{1,30}$/.test(String(version || ""))) return res.status(400).json({ error: "Invalid version format." });

  const eggId = Number(game === "java" ? process.env.PANEL_EGG_JAVA_ID : process.env.PANEL_EGG_BEDROCK_ID);
  const allocationId = Number(process.env.PANEL_DEFAULT_ALLOCATION_ID);
  if (!Number.isInteger(eggId) || !Number.isInteger(allocationId)) {
    return res.status(503).json({ error: "Set valid egg IDs and a real free allocation in .env first." });
  }

  try {
    const nestId = Number(process.env.PANEL_NEST_ID || 1);
    const result = await panelFetch("/servers", {
      method: "POST",
      body: JSON.stringify({
        name: safeName,
        user: 1,
        nest: nestId,
        egg: eggId,
        docker_image: "ghcr.io/pterodactyl/yolks:java_21",
        startup: game === "java"
          ? "java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar server.jar"
          : "./bedrock_server",
        environment: game === "java"
          ? { SERVER_JARFILE: "server.jar", MINECRAFT_VERSION: String(version), BUILD_NUMBER: "latest", EULA: "TRUE" }
          : { SERVER_VERSION: String(version), SERVER_NAME: safeName, GAMEMODE: "survival", DIFFICULTY: "normal", CHEATS: "false" },
        limits: { memory: mem, swap: 0, disk, io: 500, cpu: 0 },
        feature_limits: { databases: 1, backups: 2, allocations: 1 },
        allocation: { default: allocationId },
        start_on_completion: false
      })
    });
    const s = result.attributes || {};
    res.status(201).json({
      message: "Provisioning request sent to your hosting panel.",
      server: { id: s.id, identifier: s.identifier, name: s.name, status: s.status },
      note: "Check your panel for installation status, startup variables and connection address."
    });
  } catch (e) { res.status(502).json({ error: e.message }); }
});

app.post("/api/servers/:id/power", async (req, res) => {
  if (!configured) return res.status(503).json({ error: "Hosting backend is not configured yet." });
  const { signal } = req.body || {};
  if (!["start", "stop", "restart", "kill"].includes(signal)) return res.status(400).json({ error: "Invalid power action." });
  try {
    // Client API power endpoint uses the server identifier, not numeric database ID.
    await fetch(`${process.env.PANEL_URL.replace(/\/$/, "")}/api/client/servers/${encodeURIComponent(req.params.id)}/power`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.PANEL_CLIENT_KEY || ""}`,
        Accept: "Application/vnd.pterodactyl.v1+json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ signal })
    }).then(async r => { if (!r.ok) throw new Error(`Power action failed: HTTP ${r.status}`); });
    res.json({ ok: true, signal });
  } catch (e) { res.status(502).json({ error: e.message }); }
});

app.get("*", (_req, res) => res.sendFile(new URL("./public/index.html", import.meta.url).pathname));
app.listen(process.env.PORT || 3000, () => console.log(`TitanCraftHost running on port ${process.env.PORT || 3000}`));
