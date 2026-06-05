# ⚓ ShipCaptain

**Slack-native project intelligence.** ShipCaptain passively listens to your team's conversations, extracts the decisions you make, remembers them, detects when your stated beliefs drift from what the code actually shows, and visualizes the whole project history as an interactive decision tree.

It runs on four sponsor services end-to-end:

| Layer | Service | Role |
|---|---|---|
| 🚀 Multi-agent orchestration | **RocketRide** | `.pipe` pipelines: decision extraction + 3-agent drift detection |
| 🧈 Backend + frontend hosting | **Butterbase** | Postgres tables + the hosted web dashboard |
| 🧠 Long-term belief memory | **XTrace** | Per-channel belief facts + contradiction detection |
| 💬 Messaging layer | **Photon / Spectrum** | Custom Slack provider bridging Slack Bolt → Spectrum |

---

## What it does

- **Passive decision capture** — every message is classified by a RocketRide pipeline. Real decisions (*"we're using Butterbase"*) and completion signals (*"auth is done"*) are stored; chatter is ignored (confidence ≥ 0.7).
- **Proactive contradiction alerts** — when a new decision contradicts an existing belief in XTrace, the old decision is superseded and the bot replies in-thread immediately.
- **Drift detection** — `/drift` runs a 3-agent RocketRide pipeline comparing team beliefs (XTrace) against the actual repo (GitHub via Octokit) and posts a conflict/aligned report.
- **Live decision tree** — a Butterbase-hosted dashboard renders decisions as a DAG: blue = active, green = done, gray = superseded, pink = conflict.

## Slash commands

| Command | Effect |
|---|---|
| `/connect-repo <url>` | Link a GitHub repo to the channel |
| `/drift` | Run drift detection, post a report + dashboard link |
| `/seed-demo` | Inject realistic sample decisions + contradictions for a demo |

---

## Architecture

```
Slack
  ↓  (Bolt, Socket Mode)
Photon/Spectrum custom provider  (src/providers/slack.ts)
  ↓
Message / command handlers       (src/handlers/*)
  ├─ decision-extraction.pipe  →  Butterbase decisions + XTrace belief
  │                               └─ contradiction? → in-thread alert
  └─ drift-detection.pipe (3 agents)  →  Butterbase drift_reports
        ↑ GitHub (Octokit) + XTrace beliefs
  ↓
Web dashboard  (frontend/index.html, hosted on Butterbase)
```

## Project layout

```
src/
  index.ts                  # entry point — boots pipelines + Spectrum, runs the message loop
  providers/slack.ts        # custom Photon/Spectrum Slack provider (AsyncQueue bridge)
  handlers/                 # message + slash-command handlers
  pipelines/                # RocketRide client wrappers (decision-extraction, drift-detection)
  db/butterbase.ts          # typed Butterbase CRUD
  memory/xtrace.ts          # XTrace ingest + search + contradiction detection
pipelines/*.pipe            # RocketRide pipeline definitions
frontend/index.html         # decision-tree dashboard (dagre + d3)
scripts/ensure-engine-data.sh
tests/                      # live-integration + unit tests (vitest)
```

---

## Setup

### Prerequisites
- Node.js 22 (`tsx` for dev)
- The **RocketRide VS Code extension** (local-engine mode) — it runs the engine as a Docker container on `127.0.0.1:5565`
- Accounts/keys for Butterbase, XTrace, OpenAI, and a Slack app (Socket Mode)

### 1. Install
```bash
npm install
```

### 2. Configure
Copy `env.example` → `.env` and fill in the values:
```bash
cp env.example .env
```

| Variable | Notes |
|---|---|
| `ROCKETRIDE_URI` | `http://localhost:5565` (local engine) |
| `ROCKETRIDE_APIKEY` | any non-empty string in local mode (e.g. `local-dev`) — not validated locally |
| `ROCKETRIDE_OPENAI_KEY` | your OpenAI key (used by the pipeline LLM nodes) |
| `SLACK_BOT_TOKEN` / `SLACK_SIGNING_SECRET` / `SLACK_APP_TOKEN` | Slack app, Socket Mode |
| `SPECTRUM_PROJECT_ID` / `SPECTRUM_PROJECT_SECRET` | Photon/Spectrum project |
| `XTRACE_API_KEY` / `XTRACE_ORG_ID` | XTrace |
| `BUTTERBASE_APP_ID` / `BUTTERBASE_API_URL` | Butterbase app (bare host — the SDK appends `/v1/<appId>`) |
| `GITHUB_TOKEN` | optional, for private-repo drift scans |

### 3. Start the RocketRide engine
Open the **RocketRide** sidebar in VS Code and connect (or open a `.pipe` and run it). This starts the local engine container. Then ensure its data dir exists:
```bash
bash scripts/ensure-engine-data.sh
```
> The engine image ships without a writable `/opt/data`; this script creates it. Re-run after any engine restart.

### 4. Run
```bash
npm run check   # verify service connectivity
npm run dev     # start the bot — "ShipCaptain is live in Slack ⚓"
```

---

## Demo flow

1. `/seed-demo` — seeds Supabase→Butterbase and Firebase→Clerk decision history
2. *"We're switching from Butterbase to PlanetScale"* — instant in-thread contradiction alert
3. `/drift` — 3-agent RocketRide drift report posted to Slack
4. Open the dashboard — decision tree with superseded/conflict nodes
5. *"auth is done"* — the Auth node turns green

## Testing

```bash
npm test                                   # full suite
npx vitest run tests/butterbase.test.ts    # a single suite
```
Most tests are **live-integration** tests (real Butterbase, XTrace, and RocketRide engine). Run suites individually — executing all live-engine suites in one process can hit vitest's default 30s hook timeout under contention.

---

## Notes on RocketRide local mode

- The engine runs as Docker container `rocketride-engine` (`ghcr.io/rocketride-org/rocketride-engine`) on `127.0.0.1:5565`, managed by the VS Code extension. There is **no cloud API key** in local mode.
- The pipeline wrappers carry their system prompt in the message payload (the `prompt` node is inert in this engine build) and strip markdown fences from LLM JSON output.

🤖 Built with [Claude Code](https://claude.com/claude-code)
