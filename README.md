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

### 2. Set up the Slack app

ShipCaptain talks to Slack over **Socket Mode** (no public request URL — it dials out, so it works behind a laptop firewall). Create the app once and copy three secrets into `.env`.

1. **Create the app** — [api.slack.com/apps](https://api.slack.com/apps) → *Create New App* → *From scratch*. Pick a name and your workspace.
2. **Enable Socket Mode** — *Settings → Socket Mode* → toggle **on**. This generates an **App-Level Token** (`xapp-…`) with the `connections:write` scope.
   → put it in **`SLACK_APP_TOKEN`**.
3. **Bot Token Scopes** — *Features → OAuth & Permissions → Scopes → Bot Token Scopes*, add:

   | Scope | Why |
   |---|---|
   | `chat:write` | post replies, contradiction alerts, and drift reports (`chat.postMessage`) |
   | `commands` | receive the three slash commands |
   | `channels:history` | read messages in public channels (passive decision capture) |
   | `groups:history` *(optional)* | same, for private channels the bot is in |

4. **Event Subscriptions** — *Features → Event Subscriptions* → toggle **on**, then under *Subscribe to bot events* add **`message.channels`** (and `message.groups` if you added `groups:history`). No request URL is needed in Socket Mode.
5. **Slash commands** — *Features → Slash Commands → Create New Command*, add all three. In Socket Mode the *Request URL* field can be any placeholder (e.g. `https://example.com`); it is ignored.

   | Command | Suggested hint |
   |---|---|
   | `/connect-repo` | `<github-url>` |
   | `/drift` | (none) |
   | `/seed-demo` | (none) |

6. **Install to workspace** — *OAuth & Permissions → Install to Workspace*. Copy the **Bot User OAuth Token** (`xoxb-…`) → **`SLACK_BOT_TOKEN`**. Then invite the bot to the channel(s) you want it to watch (`/invite @ShipCaptain`).
7. **Signing secret** — *Settings → Basic Information → App Credentials → Signing Secret* → **`SLACK_SIGNING_SECRET`**.

So the three Slack env vars map to three different pages:

| Env var | Token | Where to find it |
|---|---|---|
| `SLACK_BOT_TOKEN` | `xoxb-…` | OAuth & Permissions (after install) |
| `SLACK_APP_TOKEN` | `xapp-…` | Socket Mode (app-level token) |
| `SLACK_SIGNING_SECRET` | — | Basic Information → App Credentials |

### 3. Configure
Copy `env.example` → `.env` and fill in the values:
```bash
cp env.example .env
```

| Variable | Notes |
|---|---|
| `ROCKETRIDE_URI` | `http://localhost:5565` (local engine) — **see the RocketRide note below** |
| `ROCKETRIDE_APIKEY` | any non-empty string in local mode (e.g. `local-dev`) — not validated locally |
| `ROCKETRIDE_OPENAI_KEY` | your OpenAI key (used by the pipeline LLM nodes) |
| `SLACK_BOT_TOKEN` / `SLACK_SIGNING_SECRET` / `SLACK_APP_TOKEN` | from step 2 above |
| `SPECTRUM_PROJECT_ID` / `SPECTRUM_PROJECT_SECRET` | Photon/Spectrum project |
| `XTRACE_API_KEY` / `XTRACE_ORG_ID` | XTrace |
| `BUTTERBASE_APP_ID` / `BUTTERBASE_API_URL` | Butterbase app (bare host — the SDK appends `/v1/<appId>`) |
| `GITHUB_TOKEN` | optional, for private-repo drift scans |

> ⚠️ **RocketRide: local engine, not cloud.** `env.example` ships with cloud-looking defaults — `ROCKETRIDE_URI=https://api.rocketride.ai`, a placeholder `ROCKETRIDE_APIKEY`, and a comment saying the VS Code extension auto-populates them. **For this project, ignore that.** ShipCaptain runs against the **local** engine: set `ROCKETRIDE_URI=http://localhost:5565` and `ROCKETRIDE_APIKEY=local-dev` (any non-empty string works — the local engine requires an `Authorization` header but does not validate its value; an *empty* key makes the SDK send no auth and fail). There is **no cloud RocketRide API key** in this setup. The extension only manages the engine *container* (next step) — it does not fill in these env vars for you.

### 4. Start the RocketRide engine
Open the **RocketRide** sidebar in VS Code and connect (or open a `.pipe` and run it). This starts the local engine container (`rocketride-engine` on `127.0.0.1:5565`). It is managed by the extension and **cannot be started from the CLI**, so VS Code must be open with the engine running for the bot or the tests to work. Then ensure its data dir exists:
```bash
bash scripts/ensure-engine-data.sh
```
> The engine image ships without a writable `/opt/data`; this script creates it. Re-run after any engine restart. (A Docker "unhealthy" label is harmless — the healthcheck hits `/ping` unauthenticated and gets a 401.)

### 5. Run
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
