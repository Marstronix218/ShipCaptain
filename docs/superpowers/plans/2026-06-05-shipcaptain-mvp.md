# ShipCaptain MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Slack-native bot that passively extracts project decisions, detects drift between team beliefs and the codebase, and visualises the decision history as an interactive tree hosted on Butterbase.

**Architecture:** Photon/Spectrum (custom Slack provider via `definePlatform` + Bolt) → RocketRide pipelines (decision-extraction, drift-detection) → Butterbase (persistence) + XTrace (belief memory) + Octokit (GitHub scanning) → Butterbase-hosted web dashboard.

**Tech Stack:** TypeScript/Node.js 22, `@butterbase/sdk`, `@xtraceai/memory`, `rocketride`, `spectrum-ts`, `@slack/bolt`, `@octokit/rest`, `zod`, `vitest`, `tsx`

**Must read before touching RocketRide code:** `.rocketride/docs/ROCKETRIDE_README.md`, `ROCKETRIDE_PIPELINE_RULES.md`, `ROCKETRIDE_COMPONENT_REFERENCE.md`, `ROCKETRIDE_COMMON_MISTAKES.md`, `ROCKETRIDE_typescript_API.md`

---

## File Map

```
shipcaptain/
├── src/
│   ├── index.ts                          # Entry point
│   ├── providers/
│   │   └── slack.ts                      # Spectrum custom Slack provider
│   ├── handlers/
│   │   ├── message-handler.ts            # Decision extraction + contradiction alert
│   │   ├── drift-handler.ts              # /drift command
│   │   ├── connect-repo-handler.ts       # /connect-repo command
│   │   └── seed-demo-handler.ts          # /seed-demo command
│   ├── pipelines/
│   │   ├── decision-extraction.ts        # RocketRide client wrapper
│   │   └── drift-detection.ts            # RocketRide client wrapper
│   ├── db/
│   │   └── butterbase.ts                 # Butterbase CRUD operations
│   └── memory/
│       └── xtrace.ts                     # XTrace ingest + search
├── pipelines/
│   ├── decision-extraction.pipe          # RocketRide pipeline JSON
│   └── drift-detection.pipe              # RocketRide pipeline JSON
├── frontend/
│   └── index.html                        # Single-page dashboard
├── tests/
│   ├── butterbase.test.ts
│   ├── xtrace.test.ts
│   ├── decision-extraction.test.ts
│   ├── drift-detection.test.ts
│   ├── slack-provider.test.ts
│   └── message-handler.test.ts
├── check.ts                              # Connectivity smoke test
├── .env                                  # Not committed
├── env.example
├── package.json
└── tsconfig.json
```

---

## Task 1: Project Scaffold

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `env.example`
- Create: `.gitignore`
- Create: `check.ts`

- [ ] **Step 1: Initialize package.json**

```bash
cd /Users/nori/Desktop/ShipCaptain
```

Create `package.json`:

```json
{
  "name": "shipcaptain",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "tsx src/index.ts",
    "check": "tsx check.ts",
    "test": "vitest run"
  },
  "dependencies": {
    "@butterbase/sdk": "^1.0.0",
    "@octokit/rest": "^21.0.0",
    "@slack/bolt": "^4.0.0",
    "@xtraceai/memory": "latest",
    "dotenv": "^16.4.7",
    "rocketride": "^1.2.0",
    "spectrum-ts": "latest",
    "zod": "^3.23.8"
  },
  "devDependencies": {
    "@types/node": "^20.19.0",
    "tsx": "^4.19.0",
    "typescript": "^5.5.0",
    "vitest": "^2.3.0"
  }
}
```

- [ ] **Step 2: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true
  },
  "include": ["src", "check.ts", "tests"]
}
```

- [ ] **Step 3: Create env.example**

```env
# RocketRide (auto-populated by VSCode extension — do not edit ROCKETRIDE_URI/APIKEY manually)
ROCKETRIDE_URI=https://api.rocketride.ai
ROCKETRIDE_APIKEY=your-rocketride-api-key
ROCKETRIDE_OPENAI_KEY=sk-...
ROCKETRIDE_ANTHROPIC_KEY=sk-ant-...

# Slack (Bolt — Socket Mode)
SLACK_BOT_TOKEN=xoxb-...
SLACK_SIGNING_SECRET=...
SLACK_APP_TOKEN=xapp-...

# Photon/Spectrum
SPECTRUM_PROJECT_ID=...
SPECTRUM_PROJECT_SECRET=...

# XTrace
XTRACE_API_KEY=...
XTRACE_ORG_ID=...

# Butterbase
BUTTERBASE_APP_ID=app_...
BUTTERBASE_API_URL=https://api.butterbase.ai
BUTTERBASE_ANON_KEY=...

# GitHub (optional — for private repos)
GITHUB_TOKEN=ghp_...
```

- [ ] **Step 4: Create .gitignore**

```
node_modules/
dist/
.env
*.pipe.bak
.superpowers/
frontend.zip
```

- [ ] **Step 5: Install dependencies**

Run:
```bash
export PATH="$HOME/.nvm/versions/node/v22.17.0/bin:$PATH"
npm install
```

Expected: `node_modules/` populated, no errors.

- [ ] **Step 6: Create check.ts**

```typescript
import 'dotenv/config';
import { createClient } from '@butterbase/sdk';
import { RocketRideClient } from 'rocketride';

async function check() {
  console.log('Checking Butterbase...');
  const bb = createClient({
    appId: process.env.BUTTERBASE_APP_ID!,
    apiUrl: process.env.BUTTERBASE_API_URL!,
    anonKey: process.env.BUTTERBASE_ANON_KEY,
  });
  const { error } = await bb.from('decisions').select('id').limit(1);
  if (error) console.error('  Butterbase FAIL:', error.message);
  else console.log('  Butterbase OK');

  console.log('Checking RocketRide...');
  const rr = new RocketRideClient();
  try {
    await rr.connect();
    console.log('  RocketRide OK');
    await rr.disconnect();
  } catch (e: any) {
    console.error('  RocketRide FAIL:', e.message);
  }

  console.log('Checking XTrace...');
  const res = await fetch('https://api.xtrace.ai/v1/memories?limit=1', {
    headers: {
      Authorization: `Bearer ${process.env.XTRACE_API_KEY}`,
      'X-Org-Id': process.env.XTRACE_ORG_ID ?? '',
    },
  });
  if (res.ok) console.log('  XTrace OK');
  else console.error('  XTrace FAIL:', res.status, await res.text());
}

check().catch(console.error);
```

- [ ] **Step 7: Commit scaffold**

```bash
git add package.json tsconfig.json env.example .gitignore check.ts
git commit -m "feat: project scaffold"
```

---

## Task 2: Butterbase App Init + Schema + Client

**Files:**
- Create: `src/db/butterbase.ts`
- Create: `tests/butterbase.test.ts`

- [ ] **Step 1: Create Butterbase app (via MCP)**

Ask Claude to run:
```
mcp__butterbase__init_app({ name: "shipcaptain", region: "us-east-1" })
```

Copy the returned `app_id`, `api_url`, and `anon_key` into `.env`.

- [ ] **Step 2: Create schema (via MCP)**

Ask Claude to run `mcp__butterbase__manage_schema` with:
```json
{
  "schema": {
    "tables": {
      "decisions": {
        "columns": {
          "id": { "type": "uuid", "primary": true, "default": "gen_random_uuid()" },
          "channel_id": { "type": "text", "nullable": false },
          "topic": { "type": "text", "nullable": false },
          "value": { "type": "text", "nullable": false },
          "status": { "type": "text", "nullable": false, "default": "'active'" },
          "superseded_by": { "type": "uuid", "nullable": true },
          "source_user": { "type": "text", "nullable": true },
          "source_ts": { "type": "text", "nullable": true },
          "confidence": { "type": "float8", "nullable": true },
          "created_at": { "type": "timestamptz", "default": "now()" }
        },
        "indexes": {
          "idx_decisions_channel": { "columns": ["channel_id"] },
          "idx_decisions_topic": { "columns": ["channel_id", "topic"] }
        }
      },
      "github_repos": {
        "columns": {
          "id": { "type": "uuid", "primary": true, "default": "gen_random_uuid()" },
          "channel_id": { "type": "text", "nullable": false, "unique": true },
          "repo_url": { "type": "text", "nullable": false },
          "created_at": { "type": "timestamptz", "default": "now()" }
        }
      },
      "drift_reports": {
        "columns": {
          "id": { "type": "uuid", "primary": true, "default": "gen_random_uuid()" },
          "channel_id": { "type": "text", "nullable": false },
          "report_json": { "type": "jsonb", "nullable": false },
          "created_at": { "type": "timestamptz", "default": "now()" }
        },
        "indexes": {
          "idx_drift_channel": { "columns": ["channel_id"] }
        }
      }
    }
  },
  "dry_run": false,
  "name": "shipcaptain initial schema"
}
```

- [ ] **Step 3: Write failing test**

Create `tests/butterbase.test.ts`:

```typescript
import { describe, it, expect, beforeAll } from 'vitest';
import 'dotenv/config';
import {
  insertDecision,
  getDecisions,
  markDecisionSuperseded,
  upsertRepo,
  getRepo,
  insertDriftReport,
  type Decision,
} from '../src/db/butterbase.js';

describe('butterbase', () => {
  const channelId = `test-${Date.now()}`;

  it('inserts and retrieves a decision', async () => {
    const inserted = await insertDecision({
      channel_id: channelId,
      topic: 'Backend',
      value: 'Supabase',
      status: 'active',
      confidence: 0.9,
    });
    expect(inserted.id).toBeDefined();
    expect(inserted.topic).toBe('Backend');

    const rows = await getDecisions(channelId);
    expect(rows.some(r => r.id === inserted.id)).toBe(true);
  });

  it('marks a decision superseded', async () => {
    const old = await insertDecision({
      channel_id: channelId,
      topic: 'Auth',
      value: 'Firebase',
      status: 'active',
      confidence: 0.85,
    });
    const newer = await insertDecision({
      channel_id: channelId,
      topic: 'Auth',
      value: 'Clerk',
      status: 'active',
      confidence: 0.92,
    });
    await markDecisionSuperseded(old.id, newer.id);
    const rows = await getDecisions(channelId);
    const oldRow = rows.find(r => r.id === old.id);
    expect(oldRow?.status).toBe('superseded');
    expect(oldRow?.superseded_by).toBe(newer.id);
  });

  it('upserts and retrieves a repo', async () => {
    await upsertRepo(channelId, 'https://github.com/test/repo');
    const repo = await getRepo(channelId);
    expect(repo?.repo_url).toBe('https://github.com/test/repo');
  });
});
```

- [ ] **Step 4: Run test — verify it fails**

```bash
export PATH="$HOME/.nvm/versions/node/v22.17.0/bin:$PATH"
npm test -- tests/butterbase.test.ts
```

Expected: FAIL — `Cannot find module '../src/db/butterbase.js'`

- [ ] **Step 5: Create src/db/butterbase.ts**

```typescript
import 'dotenv/config';
import { createClient } from '@butterbase/sdk';

const bb = createClient({
  appId: process.env.BUTTERBASE_APP_ID!,
  apiUrl: process.env.BUTTERBASE_API_URL!,
  anonKey: process.env.BUTTERBASE_ANON_KEY,
});

export interface Decision {
  id: string;
  channel_id: string;
  topic: string;
  value: string;
  status: 'active' | 'done' | 'superseded' | 'conflict';
  superseded_by: string | null;
  source_user: string | null;
  source_ts: string | null;
  confidence: number | null;
  created_at: string;
}

export interface GithubRepo {
  id: string;
  channel_id: string;
  repo_url: string;
  created_at: string;
}

export interface DriftReport {
  id: string;
  channel_id: string;
  report_json: DriftReportJson;
  created_at: string;
}

export interface DriftReportJson {
  conflicts: Array<{ topic: string; team_belief: string; code_evidence: string; confidence: number }>;
  aligned: Array<{ topic: string; team_belief: string; code_evidence: string; confidence: number }>;
  summary: string;
}

export async function insertDecision(
  fields: Omit<Decision, 'id' | 'created_at' | 'superseded_by' | 'source_user' | 'source_ts'> &
    Partial<Pick<Decision, 'superseded_by' | 'source_user' | 'source_ts'>>
): Promise<Decision> {
  const { data, error } = await bb.from<Decision>('decisions').insert(fields);
  if (error) throw new Error(`insertDecision: ${error.message}`);
  return data![0];
}

export async function getDecisions(channelId: string): Promise<Decision[]> {
  const { data, error } = await bb
    .from<Decision>('decisions')
    .select('*')
    .eq('channel_id', channelId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(`getDecisions: ${error.message}`);
  return data ?? [];
}

export async function markDecisionSuperseded(
  oldId: string,
  newId: string
): Promise<void> {
  const { error } = await bb
    .from<Decision>('decisions')
    .update({ status: 'superseded', superseded_by: newId })
    .eq('id', oldId);
  if (error) throw new Error(`markDecisionSuperseded: ${error.message}`);
}

export async function markDecisionDone(channelId: string, topic: string): Promise<void> {
  const { error } = await bb
    .from<Decision>('decisions')
    .update({ status: 'done' })
    .eq('channel_id', channelId)
    .eq('topic', topic)
    .eq('status', 'active');
  if (error) throw new Error(`markDecisionDone: ${error.message}`);
}

export async function markDecisionConflict(decisionId: string): Promise<void> {
  const { error } = await bb
    .from<Decision>('decisions')
    .update({ status: 'conflict' })
    .eq('id', decisionId);
  if (error) throw new Error(`markDecisionConflict: ${error.message}`);
}

export async function upsertRepo(channelId: string, repoUrl: string): Promise<void> {
  const existing = await getRepo(channelId);
  if (existing) {
    const { error } = await bb
      .from<GithubRepo>('github_repos')
      .update({ repo_url: repoUrl })
      .eq('channel_id', channelId);
    if (error) throw new Error(`upsertRepo update: ${error.message}`);
  } else {
    const { error } = await bb
      .from<GithubRepo>('github_repos')
      .insert({ channel_id: channelId, repo_url: repoUrl });
    if (error) throw new Error(`upsertRepo insert: ${error.message}`);
  }
}

export async function getRepo(channelId: string): Promise<GithubRepo | null> {
  const { data, error } = await bb
    .from<GithubRepo>('github_repos')
    .select('*')
    .eq('channel_id', channelId)
    .limit(1);
  if (error) throw new Error(`getRepo: ${error.message}`);
  return data?.[0] ?? null;
}

export async function insertDriftReport(
  channelId: string,
  reportJson: DriftReportJson
): Promise<DriftReport> {
  const { data, error } = await bb
    .from<DriftReport>('drift_reports')
    .insert({ channel_id: channelId, report_json: reportJson });
  if (error) throw new Error(`insertDriftReport: ${error.message}`);
  return data![0];
}

export async function getLatestDriftReport(channelId: string): Promise<DriftReport | null> {
  const { data, error } = await bb
    .from<DriftReport>('drift_reports')
    .select('*')
    .eq('channel_id', channelId)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(`getLatestDriftReport: ${error.message}`);
  return data?.[0] ?? null;
}
```

- [ ] **Step 6: Run test — verify it passes**

```bash
npm test -- tests/butterbase.test.ts
```

Expected: PASS (3 tests)

- [ ] **Step 7: Commit**

```bash
git add src/db/butterbase.ts tests/butterbase.test.ts
git commit -m "feat: butterbase schema and client"
```

---

## Task 3: XTrace Client

**Files:**
- Create: `src/memory/xtrace.ts`
- Create: `tests/xtrace.test.ts`

- [ ] **Step 1: Write failing test**

Create `tests/xtrace.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import 'dotenv/config';
import { ingestBelief, searchBeliefs, type Belief } from '../src/memory/xtrace.js';

describe('xtrace', () => {
  const channelId = `test-chan-${Date.now()}`;

  it('ingests and searches a belief', async () => {
    await ingestBelief(channelId, 'Backend', 'Butterbase');

    // Allow async indexing time
    await new Promise(r => setTimeout(r, 2000));

    const results = await searchBeliefs(channelId, 'What is the backend?');
    expect(results.length).toBeGreaterThan(0);
  }, 15000);

  it('finds a contradicting belief', async () => {
    await ingestBelief(channelId, 'Auth', 'Firebase');
    await new Promise(r => setTimeout(r, 2000));

    const contradicting = await findContradiction(channelId, 'Auth', 'Clerk');
    expect(contradicting).not.toBeNull();
    expect(contradicting?.value).toBe('Firebase');
  }, 15000);
});

import { findContradiction } from '../src/memory/xtrace.js';
```

- [ ] **Step 2: Run test — verify it fails**

```bash
npm test -- tests/xtrace.test.ts
```

Expected: FAIL — `Cannot find module '../src/memory/xtrace.js'`

- [ ] **Step 3: Create src/memory/xtrace.ts**

```typescript
import 'dotenv/config';

const BASE_URL = 'https://api.xtrace.ai';

function headers(): Record<string, string> {
  return {
    Authorization: `Bearer ${process.env.XTRACE_API_KEY!}`,
    'X-Org-Id': process.env.XTRACE_ORG_ID ?? '',
    'Content-Type': 'application/json',
  };
}

export interface Belief {
  id: string;
  type: string;
  content: string;
  agent_id: string;
  created_at: string;
}

export async function ingestBelief(
  channelId: string,
  topic: string,
  value: string
): Promise<void> {
  const res = await fetch(`${BASE_URL}/v1/memories`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      messages: [
        {
          role: 'system',
          content: `Project decision — Topic: ${topic}. Value: ${value}.`,
        },
      ],
      agent_id: channelId,
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`ingestBelief ${res.status}: ${body}`);
  }
}

export async function searchBeliefs(
  channelId: string,
  query: string
): Promise<Belief[]> {
  const res = await fetch(`${BASE_URL}/v1/memories/search`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ query, agent_id: channelId, limit: 10 }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`searchBeliefs ${res.status}: ${body}`);
  }
  const json = await res.json();
  return json.data ?? [];
}

export async function getAllBeliefs(channelId: string): Promise<Belief[]> {
  const res = await fetch(
    `${BASE_URL}/v1/memories?agent_id=${encodeURIComponent(channelId)}&limit=100`,
    { headers: headers() }
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`getAllBeliefs ${res.status}: ${body}`);
  }
  const json = await res.json();
  return json.data ?? [];
}

export async function findContradiction(
  channelId: string,
  topic: string,
  newValue: string
): Promise<Belief | null> {
  const results = await searchBeliefs(
    channelId,
    `What is the current ${topic}?`
  );
  for (const belief of results) {
    const content = belief.content.toLowerCase();
    if (
      content.includes(`topic: ${topic.toLowerCase()}`) &&
      !content.includes(`value: ${newValue.toLowerCase()}`)
    ) {
      return belief;
    }
  }
  return null;
}
```

- [ ] **Step 4: Run test — verify it passes**

```bash
npm test -- tests/xtrace.test.ts
```

Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add src/memory/xtrace.ts tests/xtrace.test.ts
git commit -m "feat: xtrace belief memory client"
```

---

## Task 4: Decision Extraction Pipeline

**Files:**
- Create: `pipelines/decision-extraction.pipe`
- Create: `src/pipelines/decision-extraction.ts`
- Create: `tests/decision-extraction.test.ts`

- [ ] **Step 1: Create the pipeline file**

Create `pipelines/decision-extraction.pipe`:

```json
{
  "components": [
    {
      "id": "webhook_1",
      "provider": "webhook",
      "config": { "hideForm": true, "mode": "Source", "parameters": {}, "type": "webhook" },
      "ui": { "position": { "x": 20, "y": 200 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "parse_1",
      "provider": "parse",
      "config": {},
      "input": [{ "lane": "tags", "from": "webhook_1" }],
      "ui": { "position": { "x": 240, "y": 200 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "question_1",
      "provider": "question",
      "config": {},
      "input": [{ "lane": "text", "from": "parse_1" }],
      "ui": { "position": { "x": 460, "y": 200 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "prompt_1",
      "provider": "prompt",
      "config": {
        "instructions": [
          "You are a project decision extractor. Given a Slack message, classify it and return ONLY valid JSON — no markdown fences, no explanation. Schema: {\"type\":\"decision\"|\"completion\"|\"none\",\"topic\":string|null,\"value\":string|null,\"confidence\":number}. A 'decision' is when someone commits to using a specific technology, framework, or approach (e.g. 'We are using Butterbase', 'Switching to Clerk for auth'). A 'completion' is when someone marks a task done (e.g. 'auth is done', 'shipped the API layer', 'merged the PR'). All other messages are 'none'. Confidence is 0.0–1.0. For 'none', set topic and value to null."
        ],
        "parameters": {}
      },
      "input": [{ "lane": "questions", "from": "question_1" }],
      "ui": { "position": { "x": 680, "y": 200 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "llm_openai_1",
      "provider": "llm_openai",
      "config": {
        "profile": "openai-4o",
        "openai-4o": { "apikey": "${ROCKETRIDE_OPENAI_KEY}" },
        "parameters": {}
      },
      "input": [{ "lane": "questions", "from": "prompt_1" }],
      "ui": { "position": { "x": 900, "y": 200 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "response_answers_1",
      "provider": "response_answers",
      "config": { "laneName": "answers" },
      "input": [{ "lane": "answers", "from": "llm_openai_1" }],
      "ui": { "position": { "x": 1120, "y": 200 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    }
  ],
  "project_id": "ffe6eb90-1760-4ea3-93bd-87b2540ec95b",
  "viewport": { "x": 0, "y": 0, "zoom": 1 },
  "version": 1
}
```

- [ ] **Step 2: Write failing test**

Create `tests/decision-extraction.test.ts`:

```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'dotenv/config';
import {
  initDecisionPipeline,
  extractDecision,
  shutdownDecisionPipeline,
} from '../src/pipelines/decision-extraction.js';

describe('decision-extraction pipeline', () => {
  beforeAll(async () => { await initDecisionPipeline(); }, 30000);
  afterAll(async () => { await shutdownDecisionPipeline(); });

  it('classifies a decision message', async () => {
    const result = await extractDecision("We're switching to Butterbase for our backend.");
    expect(result.type).toBe('decision');
    expect(result.topic?.toLowerCase()).toContain('backend');
    expect(result.value?.toLowerCase()).toContain('butterbase');
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
  }, 30000);

  it('classifies a completion signal', async () => {
    const result = await extractDecision('Auth integration is done and merged.');
    expect(result.type).toBe('completion');
    expect(result.topic?.toLowerCase()).toContain('auth');
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
  }, 30000);

  it('classifies noise as none', async () => {
    const result = await extractDecision('haha yeah good idea lets grab lunch');
    expect(result.type).toBe('none');
  }, 30000);
});
```

- [ ] **Step 3: Run test — verify it fails**

```bash
npm test -- tests/decision-extraction.test.ts
```

Expected: FAIL — `Cannot find module '../src/pipelines/decision-extraction.js'`

- [ ] **Step 4: Create src/pipelines/decision-extraction.ts**

```typescript
import 'dotenv/config';
import { RocketRideClient } from 'rocketride';
import { join } from 'path';

export interface ExtractionResult {
  type: 'decision' | 'completion' | 'none';
  topic: string | null;
  value: string | null;
  confidence: number;
}

let _client: RocketRideClient | null = null;
let _token: string | null = null;

export async function initDecisionPipeline(): Promise<void> {
  _client = new RocketRideClient();
  await _client.connect();
  const result = await _client.use({
    filepath: join(process.cwd(), 'pipelines', 'decision-extraction.pipe'),
    useExisting: true,
  });
  _token = result.token;
}

export async function extractDecision(message: string): Promise<ExtractionResult> {
  if (!_client || !_token) throw new Error('Decision pipeline not initialized — call initDecisionPipeline() first');
  const result = await _client.send(
    _token,
    message,
    { name: 'message.txt' },
    'text/plain'
  );
  const raw = result?.answers?.[0] ?? '{}';
  try {
    const parsed = JSON.parse(raw);
    return {
      type: ['decision', 'completion', 'none'].includes(parsed.type) ? parsed.type : 'none',
      topic: parsed.topic ?? null,
      value: parsed.value ?? null,
      confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0,
    };
  } catch {
    return { type: 'none', topic: null, value: null, confidence: 0 };
  }
}

export async function shutdownDecisionPipeline(): Promise<void> {
  if (_client && _token) {
    await _client.terminate(_token);
    await _client.disconnect();
    _token = null;
    _client = null;
  }
}
```

- [ ] **Step 5: Run test — verify it passes**

```bash
npm test -- tests/decision-extraction.test.ts
```

Expected: PASS (3 tests)

- [ ] **Step 6: Commit**

```bash
git add pipelines/decision-extraction.pipe src/pipelines/decision-extraction.ts tests/decision-extraction.test.ts
git commit -m "feat: decision extraction RocketRide pipeline"
```

---

## Task 5: Drift Detection Pipeline

**Files:**
- Create: `pipelines/drift-detection.pipe`
- Create: `src/pipelines/drift-detection.ts`
- Create: `tests/drift-detection.test.ts`

- [ ] **Step 1: Create the pipeline file**

Create `pipelines/drift-detection.pipe`:

```json
{
  "components": [
    {
      "id": "webhook_1",
      "provider": "webhook",
      "config": { "hideForm": true, "mode": "Source", "parameters": {}, "type": "webhook" },
      "ui": { "position": { "x": 20, "y": 360 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "parse_1",
      "provider": "parse",
      "config": {},
      "input": [{ "lane": "tags", "from": "webhook_1" }],
      "ui": { "position": { "x": 240, "y": 360 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "question_1",
      "provider": "question",
      "config": {},
      "input": [{ "lane": "text", "from": "parse_1" }],
      "ui": { "position": { "x": 460, "y": 360 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "prompt_repo_1",
      "provider": "prompt",
      "config": {
        "instructions": ["You are a code analyst. Given context containing GitHub repo data and team beliefs, identify what technologies the repository ACTUALLY uses based only on the code evidence (package.json, README, commit messages). Return ONLY valid JSON — no markdown fences. Schema: {\"tech_facts\": [{\"topic\": string, \"value\": string, \"evidence\": string}]}"],
        "parameters": {}
      },
      "input": [{ "lane": "questions", "from": "question_1" }],
      "ui": { "position": { "x": 680, "y": 100 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "llm_openai_repo_1",
      "provider": "llm_openai",
      "config": {
        "profile": "openai-4o",
        "openai-4o": { "apikey": "${ROCKETRIDE_OPENAI_KEY}" },
        "parameters": {}
      },
      "input": [{ "lane": "questions", "from": "prompt_repo_1" }],
      "ui": { "position": { "x": 900, "y": 100 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "response_repo_1",
      "provider": "response_answers",
      "config": { "laneName": "repo_analysis" },
      "input": [{ "lane": "answers", "from": "llm_openai_repo_1" }],
      "ui": { "position": { "x": 1120, "y": 100 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "prompt_beliefs_1",
      "provider": "prompt",
      "config": {
        "instructions": ["You are a team belief analyst. Given context containing team decisions and beliefs, summarise what the team currently believes about the project's tech stack. Return ONLY valid JSON — no markdown fences. Schema: {\"belief_facts\": [{\"topic\": string, \"value\": string, \"source\": string}]}"],
        "parameters": {}
      },
      "input": [{ "lane": "questions", "from": "question_1" }],
      "ui": { "position": { "x": 680, "y": 360 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "llm_openai_beliefs_1",
      "provider": "llm_openai",
      "config": {
        "profile": "openai-4o",
        "openai-4o": { "apikey": "${ROCKETRIDE_OPENAI_KEY}" },
        "parameters": {}
      },
      "input": [{ "lane": "questions", "from": "prompt_beliefs_1" }],
      "ui": { "position": { "x": 900, "y": 360 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "response_beliefs_1",
      "provider": "response_answers",
      "config": { "laneName": "belief_analysis" },
      "input": [{ "lane": "answers", "from": "llm_openai_beliefs_1" }],
      "ui": { "position": { "x": 1120, "y": 360 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "prompt_summary_1",
      "provider": "prompt",
      "config": {
        "instructions": ["You are a drift analyst. Given context about what a team believes vs what the code actually shows, identify conflicts and aligned areas. Return ONLY valid JSON — no markdown fences. Schema: {\"conflicts\": [{\"topic\": string, \"team_belief\": string, \"code_evidence\": string, \"confidence\": number}], \"aligned\": [{\"topic\": string, \"team_belief\": string, \"code_evidence\": string, \"confidence\": number}], \"summary\": string}"],
        "parameters": {}
      },
      "input": [{ "lane": "questions", "from": "question_1" }],
      "ui": { "position": { "x": 680, "y": 620 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "llm_openai_summary_1",
      "provider": "llm_openai",
      "config": {
        "profile": "openai-4o",
        "openai-4o": { "apikey": "${ROCKETRIDE_OPENAI_KEY}" },
        "parameters": {}
      },
      "input": [{ "lane": "questions", "from": "prompt_summary_1" }],
      "ui": { "position": { "x": 900, "y": 620 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    },
    {
      "id": "response_summary_1",
      "provider": "response_answers",
      "config": { "laneName": "drift_summary" },
      "input": [{ "lane": "answers", "from": "llm_openai_summary_1" }],
      "ui": { "position": { "x": 1120, "y": 620 }, "measured": { "width": 150, "height": 66 }, "nodeType": "default", "formDataValid": true }
    }
  ],
  "project_id": "fff36241-5a7a-4f50-a2dd-6aec355e4ce5",
  "viewport": { "x": 0, "y": 0, "zoom": 1 },
  "version": 1
}
```

- [ ] **Step 2: Write failing test**

Create `tests/drift-detection.test.ts`:

```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'dotenv/config';
import {
  initDriftPipeline,
  runDriftDetection,
  shutdownDriftPipeline,
  type DriftContext,
} from '../src/pipelines/drift-detection.js';

describe('drift-detection pipeline', () => {
  beforeAll(async () => { await initDriftPipeline(); }, 30000);
  afterAll(async () => { await shutdownDriftPipeline(); });

  it('returns structured drift report', async () => {
    const ctx: DriftContext = {
      github: {
        readme: 'This project uses Supabase for the backend and Firebase for auth.',
        packageJson: '{"dependencies":{"firebase":"^10.0.0","@supabase/supabase-js":"^2.0.0"}}',
        recentCommits: ['fix: update firebase config', 'feat: add supabase client'],
      },
      beliefs: [
        { topic: 'Backend', value: 'Butterbase' },
        { topic: 'Auth', value: 'Clerk' },
      ],
    };
    const report = await runDriftDetection(ctx);
    expect(report.conflicts.length).toBeGreaterThan(0);
    expect(report.summary).toBeTruthy();
  }, 60000);
});
```

- [ ] **Step 3: Run test — verify it fails**

```bash
npm test -- tests/drift-detection.test.ts
```

Expected: FAIL — `Cannot find module '../src/pipelines/drift-detection.js'`

- [ ] **Step 4: Create src/pipelines/drift-detection.ts**

```typescript
import 'dotenv/config';
import { RocketRideClient } from 'rocketride';
import { join } from 'path';
import type { DriftReportJson } from '../db/butterbase.js';

export interface DriftContext {
  github?: {
    readme: string;
    packageJson: string;
    recentCommits: string[];
  };
  beliefs: Array<{ topic: string; value: string }>;
}

let _client: RocketRideClient | null = null;
let _token: string | null = null;

export async function initDriftPipeline(): Promise<void> {
  _client = new RocketRideClient();
  await _client.connect();
  const result = await _client.use({
    filepath: join(process.cwd(), 'pipelines', 'drift-detection.pipe'),
    useExisting: true,
  });
  _token = result.token;
}

export async function runDriftDetection(ctx: DriftContext): Promise<DriftReportJson> {
  if (!_client || !_token) throw new Error('Drift pipeline not initialized — call initDriftPipeline() first');

  const payload = JSON.stringify({
    github: ctx.github ?? null,
    beliefs: ctx.beliefs,
  });

  const result = await _client.send(
    _token,
    payload,
    { name: 'context.json' },
    'application/json'
  );

  const repoRaw = result?.repo_analysis?.[0] ?? '{"tech_facts":[]}';
  const beliefsRaw = result?.belief_analysis?.[0] ?? '{"belief_facts":[]}';
  const summaryRaw = result?.drift_summary?.[0] ?? '{"conflicts":[],"aligned":[],"summary":"No drift detected."}';

  try {
    const summary = JSON.parse(summaryRaw);
    return {
      conflicts: summary.conflicts ?? [],
      aligned: summary.aligned ?? [],
      summary: summary.summary ?? 'Analysis complete.',
    };
  } catch {
    return { conflicts: [], aligned: [], summary: summaryRaw };
  }
}

export async function shutdownDriftPipeline(): Promise<void> {
  if (_client && _token) {
    await _client.terminate(_token);
    await _client.disconnect();
    _token = null;
    _client = null;
  }
}
```

- [ ] **Step 5: Run test — verify it passes**

```bash
npm test -- tests/drift-detection.test.ts
```

Expected: PASS (1 test)

- [ ] **Step 6: Commit**

```bash
git add pipelines/drift-detection.pipe src/pipelines/drift-detection.ts tests/drift-detection.test.ts
git commit -m "feat: drift detection RocketRide pipeline (3-agent fan-out)"
```

---

## Task 6: Custom Photon/Spectrum Slack Provider

**Files:**
- Create: `src/providers/slack.ts`
- Create: `tests/slack-provider.test.ts`

- [ ] **Step 1: Write failing test**

Create `tests/slack-provider.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { AsyncQueue } from '../src/providers/slack.js';

describe('AsyncQueue', () => {
  it('delivers items pushed before pop()', async () => {
    const q = new AsyncQueue<string>();
    q.push('hello');
    const item = await q.pop();
    expect(item).toBe('hello');
  });

  it('delivers items pushed after pop() is waiting', async () => {
    const q = new AsyncQueue<string>();
    const promise = q.pop();
    q.push('world');
    expect(await promise).toBe('world');
  });

  it('handles many items in order', async () => {
    const q = new AsyncQueue<number>();
    q.push(1);
    q.push(2);
    q.push(3);
    expect(await q.pop()).toBe(1);
    expect(await q.pop()).toBe(2);
    expect(await q.pop()).toBe(3);
  });
});
```

- [ ] **Step 2: Run test — verify it fails**

```bash
npm test -- tests/slack-provider.test.ts
```

Expected: FAIL — `Cannot find module '../src/providers/slack.js'`

- [ ] **Step 3: Create src/providers/slack.ts**

```typescript
import { App } from '@slack/bolt';
import { definePlatform } from 'spectrum-ts';
import z from 'zod';

export class AsyncQueue<T> {
  private items: T[] = [];
  private waiters: ((v: T) => void)[] = [];

  push(item: T): void {
    const waiter = this.waiters.shift();
    if (waiter) waiter(item);
    else this.items.push(item);
  }

  pop(): Promise<T> {
    return new Promise(resolve => {
      const item = this.items.shift();
      if (item !== undefined) resolve(item);
      else this.waiters.push(resolve);
    });
  }
}

interface IncomingMessage {
  id: string;
  content: { type: 'text'; text: string };
  sender: { id: string };
  space: { id: string };
  timestamp: Date;
}

export const slackProvider = definePlatform('slack', {
  config: z.object({
    botToken: z.string(),
    signingSecret: z.string(),
    appToken: z.string(),
  }),

  lifecycle: {
    createClient: async ({ config }) => {
      const app = new App({
        token: config.botToken,
        signingSecret: config.signingSecret,
        socketMode: true,
        appToken: config.appToken,
      });
      const queue = new AsyncQueue<IncomingMessage>();
      return { app, queue };
    },
    destroyClient: async ({ client }) => {
      await client.app.stop();
    },
  },

  user: {
    resolve: async ({ input, client }) => {
      return { id: input.userID as string };
    },
  },

  space: {
    resolve: async ({ input, client }) => {
      return { id: input.channelId as string };
    },
  },

  async *messages({ client, config }) {
    const { app, queue } = client;

    app.message(async ({ message, say }) => {
      const msg = message as any;
      if (msg.subtype) return;
      queue.push({
        id: msg.ts ?? String(Date.now()),
        content: { type: 'text', text: msg.text ?? '' },
        sender: { id: msg.user ?? 'unknown' },
        space: { id: msg.channel ?? '' },
        timestamp: new Date(Number(msg.ts ?? 0) * 1000),
      });
    });

    for (const cmd of ['/drift', '/connect-repo', '/seed-demo']) {
      app.command(cmd, async ({ command, ack }) => {
        await ack();
        queue.push({
          id: command.trigger_id,
          content: { type: 'text', text: `${command.command} ${command.text}`.trim() },
          sender: { id: command.user_id },
          space: { id: command.channel_id },
          timestamp: new Date(),
        });
      });
    }

    await app.start();

    while (true) {
      yield await queue.pop();
    }
  },

  send: async ({ space, content, client }) => {
    const { app } = client;
    if (content.type === 'text') {
      return await app.client.chat.postMessage({
        channel: space.id,
        text: content.text,
      });
    }
    if (content.type === 'reply') {
      const c = content as any;
      return await app.client.chat.postMessage({
        channel: space.id,
        thread_ts: c.target?.id,
        text: c.content?.text ?? '',
      });
    }
  },
});
```

- [ ] **Step 4: Run test — verify it passes**

```bash
npm test -- tests/slack-provider.test.ts
```

Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/providers/slack.ts tests/slack-provider.test.ts
git commit -m "feat: custom Photon/Spectrum Slack provider"
```

---

## Task 7: Message Handler

**Files:**
- Create: `src/handlers/message-handler.ts`
- Create: `tests/message-handler.test.ts`

- [ ] **Step 1: Write failing test**

Create `tests/message-handler.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/pipelines/decision-extraction.js', () => ({
  extractDecision: vi.fn(),
}));
vi.mock('../src/db/butterbase.js', () => ({
  insertDecision: vi.fn().mockResolvedValue({ id: 'uuid-1', topic: 'Backend', value: 'Butterbase', status: 'active', superseded_by: null, source_user: null, source_ts: null, confidence: 0.9, created_at: '' }),
  markDecisionSuperseded: vi.fn().mockResolvedValue(undefined),
  markDecisionDone: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../src/memory/xtrace.js', () => ({
  findContradiction: vi.fn().mockResolvedValue(null),
  ingestBelief: vi.fn().mockResolvedValue(undefined),
}));

import { extractDecision } from '../src/pipelines/decision-extraction.js';
import { handleMessage, type MessageContext } from '../src/handlers/message-handler.js';

describe('message-handler', () => {
  const replies: string[] = [];
  const ctx: MessageContext = {
    text: '',
    userId: 'U123',
    channelId: 'C456',
    ts: '1234567890.000100',
    reply: async (text: string) => { replies.push(text); },
    replyInThread: async (text: string) => { replies.push(text); },
  };

  beforeEach(() => { replies.length = 0; });

  it('logs a decision and replies with confirmation', async () => {
    vi.mocked(extractDecision).mockResolvedValue({
      type: 'decision', topic: 'Backend', value: 'Butterbase', confidence: 0.9,
    });
    await handleMessage({ ...ctx, text: "We're using Butterbase for the backend" });
    expect(replies[0]).toContain('Backend');
    expect(replies[0]).toContain('Butterbase');
  });

  it('does nothing for low-confidence or none classification', async () => {
    vi.mocked(extractDecision).mockResolvedValue({
      type: 'none', topic: null, value: null, confidence: 0.3,
    });
    await handleMessage({ ...ctx, text: 'lunch at 1pm?' });
    expect(replies.length).toBe(0);
  });
});
```

- [ ] **Step 2: Run test — verify it fails**

```bash
npm test -- tests/message-handler.test.ts
```

Expected: FAIL — `Cannot find module '../src/handlers/message-handler.js'`

- [ ] **Step 3: Create src/handlers/message-handler.ts**

```typescript
import { extractDecision } from '../pipelines/decision-extraction.js';
import { insertDecision, markDecisionSuperseded, getDecisions, markDecisionDone } from '../db/butterbase.js';
import { findContradiction, ingestBelief } from '../memory/xtrace.js';

export interface MessageContext {
  text: string;
  userId: string;
  channelId: string;
  ts: string;
  reply: (text: string) => Promise<void>;
  replyInThread: (text: string, threadTs?: string) => Promise<void>;
}

export async function handleMessage(ctx: MessageContext): Promise<void> {
  const result = await extractDecision(ctx.text);

  if (result.confidence < 0.7 || result.type === 'none') return;

  if (result.type === 'completion' && result.topic) {
    await markDecisionDone(ctx.channelId, result.topic);
    await ctx.reply(`✅ Marked *${result.topic}* as done.`);
    return;
  }

  if (result.type === 'decision' && result.topic && result.value) {
    const contradicting = await findContradiction(ctx.channelId, result.topic, result.value);

    const newDecision = await insertDecision({
      channel_id: ctx.channelId,
      topic: result.topic,
      value: result.value,
      status: 'active',
      confidence: result.confidence,
      source_user: ctx.userId,
      source_ts: ctx.ts,
    });

    await ingestBelief(ctx.channelId, result.topic, result.value);

    if (contradicting) {
      const existingDecisions = await getDecisions(ctx.channelId);
      const oldDecision = existingDecisions.find(
        d => d.topic === result.topic && d.status === 'superseded' && d.id !== newDecision.id
      );
      if (oldDecision) {
        await markDecisionSuperseded(oldDecision.id, newDecision.id);
      }
      await ctx.replyInThread(
        `⚠️ This contradicts an earlier decision — *${result.topic}* was previously set to *${extractBeliefValue(contradicting.content)}*. Updated.`,
        ctx.ts
      );
    } else {
      await ctx.reply(`Got it — logged: *${result.topic}* = ${result.value}`);
    }
  }
}

function extractBeliefValue(content: string): string {
  const match = content.match(/value:\s*([^.]+)/i);
  return match ? match[1].trim() : content;
}
```

- [ ] **Step 4: Run test — verify it passes**

```bash
npm test -- tests/message-handler.test.ts
```

Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add src/handlers/message-handler.ts tests/message-handler.test.ts
git commit -m "feat: message handler with contradiction detection"
```

---

## Task 8: Slash Command Handlers

**Files:**
- Create: `src/handlers/connect-repo-handler.ts`
- Create: `src/handlers/drift-handler.ts`
- Create: `src/handlers/seed-demo-handler.ts`

- [ ] **Step 1: Create src/handlers/connect-repo-handler.ts**

```typescript
import { upsertRepo } from '../db/butterbase.js';

export async function handleConnectRepo(
  channelId: string,
  repoUrl: string,
  reply: (text: string) => Promise<void>
): Promise<void> {
  if (!repoUrl.startsWith('https://github.com/')) {
    await reply('❌ Please provide a full GitHub URL, e.g. `https://github.com/org/repo`');
    return;
  }
  await upsertRepo(channelId, repoUrl);
  await reply(`✅ Connected: ${repoUrl}\nRun \`/drift\` to scan it.`);
}
```

- [ ] **Step 2: Create src/handlers/drift-handler.ts**

```typescript
import { Octokit } from '@octokit/rest';
import { getRepo, getDecisions, insertDriftReport, markDecisionConflict } from '../db/butterbase.js';
import { getAllBeliefs } from '../memory/xtrace.js';
import { runDriftDetection } from '../pipelines/drift-detection.js';
import type { DriftContext } from '../pipelines/drift-detection.js';

export async function handleDrift(
  channelId: string,
  reply: (text: string) => Promise<void>
): Promise<void> {
  await reply('🔍 Running drift detection...');

  const [repo, decisions, beliefs] = await Promise.all([
    getRepo(channelId),
    getDecisions(channelId),
    getAllBeliefs(channelId),
  ]);

  const activeDecisions = decisions
    .filter(d => d.status === 'active' || d.status === 'done')
    .map(d => ({ topic: d.topic, value: d.value }));

  const ctx: DriftContext = { beliefs: activeDecisions };

  if (repo) {
    try {
      const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });
      const [owner, repoName] = repo.repo_url.replace('https://github.com/', '').split('/');

      const [readmeRes, commitsRes] = await Promise.allSettled([
        octokit.repos.getReadme({ owner, repo: repoName }).then(r =>
          Buffer.from(r.data.content, 'base64').toString('utf-8').slice(0, 3000)
        ),
        octokit.repos.listCommits({ owner, repo: repoName, per_page: 10 }).then(r =>
          r.data.map(c => c.commit.message).join('\n')
        ),
      ]);

      let packageJsonContent = '';
      try {
        const pkgRes = await octokit.repos.getContent({ owner, repo: repoName, path: 'package.json' });
        packageJsonContent = Buffer.from((pkgRes.data as any).content, 'base64').toString('utf-8').slice(0, 2000);
      } catch {}

      ctx.github = {
        readme: readmeRes.status === 'fulfilled' ? readmeRes.value : '',
        packageJson: packageJsonContent,
        recentCommits: commitsRes.status === 'fulfilled' ? [commitsRes.value] : [],
      };
    } catch (e: any) {
      await reply(`⚠️ Could not fetch GitHub data: ${e.message}. Running memory-only drift check.`);
    }
  }

  const report = await runDriftDetection(ctx);
  await insertDriftReport(channelId, report);

  for (const conflict of report.conflicts) {
    const matching = decisions.find(
      d => d.topic === conflict.topic && d.status === 'active'
    );
    if (matching) await markDecisionConflict(matching.id);
  }

  const blocks = formatDriftReport(report, channelId);
  await reply(blocks);
}

function formatDriftReport(report: { conflicts: any[]; aligned: any[]; summary: string }, channelId: string): string {
  const lines: string[] = ['*🔍 Drift Report*\n'];

  for (const c of report.conflicts) {
    lines.push(`⚠️ *CONFLICT — ${c.topic}*`);
    lines.push(`  Team believes: *${c.team_belief}*`);
    lines.push(`  Code shows: *${c.code_evidence}*`);
    lines.push(`  Confidence: ${(c.confidence * 100).toFixed(0)}%\n`);
  }

  for (const a of report.aligned) {
    lines.push(`✅ *ALIGNED — ${a.topic}*`);
    lines.push(`  Team believes: ${a.team_belief}`);
    lines.push(`  Code confirms: ${a.code_evidence}\n`);
  }

  lines.push(`_${report.summary}_`);
  lines.push(`\n📊 Full decision tree → ${process.env.BUTTERBASE_API_URL?.replace('api.', '')}/app/${process.env.BUTTERBASE_APP_ID}/dashboard/${channelId}`);

  return lines.join('\n');
}
```

- [ ] **Step 3: Create src/handlers/seed-demo-handler.ts**

```typescript
import { insertDecision, markDecisionSuperseded } from '../db/butterbase.js';
import { ingestBelief } from '../memory/xtrace.js';

export async function handleSeedDemo(
  channelId: string,
  reply: (text: string) => Promise<void>
): Promise<void> {
  await reply('🌱 Seeding demo data...');

  const supabase = await insertDecision({
    channel_id: channelId, topic: 'Backend', value: 'Supabase',
    status: 'active', confidence: 0.88,
    source_user: 'demo-user', source_ts: String(Date.now() / 1000 - 86400),
  });
  await ingestBelief(channelId, 'Backend', 'Supabase');

  const butterbase = await insertDecision({
    channel_id: channelId, topic: 'Backend', value: 'Butterbase',
    status: 'active', confidence: 0.95,
    source_user: 'demo-user', source_ts: String(Date.now() / 1000 - 3600),
  });
  await markDecisionSuperseded(supabase.id, butterbase.id);
  await ingestBelief(channelId, 'Backend', 'Butterbase');

  const firebase = await insertDecision({
    channel_id: channelId, topic: 'Auth', value: 'Firebase',
    status: 'active', confidence: 0.9,
    source_user: 'demo-user', source_ts: String(Date.now() / 1000 - 86400),
  });
  await ingestBelief(channelId, 'Auth', 'Firebase');

  const clerk = await insertDecision({
    channel_id: channelId, topic: 'Auth', value: 'Clerk',
    status: 'conflict', confidence: 0.91,
    source_user: 'demo-user', source_ts: String(Date.now() / 1000 - 1800),
  });
  await markDecisionSuperseded(firebase.id, clerk.id);
  await ingestBelief(channelId, 'Auth', 'Clerk');

  await insertDecision({
    channel_id: channelId, topic: 'API Layer', value: 'REST',
    status: 'done', confidence: 0.97,
    source_user: 'demo-user', source_ts: String(Date.now() / 1000 - 7200),
  });
  await ingestBelief(channelId, 'API Layer', 'REST');

  await insertDecision({
    channel_id: channelId, topic: 'Deployment', value: 'Vercel',
    status: 'active', confidence: 0.85,
    source_user: 'demo-user', source_ts: String(Date.now() / 1000 - 900),
  });
  await ingestBelief(channelId, 'Deployment', 'Vercel');

  await reply(
    '✅ Demo data seeded:\n• Backend: Supabase → Butterbase _(revised)_\n• Auth: Firebase → Clerk _(conflict — code still shows Firebase)_\n• API Layer: REST _(done)_\n• Deployment: Vercel _(active)_\n\nTry `/drift` to see the report.'
  );
}
```

- [ ] **Step 4: Verify TypeScript compiles cleanly**

```bash
export PATH="$HOME/.nvm/versions/node/v22.17.0/bin:$PATH"
npx tsc --noEmit
```

Expected: no errors

- [ ] **Step 5: Commit**

```bash
git add src/handlers/
git commit -m "feat: slash command handlers (drift, connect-repo, seed-demo)"
```

---

## Task 9: Entry Point

**Files:**
- Create: `src/index.ts`

- [ ] **Step 1: Create src/index.ts**

```typescript
import 'dotenv/config';
import { Spectrum } from 'spectrum-ts';
import { slackProvider } from './providers/slack.js';
import { handleMessage } from './handlers/message-handler.js';
import { handleDrift } from './handlers/drift-handler.js';
import { handleConnectRepo } from './handlers/connect-repo-handler.js';
import { handleSeedDemo } from './handlers/seed-demo-handler.js';
import { initDecisionPipeline, shutdownDecisionPipeline } from './pipelines/decision-extraction.js';
import { initDriftPipeline, shutdownDriftPipeline } from './pipelines/drift-detection.js';

async function main() {
  console.log('Starting ShipCaptain...');

  await Promise.all([initDecisionPipeline(), initDriftPipeline()]);
  console.log('RocketRide pipelines ready');

  const app = await Spectrum({
    projectId: process.env.SPECTRUM_PROJECT_ID!,
    projectSecret: process.env.SPECTRUM_PROJECT_SECRET!,
    providers: [
      slackProvider.config({
        botToken: process.env.SLACK_BOT_TOKEN!,
        signingSecret: process.env.SLACK_SIGNING_SECRET!,
        appToken: process.env.SLACK_APP_TOKEN!,
      }),
    ],
  });

  console.log('ShipCaptain is live in Slack ⚓');

  for await (const [space, msg] of app.messages as any) {
    const text: string = (msg as any)?.content?.text ?? '';
    const channelId: string = (msg as any)?.space?.id ?? space.id;
    const userId: string = (msg as any)?.sender?.id ?? 'unknown';
    const ts: string = String(Date.now() / 1000);

    const reply = async (t: string) => { await space.send(t); };
    const replyInThread = async (t: string, threadTs?: string) => {
      await space.send(t);
    };

    if (text.startsWith('/drift')) {
      await handleDrift(channelId, reply);
    } else if (text.startsWith('/connect-repo')) {
      const url = text.replace('/connect-repo', '').trim();
      await handleConnectRepo(channelId, url, reply);
    } else if (text.startsWith('/seed-demo')) {
      await handleSeedDemo(channelId, reply);
    } else if (text.trim()) {
      await handleMessage({ text, userId, channelId, ts, reply, replyInThread });
    }
  }
}

process.on('SIGINT', async () => {
  await Promise.all([shutdownDecisionPipeline(), shutdownDriftPipeline()]);
  process.exit(0);
});

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
```

- [ ] **Step 2: Verify TypeScript compiles cleanly**

```bash
npx tsc --noEmit
```

Expected: no errors

- [ ] **Step 3: Run check.ts to verify all services connect**

```bash
npm run check
```

Expected output:
```
Checking Butterbase... Butterbase OK
Checking RocketRide... RocketRide OK
Checking XTrace... XTrace OK
```

- [ ] **Step 4: Start the bot and verify it connects to Slack**

```bash
npm run dev
```

Expected output:
```
Starting ShipCaptain...
RocketRide pipelines ready
ShipCaptain is live in Slack ⚓
```

- [ ] **Step 5: Send a test message in Slack**

In the Slack workspace, send: `We are using Butterbase for our backend`

Expected: Bot replies `Got it — logged: *Backend* = Butterbase`

- [ ] **Step 6: Commit**

```bash
git add src/index.ts
git commit -m "feat: entry point wiring all services together"
```

---

## Task 10: Web Dashboard

**Files:**
- Create: `frontend/index.html`
- Deploy to Butterbase frontend hosting

- [ ] **Step 1: Create frontend/index.html**

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ShipCaptain ⚓</title>
  <script src="https://d3js.org/d3.v7.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/@dagrejs/dagre@1.1.4/dist/dagre.min.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0d1117; color: #e0e0e0; font-family: -apple-system, monospace; padding: 24px; }
    header { display: flex; align-items: center; gap: 12px; margin-bottom: 24px; }
    header h1 { font-size: 20px; font-weight: 700; }
    .stats { display: flex; gap: 12px; margin-bottom: 24px; }
    .stat { flex: 1; background: #161b22; border: 1px solid #21262d; border-radius: 8px; padding: 14px 16px; }
    .stat-label { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: #6b7280; }
    .stat-value { font-size: 26px; font-weight: 700; margin-top: 4px; }
    .panels { display: flex; gap: 16px; }
    .panel { background: #161b22; border: 1px solid #21262d; border-radius: 8px; padding: 16px; flex: 1; }
    .panel h3 { font-size: 13px; font-weight: 600; margin-bottom: 12px; }
    #tree-svg { width: 100%; height: 400px; }
    .conflict-card { background: #1c0a12; border-left: 3px solid #f472b6; border-radius: 4px; padding: 10px 12px; margin-bottom: 8px; }
    .aligned-card { background: #0c1a10; border-left: 3px solid #34d399; border-radius: 4px; padding: 10px 12px; margin-bottom: 8px; }
    .card-title { font-size: 11px; font-weight: 600; margin-bottom: 4px; }
    .conflict-card .card-title { color: #f472b6; }
    .aligned-card .card-title { color: #34d399; }
    .card-body { font-size: 11px; color: #9ca3af; line-height: 1.5; }
    .summary { margin-top: 12px; font-size: 12px; color: #6b7280; font-style: italic; }
  </style>
</head>
<body>
  <header>
    <span style="font-size:24px">⚓</span>
    <h1>ShipCaptain</h1>
    <span id="channel-label" style="color:#6b7280;font-size:13px;"></span>
  </header>

  <div class="stats">
    <div class="stat"><div class="stat-label">Decisions</div><div class="stat-value" id="stat-decisions">—</div></div>
    <div class="stat"><div class="stat-label">Contradictions</div><div class="stat-value" id="stat-conflicts" style="color:#f472b6">—</div></div>
    <div class="stat"><div class="stat-label">Done</div><div class="stat-value" id="stat-done" style="color:#34d399">—</div></div>
    <div class="stat"><div class="stat-label">Drift Score</div><div class="stat-value" id="stat-drift" style="color:#f59e0b">—</div></div>
  </div>

  <div class="panels">
    <div class="panel" style="flex:1.4">
      <h3>📋 Decision Tree</h3>
      <svg id="tree-svg"></svg>
    </div>
    <div class="panel" style="flex:1">
      <h3>🔍 Latest Drift Report</h3>
      <div id="drift-report"></div>
    </div>
  </div>

  <script>
    const BUTTERBASE_API_URL = '__BUTTERBASE_API_URL__';
    const BUTTERBASE_APP_ID = '__BUTTERBASE_APP_ID__';
    const BUTTERBASE_ANON_KEY = '__BUTTERBASE_ANON_KEY__';

    const channelId = new URLSearchParams(location.search).get('channel') || location.pathname.split('/').pop() || '';
    document.getElementById('channel-label').textContent = channelId ? `/ ${channelId}` : '';

    const apiBase = `${BUTTERBASE_API_URL}/v1/apps/${BUTTERBASE_APP_ID}`;
    const authHeader = { Authorization: `Bearer ${BUTTERBASE_ANON_KEY}` };

    async function fetchJson(path, params = {}) {
      const q = new URLSearchParams(params).toString();
      const res = await fetch(`${apiBase}${path}${q ? '?' + q : ''}`, { headers: authHeader });
      return res.json();
    }

    async function load() {
      const [decisionsRes, driftRes] = await Promise.all([
        fetchJson('/data/decisions', { channel_id: channelId }),
        fetchJson('/data/drift_reports', { channel_id: channelId, order: 'created_at.desc', limit: 1 }),
      ]);

      const decisions = decisionsRes.data || [];
      const driftReport = driftRes.data?.[0]?.report_json;

      // Stats
      document.getElementById('stat-decisions').textContent = decisions.length;
      document.getElementById('stat-conflicts').textContent = decisions.filter(d => d.status === 'conflict').length;
      document.getElementById('stat-done').textContent = decisions.filter(d => d.status === 'done').length;
      const conflictCount = decisions.filter(d => d.status === 'conflict').length;
      document.getElementById('stat-drift').textContent = conflictCount === 0 ? 'Low' : conflictCount <= 2 ? 'Medium' : 'High';

      renderTree(decisions);
      renderDriftReport(driftReport);
    }

    function statusColor(status) {
      return { active: '#60a5fa', done: '#34d399', superseded: '#374151', conflict: '#f472b6' }[status] || '#60a5fa';
    }

    function renderTree(decisions) {
      const g = new dagre.graphlib.Graph();
      g.setGraph({ rankdir: 'LR', nodesep: 50, ranksep: 100 });
      g.setDefaultEdgeLabel(() => ({}));

      decisions.forEach(d => {
        g.setNode(d.id, { label: `${d.topic}\n${d.value}`, width: 110, height: 50 });
      });
      decisions.forEach(d => {
        if (d.superseded_by) g.setEdge(d.id, d.superseded_by);
      });

      dagre.layout(g);

      const svg = d3.select('#tree-svg');
      svg.selectAll('*').remove();
      const svgEl = document.getElementById('tree-svg');
      const W = svgEl.clientWidth, H = svgEl.clientHeight;
      const g2 = svg.append('g');

      svg.call(d3.zoom().on('zoom', e => g2.attr('transform', e.transform)));

      g.edges().forEach(e => {
        const edge = g.edge(e);
        g2.append('line')
          .attr('x1', g.node(e.v).x).attr('y1', g.node(e.v).y)
          .attr('x2', g.node(e.w).x).attr('y2', g.node(e.w).y)
          .attr('stroke', '#374151').attr('stroke-width', 1.5)
          .attr('stroke-dasharray', '4,3').attr('marker-end', 'url(#arrow)');
      });

      decisions.forEach(d => {
        const node = g.node(d.id);
        const color = statusColor(d.status);
        g2.append('circle')
          .attr('cx', node.x).attr('cy', node.y).attr('r', 36)
          .attr('fill', '#0d1117').attr('stroke', color).attr('stroke-width', d.status === 'active' ? 2 : 1.5);
        g2.append('text')
          .attr('x', node.x).attr('y', node.y - 7).attr('text-anchor', 'middle')
          .attr('fill', d.status === 'superseded' ? '#4b5563' : color)
          .attr('font-size', '10').attr('font-weight', '600')
          .text(d.topic);
        g2.append('text')
          .attr('x', node.x).attr('y', node.y + 8).attr('text-anchor', 'middle')
          .attr('fill', d.status === 'superseded' ? '#374151' : '#e0e0e0')
          .attr('font-size', '10')
          .text(d.value.length > 12 ? d.value.slice(0, 12) + '…' : d.value);
        if (d.status === 'done') {
          g2.append('text').attr('x', node.x + 28).attr('y', node.y - 22)
            .attr('fill', '#34d399').attr('font-size', '12').text('✓');
        }
        if (d.status === 'conflict') {
          g2.append('text').attr('x', node.x + 28).attr('y', node.y - 22)
            .attr('fill', '#f472b6').attr('font-size', '12').text('⚠');
        }
      });
    }

    function renderDriftReport(report) {
      const el = document.getElementById('drift-report');
      if (!report) { el.innerHTML = '<p style="color:#4b5563;font-size:12px">No drift report yet — run /drift in Slack.</p>'; return; }
      let html = '';
      (report.conflicts || []).forEach(c => {
        html += `<div class="conflict-card"><div class="card-title">CONFLICT — ${c.topic}</div><div class="card-body">Team: <strong style="color:#e0e0e0">${c.team_belief}</strong><br>Code: <strong style="color:#e0e0e0">${c.code_evidence}</strong></div></div>`;
      });
      (report.aligned || []).forEach(a => {
        html += `<div class="aligned-card"><div class="card-title">ALIGNED — ${a.topic}</div><div class="card-body">Team: ${a.team_belief}<br>Code: ${a.code_evidence}</div></div>`;
      });
      if (report.summary) html += `<div class="summary">${report.summary}</div>`;
      el.innerHTML = html;
    }

    load().catch(console.error);
  </script>
</body>
</html>
```

- [ ] **Step 2: Replace placeholder values in the HTML**

Replace `__BUTTERBASE_API_URL__`, `__BUTTERBASE_APP_ID__`, and `__BUTTERBASE_ANON_KEY__` with the actual values from `.env`:

```bash
sed -i '' \
  "s|__BUTTERBASE_API_URL__|${BUTTERBASE_API_URL}|g; \
   s|__BUTTERBASE_APP_ID__|${BUTTERBASE_APP_ID}|g; \
   s|__BUTTERBASE_ANON_KEY__|${BUTTERBASE_ANON_KEY}|g" \
  frontend/index.html
```

- [ ] **Step 3: Install archiver and create zip-dist.js**

```bash
npm install archiver --save-dev
```

Create `zip-dist.js`:

```javascript
const fs = require('fs');
const path = require('path');
const archiver = require('archiver');

const output = fs.createWriteStream(path.join(__dirname, 'frontend.zip'));
const archive = archiver('zip', { zlib: { level: 9 } });

output.on('close', () => console.log(`frontend.zip created (${archive.pointer()} bytes)`));
archive.on('error', err => { throw err; });
archive.pipe(output);
archive.directory('frontend/', false);
archive.finalize();
```

- [ ] **Step 4: Create the zip**

```bash
node zip-dist.js
```

Expected: `frontend.zip created`

- [ ] **Step 5: Deploy to Butterbase (via MCP)**

Ask Claude to:
1. Run `mcp__butterbase__create_frontend_deployment({ app_id: "...", framework: "static" })` → get `deployment_id` and `uploadUrl`
2. Upload frontend.zip: `curl -X PUT "{uploadUrl}" -H "Content-Type: application/zip" --data-binary @frontend.zip`
3. Run `mcp__butterbase__manage_frontend({ app_id: "...", action: "start_deployment", deployment_id: "..." })`
4. Get the live URL from the response

- [ ] **Step 6: Verify the dashboard loads**

Open the URL from step 5 + `?channel=YOUR_SLACK_CHANNEL_ID` in a browser.

Expected: Dashboard loads with decision tree (empty until `/seed-demo` has been run in Slack).

- [ ] **Step 7: Test full demo flow end to end**

1. In Slack: `/seed-demo` → bot replies with seeded data confirmation
2. In browser: refresh dashboard → tree shows 5 nodes (Supabase→Butterbase, Firebase→Clerk, REST done, Vercel active)
3. In Slack: `/drift` → bot posts conflict/aligned report + dashboard link
4. In browser: refresh → drift report panel populated

- [ ] **Step 8: Commit**

```bash
git add frontend/ zip-dist.js
git commit -m "feat: web dashboard deployed to Butterbase"
```

---

## Self-Review

### Spec coverage check

| Spec requirement | Task |
|---|---|
| Photon/Spectrum custom Slack provider | Task 6 |
| RocketRide decision-extraction.pipe | Task 4 |
| RocketRide drift-detection.pipe (3-agent fan-out) | Task 5 |
| Butterbase schema (decisions, github_repos, drift_reports) | Task 2 |
| XTrace ingest + contradiction detection | Task 3 |
| Passive decision extraction from messages | Task 7 |
| Proactive contradiction alert in-thread | Task 7 |
| `/drift` with GitHub scanning | Task 8 |
| `/connect-repo` | Task 8 |
| `/seed-demo` with sample data | Task 8 |
| Entry point wiring | Task 9 |
| Web dashboard with decision tree | Task 10 |
| Dashboard hosted on Butterbase | Task 10 |
| Confidence threshold (≥ 0.7) | Task 7 (message-handler.ts) |
| Completion signals → node turns green | Task 7 (markDecisionDone) |
| Drift marks nodes as conflict | Task 8 (drift-handler.ts) |

All spec requirements covered. ✓

### Placeholder scan

No TBDs or TODOs present. All code blocks are complete. ✓

### Type consistency check

- `ExtractionResult` defined in Task 4, used in Task 7 ✓
- `DriftContext` defined in Task 5, used in Task 8 ✓  
- `DriftReportJson` defined in Task 2 (`butterbase.ts`), used in Tasks 5, 8 ✓
- `Decision`, `GithubRepo`, `DriftReport` defined in Task 2, used in Tasks 7, 8 ✓
- `MessageContext` defined in Task 7, used in Task 9 ✓
- All handler function signatures consistent with Task 9 `index.ts` calls ✓
