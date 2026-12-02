# TitanCraftHost

A private dashboard starter for provisioning Minecraft servers through an existing Pterodactyl Panel. This repository is application code, **not** free Minecraft hosting infrastructure.

## Features
- Java/Bedrock server creation requests through the Pterodactyl Application API
- Server listing filtered to the configured panel user
- Dashboard password gate and short-lived in-memory login tokens
- Optional power controls through a Pterodactyl Client API key
- Resource request validation (up to 70 GB RAM and 520 GB disk; actual node capacity applies)

## Required infrastructure
You must provide an always-on Linux host/VPS, Docker, Pterodactyl Panel and Wings, a configured node, compatible Java and Bedrock eggs, available allocations, and valid API keys. GitHub Pages cannot run this Node backend or Minecraft servers. No unlimited-player or 24/7 guarantee is possible without sufficient hardware and network capacity.

## Setup
1. Copy `.env.example` to `.env` on your backend host. Never commit `.env`.
2. Fill every Pterodactyl value with real IDs and keys from your own panel. The example values are placeholders and will not work.
3. Set a long unique `DASHBOARD_PASSWORD`.
4. Run `npm install`, then `npm start`; expose port 3000 behind HTTPS.
5. Sign in using the dashboard password.
6. Confirm the configured eggs support the exact versions you select. Bedrock versions are not guaranteed unless the egg installer supports them.

## Important security notes
- Keep Application and Client API keys on the backend only. Never put them in browser JavaScript.
- Use HTTPS and a firewall; do not expose the panel API key.
- The dashboard login token is held in server memory and expires after 12 hours; restarting the backend logs everyone out.
- Before public multi-user launch, add per-user accounts, durable session storage, rate limiting, audit logging, and ownership-aware server permissions. This starter is not a production multi-tenant hosting platform.

## Configuration
See `.env.example`. `PANEL_USER_ID`, nest, egg and allocation IDs must match your Pterodactyl panel. The Client API key used for power controls must have access to the servers being controlled.
