# TitanCraftHost

Our own Minecraft hosting control-plane and node-agent project. This repository contains the application code; it does not include physical compute capacity.

## Architecture

- **TitanCraft Panel/API** â dashboard backend, login and server-management API (`server.js`).
- **TitanCraft Engine Node** â our node agent that provisions and controls Minecraft containers (`host-agent/`).
- **Node runtime** â Docker Engine on a Linux machine. Docker is a low-level container runtime, not a hosting provider or control panel.
- **Public preview** â GitHub Pages is a static UI preview only. It cannot run Node.js or Minecraft processes.

## Current prototype features

- Single shared dashboard password with in-memory 12-hour sessions, expired-session cleanup and per-IP login throttling.
- Server create/list/start/stop/restart requests routed through our own node agent.
- Java (Paper) and Bedrock container templates.
- Node-side RAM, CPU and process limits; per-node server count and port allocation.
- Agent bearer-token authentication; secrets stay on the backend.
- Java RCON command submission and a Java plugin JAR list/upload/delete manager (restart to load newly uploaded plugins).

## Requirements to run real servers

- A dedicated Linux computer/server with Docker Engine and enough RAM, CPU and SSD capacity.
- Public IP/domain and firewall access for the selected Java TCP or Bedrock UDP ports.
- HTTPS reverse proxy for the dashboard, and private network access between panel and node.
- Copy `.env.example` to `.env` for the panel and `.env.host.example` to `.env.host` for the node. Generate separate long random secrets locally. Never commit real `.env` files or paste secrets into chat.
- Configure actual filesystem/project quotas before promising disk allocations. The prototype currently records requested disk size but does not enforce a hard disk quota.

## Start the panel

```sh
npm install
cp .env.example .env
# Edit .env with real values
npm start
```

## Start the node

On the Linux machine that has Docker installed:

```sh
cp .env.host.example .env.host
# Edit .env.host with a unique HOST_AGENT_TOKEN and public address
docker compose -f docker-compose.host.yml up -d --build
```

The Compose file binds the node API to localhost. Keep it private; do not expose the Docker socket or node API directly to the internet. The panel must be able to reach the node URL over a trusted private network.

## API

Panel endpoints:
- `POST /api/login` with `{"password":"..."}`
- `GET /api/status`
- Authenticated `GET /api/servers`
- Authenticated `POST /api/servers` with `{"name":"Survival","edition":"java","version":"1.21.4","memoryMb":2048,"diskGb":5,"maxPlayers":20}`
- Authenticated `POST /api/servers/:id/start|stop|restart`
- Authenticated `GET /api/servers/:id/console` (recent log output)
- Authenticated `POST /api/servers/:id/command` with `{command: "list"}` (Java/RCON only)
- Authenticated `GET|POST /api/servers/:id/plugins` and `DELETE /api/servers/:id/plugins/:name` (Java only; upload limit 9 MB)

Node endpoints are internal and require `Authorization: Bearer <HOST_AGENT_TOKEN>`.

## Important limitations

This is an experimental single-node prototype, not a public multi-tenant production host. Authentication is still one shared dashboard password with in-memory sessions; there are no individual user accounts, per-user server ownership, durable sessions, billing, backup/restore, file manager, hard filesystem quota enforcement, automatic node scheduling or multi-node orchestration. Login throttling is process-local and is not a substitute for a production rate limiter. The console displays recent logs and supports one-line Java RCON commands; it is not a full interactive terminal. The disk allocation is currently a recorded request, not an enforced quota. Docker socket access is highly privileged: use a dedicated host, restrict access and keep the node API private. Do not advertise unlimited players, unlimited storage or guaranteed 24/7 uptime; capacity is limited by the actual machine.

Minecraft server software and the Minecraft client protocol are not being reimplemented here. Java and Bedrock support uses compatible server distributions in isolated containers. Follow the applicable Minecraft EULA and server software terms.
