# ShipCaptain Design Spec

## Goal

A Slack-native bot that passively listens to team conversations, extracts decisions, tracks when those decisions change over time, detects drift between what the team believes and what the codebase actually shows, and visualises the full project decision history as an interactive tree accessible via a shared web link.

## Architecture

```
Slack (Events API + Slash Commands)
  ↓
Photon/Spectrum — custom Slack provider (definePlatform + @slack/bolt)
  ↓
Message Handler (TypeScript)
  ├── regular message → decision-extraction.pipe (RocketRide)
  │     extracts decision or completion signal
  │     → stores in Butterbase (decisions table)
  │     → stores/revises belief in XTrace
  │     → if XTrace finds a contradiction: immediate in-thread alert
  └── slash command router
        /connect-repo  → save repo url to Butterbase (github_repos)
        /drift         → fetch GitHub data (Octokit) + XTrace beliefs
                         → drift-detection.pipe (RocketRide, 3 agents)
                         → store report in Butterbase (drift_reports)
                         → post Block Kit summary to Slack + web link
        /seed-demo     → inject sample decisions + beliefs into Butterbase + XTrace
  ↓
Photon/Spectrum → Slack response
  ↓
Web Dashboard (hosted on Butterbase)
  reads decisions + drift_reports from Butterbase
  renders decision tree + stats + latest drift report
```

## Tech Stack

| Layer | Library / Service |
|---|---|
| Runtime | Node.js 22 (TypeScript) |
| Slack events + commands | `@slack/bolt` |
| Messaging abstraction | `spectrum-ts` (custom Slack provider) |
| Multi-agent orchestration | `rocketride` npm SDK + `.pipe` pipeline files |
| Backend + frontend hosting | Butterbase (MCP-managed schema + edge frontend) |
| Long-term memory | `@xtraceai/memory` (XTrace) |
| GitHub scanning | `@octokit/rest` |
| Frontend graph layout | `@dagrejs/dagre` + SVG |
| Build | `tsx` for dev, `tsc` for production |

## Sponsor Services

### Photon/Spectrum
Used as the messaging abstraction layer. A custom Slack provider is built with `definePlatform` from `spectrum-ts`. Slack Bolt handles the raw webhook events and Web API calls underneath; Spectrum provides the unified `for await (const [space] of app.messages)` interface that the rest of the app code targets.

The provider bridges Bolt's push model into Spectrum's async generator model using an in-memory async queue: Bolt pushes events into the queue, the Spectrum `messages` generator yields from it.

### RocketRide
Two `.pipe` pipeline files define the multi-agent workflows:

**`pipelines/decision-extraction.pipe`**
```
webhook → llm_openai (extract decision or completion signal) → response_answers
```
- Source: `webhook`
- LLM provider: `llm_openai` (primary). `llm_anthropic` available as a swap-in if needed.
- LLM prompt: classify the message as (a) a decision, (b) a completion signal, or (c) neither. If a decision: extract topic + value + confidence. If completion: extract what was completed + confidence.
- Output: JSON `{ type: "decision"|"completion"|"none", topic, value, confidence }`

**`pipelines/drift-detection.pipe`**
```
webhook
  ├→ agent_a (llm_openai): "what tech does the repo actually use?"  (analyses GitHub data)
  ├→ agent_b (llm_openai): "what does the team believe?"            (analyses XTrace facts)
  └→ agent_c (llm_openai): "summarise conflicts and aligned areas"  (synthesis)
→ response_answers (merged, Pattern 8 fan-out)
```
- Source: `webhook`
- LLM provider: `llm_openai` (primary) across all three agents. Swap to `llm_anthropic` by changing provider field in the `.pipe` file.
- Payload sent by TypeScript: `{ github: { readme, packageJson, recentCommits }, beliefs: XTraceFact[] }`
- If no repo connected: `github` field is omitted; agent_a analyses only the belief history for internal contradictions
- Output: structured JSON `{ conflicts: [...], aligned: [...], summary: string }`

### Butterbase
Persistent backend. Tables created via Butterbase MCP during setup.

**Schema:**
```sql
decisions (
  id          uuid primary key default gen_random_uuid(),
  channel_id  text not null,
  topic       text not null,          -- e.g. "Backend", "Auth"
  value       text not null,          -- e.g. "Butterbase"
  status      text not null default 'active',  -- active | done | superseded | conflict
  superseded_by uuid references decisions(id),
  source_user text,
  source_ts   text,                   -- Slack message timestamp
  confidence  float,
  created_at  timestamptz default now()
)

github_repos (
  id          uuid primary key default gen_random_uuid(),
  channel_id  text not null unique,
  repo_url    text not null,
  created_at  timestamptz default now()
)

drift_reports (
  id          uuid primary key default gen_random_uuid(),
  channel_id  text not null,
  report_json jsonb not null,         -- { conflicts, aligned, summary }
  created_at  timestamptz default now()
)
```

Web dashboard is hosted on Butterbase using its edge frontend feature. The frontend fetches `decisions` and `drift_reports` directly from Butterbase's data API using the channel ID from the URL path.

### XTrace
Used as the long-term belief memory layer via `@xtraceai/memory`. Every extracted decision is ingested as a `Fact`. When a new decision is extracted, XTrace is searched for existing facts on the same topic before storing — if a match is found with different value, a contradiction exists.

XTrace belief structure:
- Ingested as conversation turns: `{ role: "system", content: "Topic: Backend. Value: Butterbase." }`
- Tagged with `{ agent_id: channelId }` for per-channel scoping
- Searched with natural language: `"what is the current backend?"` before each new ingest

Contradiction is determined in TypeScript by comparing the search result's top fact against the newly extracted value. If they differ, the old `decisions` row is marked `superseded`, the new one is inserted, and a Slack alert fires immediately in-thread.

## File Structure

```
shipcaptain/
├── src/
│   ├── index.ts                        # Entry point: init Spectrum + start message loop
│   ├── providers/
│   │   └── slack.ts                    # definePlatform custom Slack provider
│   ├── handlers/
│   │   ├── message-handler.ts          # Runs decision-extraction pipeline, calls XTrace, alerts
│   │   ├── drift-handler.ts            # Runs drift-detection pipeline, posts report + link
│   │   ├── connect-repo-handler.ts     # Saves repo URL to Butterbase
│   │   └── seed-demo-handler.ts        # Injects sample data for demo
│   ├── pipelines/
│   │   ├── decision-extraction.ts      # RocketRide client wrapper for decision-extraction.pipe
│   │   └── drift-detection.ts          # RocketRide client wrapper for drift-detection.pipe
│   ├── db/
│   │   └── butterbase.ts               # Butterbase client + typed table operations
│   └── memory/
│       └── xtrace.ts                   # XTrace client wrapper (ingest + search)
├── pipelines/
│   ├── decision-extraction.pipe        # RocketRide pipeline JSON
│   └── drift-detection.pipe            # RocketRide pipeline JSON
├── frontend/
│   └── index.html                      # Single-page dashboard (dagre tree + panels)
├── check.ts                            # Connectivity check for all 4 services
├── .env                                # API keys (not committed)
├── env.example                         # Documented env var list
├── package.json
└── tsconfig.json
```

## Features

### Passive decision extraction
Every Slack message is sent to `decision-extraction.pipe`. The LLM classifies it and returns a confidence score (0–1):
- **Decision** (confidence ≥ 0.7): topic + value extracted → stored in Butterbase + XTrace. Bot replies with a brief acknowledgement: *"Got it — logged: Backend = Butterbase"*
- **Completion signal** (confidence ≥ 0.7, e.g. "auth is done", "shipped it", "merged the PR"): the matching `decisions` row(s) for that topic are updated to `status=done`. Bot replies: *"Marked Auth as done ✓"*
- **Neither**, or confidence < 0.7: no action, no reply — avoids spamming on casual discussion

### Proactive contradiction alerts
After extracting a decision, `xtrace.ts` searches for an existing fact on the same topic. If found with a different value:
1. Old `decisions` row marked `superseded`, `superseded_by` set to new row ID
2. New row inserted with `status=active`
3. XTrace ingests the revision
4. Bot replies in-thread immediately: *"⚠️ This contradicts an earlier decision — Backend was Supabase (yesterday). Updated."*

### `/drift` command
1. Fetch GitHub repo data via Octokit (if repo connected): README, package.json, last 10 commit messages
2. Fetch all XTrace facts for the channel
3. Send combined payload to `drift-detection.pipe`
4. Receive structured conflicts + aligned areas + summary
5. Mark conflicted `decisions` rows as `status=conflict`
6. Post Block Kit message to Slack: conflict cards (pink) + aligned cards (green) + summary text
7. Append: *"📊 Full decision tree → https://[butterbase-url]/[channel-id]"*
8. Save report to `drift_reports`

### `/connect-repo <url>`
Upserts a row in `github_repos` for the current channel. Bot confirms: *"Connected: github.com/org/repo — run /drift to scan it."*

### `/seed-demo`
Additively inserts 6 pre-written decisions + 2 contradictions + 1 completion into Butterbase and XTrace — it does not wipe existing data. Enables a compelling demo from a fresh workspace without needing prior conversation history.

Sample seed data:
- Backend: Supabase → Butterbase (contradiction + revision)
- Auth: Firebase → Clerk (contradiction — code still shows Firebase → conflict)
- API layer: REST (status=done)
- Deployment: Vercel (status=active)
- Database ORM: Prisma (status=active)
- Frontend: Next.js (status=active)

### Web Dashboard
Single HTML page hosted on Butterbase. URL: `https://[app].butterbase.app/[channel-id]`

Three sections:
1. **Stats row**: decision count, contradiction count, drift score (low/medium/high), repo connected status
2. **Decision tree**: DAG rendered with `@dagrejs/dagre` + SVG. Nodes coloured by status (blue=active, green=done, gray=superseded, pink=conflict). Edges show "evolved from" relationships via `superseded_by`. Clicking a node shows the source Slack message timestamp and author.
3. **Latest drift report**: conflict cards (topic, team belief, code evidence, confidence) + aligned cards

Data is fetched client-side from Butterbase's data API using the channel ID from the URL path. No authentication — link is publicly shareable.

## Slack Block Kit — Drift Report Format

```
[⚠️ CONFLICT] Auth provider
Team believes:  Clerk
Code shows:     Firebase SDK in package.json
Confidence:     0.91
─────────────────────────────────────────
[✅ ALIGNED] Backend
Team believes:  Butterbase
Code shows:     butterbase client in src/index.ts
Confidence:     0.97
─────────────────────────────────────────
Summary: 1 conflict, 1 aligned area. Auth needs attention.
📊 Full decision tree → https://...
```

## Environment Variables

```env
# RocketRide
ROCKETRIDE_URI=https://api.rocketride.ai
ROCKETRIDE_APIKEY=

# LLM (used inside pipelines — OpenAI is primary)
ROCKETRIDE_OPENAI_KEY=
# Optional: Anthropic fallback
ROCKETRIDE_ANTHROPIC_KEY=

# Slack (via Photon/Spectrum)
SLACK_BOT_TOKEN=
SLACK_SIGNING_SECRET=
SLACK_APP_TOKEN=

# Photon/Spectrum
SPECTRUM_PROJECT_ID=
SPECTRUM_PROJECT_SECRET=

# XTrace
XTRACE_API_KEY=

# Butterbase
BUTTERBASE_URL=
BUTTERBASE_API_KEY=

# GitHub (optional, for private repos)
GITHUB_TOKEN=
```

## Demo Flow

1. Run `/seed-demo` → workspace has realistic history instantly
2. Send a message: *"Actually let's switch from Butterbase to PlanetScale"* → bot immediately alerts: *"⚠️ Contradicts: Backend = Butterbase (today)"*
3. Run `/drift` → 3-agent RocketRide pipeline runs → Block Kit report posts showing Auth conflict
4. Click the dashboard link → decision tree visible with superseded/conflict nodes
5. Say *"Auth migration is done"* → Auth node turns green in the dashboard

Total demo runtime: ~3 minutes, all inside Slack + one browser tab.
