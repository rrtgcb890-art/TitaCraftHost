# TitanCraftHost Engine Node (experimental)

This is our custom node-management service. It runs on a Linux machine with Docker Engine and creates isolated Java/Bedrock server containers.

## Setup

1. Install Docker Engine and Docker Compose on a dedicated Linux machine.
2. Clone this repository.
3. Copy `.env.host.example` to `.env.host`.
4. Generate a unique random token locally (at least 32 characters) and set `HOST_AGENT_TOKEN`.
5. Set `PUBLIC_ADDRESS` to the machine's public IP or domain.
6. Run `docker compose -f docker-compose.host.yml up -d --build`.

The node API is bound to localhost by Compose. Do not expose it directly to the public internet. The panel should connect over a trusted private network. Mounting the Docker socket gives the agent powerful host control; run it only on a dedicated machine.

## API

All endpoints except `GET /health` require a bearer token.

- `GET /health`
- `GET /v1/servers`
- `POST /v1/servers` JSON: `{"id":"survival-01","name":"Survival","edition":"java","version":"1.21.4","memoryMb":2048,"diskGb":5,"maxPlayers":20}`
- `POST /v1/servers/:id/start`
- `POST /v1/servers/:id/stop`
- `POST /v1/servers/:id/restart`
- `GET /v1/servers/:id/console?lines=100`

## Current limitations

Prototype only: single node, no durable tenant accounts, interactive stdin console, backups, plugin/file manager, hard disk quota enforcement or multi-node scheduler. Disk size is metadata only. Java uses a Paper container template; Bedrock uses a compatible Bedrock server container template. Verify the requested version is supported by the selected image before provisioning.
