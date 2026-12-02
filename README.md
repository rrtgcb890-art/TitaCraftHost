# TitanCraftHost

A GitHub-ready Minecraft hosting dashboard starter. It connects to an existing **Pterodactyl Panel** to request server provisioning. GitHub Pages alone cannot run Minecraft servers; a real always-on host/node is required.

## Features
- Java and Bedrock server creation form
- RAM, disk and player-limit fields (validated against requested upper bounds)
- Server listing and basic power controls
- Pterodactyl API key stays on the backend, not in browser code
- Docker deployment

## Important limits
- 70 GB RAM and 520 GB disk are request ceilings in the UI/API, **not free resources included with this project**. Your Pterodactyl node must physically have those resources available.
- There is no technically unlimited player count. The panel limits a request to 1,000 here; real capacity depends on CPU, RAM, network and server software.
- 24/7 uptime requires an always-on machine and reliable hosting plan.
- Bedrock `1.26.66` is not hard-coded as a guaranteed supported release. Enter it only if the Bedrock egg/installer on your panel supports it.
- The example provisioning payload must be adapted to the exact Java/Bedrock eggs and environment variables installed in your panel before production use.
- The starter assumes a trusted, private operator. Do not expose an Application API key to users or the public internet. Add authentication, per-user ownership checks, rate limits, CSRF/origin protections, and proper client-key handling before public deployment.

## Run locally
1. Install Node.js 20+ and Docker (or run Node directly).
2. Copy `.env.example` to `.env`.
3. Configure `PANEL_URL`, `PANEL_APPLICATION_KEY`, egg IDs, nest ID and a real free allocation from your Pterodactyl installation.
4. Run `npm install && npm start`, then open `http://localhost:3000`.

Or run `docker compose up -d --build`.

## Pterodactyl setup needed
Create/identify:
- A Panel and at least one online Wings node
- Java and Bedrock eggs with valid startup/environment settings
- A node allocation (IP:port) available for new servers
- A dedicated panel user for server ownership
- Application API credentials for provisioning

The sample currently uses `user: 1` and generic startup values. Change these to the intended panel user and the exact egg configuration. The power endpoint requires a separate **Client API key**; implement secure per-server authorization before enabling it for multiple users.

## GitHub
Push this folder to a new GitHub repository. Host the Node backend on an always-on server/VPS with Docker. GitHub Pages can host only static frontend files and cannot run this backend or Minecraft itself.
