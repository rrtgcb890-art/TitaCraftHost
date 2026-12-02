# TitanCraftHost Host Agent (experimental)

This is the first self-hosted node agent for running real Minecraft containers. It is separate from GitHub Pages: Pages only hosts static files; this agent must run on a Linux machine with Docker installed.

## Current capabilities
- Create isolated Paper Java or Bedrock containers
- Start, stop and restart managed servers
- List managed servers and read recent container logs
- Bearer-token authentication, timing-safe comparison, container labels, basic memory/CPU/process limits
- Java uses Paper on Java 21; Bedrock uses the itzg Bedrock image

## Requirements
- A Linux host with Docker Engine and Docker Compose
- Public inbound TCP 25565 for Java and UDP 19132 for Bedrock (or configured mapped ports)
- A public IP/domain and firewall rules
- Enough RAM, CPU and disk for the selected server allocations

## Run
1. On the Linux host, clone this repository.
2. Copy `.env.host.example` to `.env.host`.
3. Generate a long random token locally and put it in `HOST_AGENT_TOKEN`. Never commit or share it.
4. Set `PUBLIC_ADDRESS` to the host IP/domain.
5. Run `docker compose -f docker-compose.host.yml up -d --build`.
6. Keep port 8787 private (the compose file binds it to localhost). Put an HTTPS reverse proxy/API gateway in front of it before connecting a public website.

## API
All endpoints except `GET /health` require `Authorization: Bearer <HOST_AGENT_TOKEN>`.

- `GET /v1/servers`
- `POST /v1/servers` JSON: `{"id":"survival-01","edition":"java","memoryMb":2048,"diskGb":5,"maxPlayers":10}`
- `POST /v1/servers/:id/start`
- `POST /v1/servers/:id/stop`
- `POST /v1/servers/:id/restart`
- `GET /v1/servers/:id/console?lines=100`

## Important limitations / security
- Experimental single-node prototype, not a public multi-tenant production hosting service.
- The Docker socket grants powerful control over the host. Run only on a dedicated machine, restrict network access, keep the agent private, and use a strong secret.
- The current diskGb field is a requested allocation label, **not an enforced filesystem quota**. Configure filesystem/project quotas before offering disk allocations to users.
- No billing, user signup, backup/restore, plugin marketplace, file manager, SFTP, automatic version matrix, node scheduler, or multi-node orchestration yet.
- Do not advertise unlimited players, unlimited storage, or 24/7 uptime. Actual capacity is limited by the physical host.
- The public dashboard must call a trusted backend; never put HOST_AGENT_TOKEN in browser JavaScript or GitHub Pages.
