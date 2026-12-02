# Deployment Handoff — Dialogue for Peace AI Chatbot

## App

- **Name / one-line purpose:** AI-assisted information chatbot for UC San Diego's Dialogue for Peace program.
- **Repo:** https://github.com/vcot-events/dfp-chatbot (private? team access granted: yes)
- **Image:** `ghcr.io/vcot-events/dfp-chatbot` — build workflow status: see GitHub Actions.
- **Stack:** template-standard FastAPI served by uvicorn on port 8000.

## Configuration

| Env var | Purpose | Example (non-secret) | Secret? |
|---|---|---|---|
| `TRITONAI_MODEL` | Approved chat model ID | `api-glm-5.3-flash` | no |
| `TRITONAI_BASE_URL` | OpenAI-compatible Gateway base URL | `https://tritonai-api.ucsd.edu/v1` | no |
| `TRITONAI_API_KEY` | Bearer credential for the Gateway | — | **yes — install as Secret** |
| `RATE_LIMIT` | AI requests allowed per IP per window | `20` | no |
| `RATE_LIMIT_WINDOW_MS` | Rate-limit window in milliseconds | `900000` | no |
| `TRUST_PROXY` | Trust `X-Forwarded-For` behind the campus ingress | `true` | no |

- **Secrets needed:** A Kubernetes Secret named `dfp-chatbot-secrets` containing `TRITONAI_API_KEY`. The secret value should be delivered through the platform team's secure process, not committed to the repository.
- **Persistence:** stateless.

## Ride-along services

None.

## Helm chart

- Location in repo: `chart/`
- `helm lint` + `helm template` pass: verified locally before handoff.
- Anything non-default the team should know about: The chart references a pre-existing Secret named `dfp-chatbot-secrets`; it does not create or install it.

## Access & data

- **Audience:** campus-only (default).
- **Login needed?** no, beyond the platform's auth proxy decision.
- **Data classification:** P1/P2 only. The app is stateless and does not store chat transcripts.

## Contact

- **Developer / owner:** Dialogue for Peace chatbot development team.
- **Best way to reach for review questions:** GitHub issue in this repository.

## Legacy static deployments

- Current Sites: `https://dialogue-for-peace-chatbot.famedguide2.chatgpt.site`, published November 5, 2026, owner-only access.
- Previous GitHub Pages: `https://akshetha.github.io/dfp-chatbot/`, publishing branch `codex/github-pages`.
- GitHub pushes do not automatically redeploy either static site.

## Updated API contract

Deploy the frontend and backend together: `/api/chat` now returns validated classification labels rather than free-form `reply` text. The UI renders approved program content. A rolling mix of the old frontend and new backend (or reverse) is incompatible; deploy the container atomically. The Dockerfile includes `app/ai-contract.json` through its existing `COPY app/ ./app/` instruction. Both the Node server and FastAPI backend retain server-only Gateway credentials. A green health endpoint confirms process health, not successful model inference.
