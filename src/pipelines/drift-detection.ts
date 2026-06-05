import 'dotenv/config';
import { join } from 'path';
import { RocketRideClient } from 'rocketride';
import type { DriftReportJson } from '../db/butterbase.js';

/**
 * Input context for a drift-detection run.
 *
 * - `github`  — optional snapshot of the repository (README, package.json, recent commits).
 * - `beliefs` — what the team currently believes about the project's tech stack
 *               (extracted decisions, topic/value pairs).
 */
export interface DriftContext {
  github?: { readme: string; packageJson: string; recentCommits: string[] };
  beliefs: Array<{ topic: string; value: string }>;
}

/** Safe empty report returned when the LLM produces no parseable drift summary. */
const EMPTY_REPORT: DriftReportJson = { conflicts: [], aligned: [], summary: 'Analysis complete.' };

let _client: RocketRideClient | null = null;
let _token: string | null = null;

/**
 * Start the drift-detection pipeline once at application startup.
 * Constructs the client, connects, and launches the pipeline. Reuses an
 * already-running pipeline instance via `useExisting`.
 */
export async function initDriftPipeline(): Promise<void> {
  // Empty key → undefined so local-engine mode (no cloud API key) connects cleanly.
  _client = new RocketRideClient({
    auth: process.env.ROCKETRIDE_APIKEY || undefined,
    uri: process.env.ROCKETRIDE_URI,
  });

  await _client.connect(process.env.ROCKETRIDE_APIKEY || undefined);

  const result = await _client.use({
    filepath: join(process.cwd(), 'pipelines', 'drift-detection.pipe'),
    useExisting: true,
    env: {
      ROCKETRIDE_OPENAI_KEY: process.env.ROCKETRIDE_OPENAI_KEY ?? '',
      ROCKETRIDE_ANTHROPIC_KEY: process.env.ROCKETRIDE_ANTHROPIC_KEY ?? '',
    },
  });

  _token = result.token;
}

/**
 * Run a 3-agent drift analysis comparing team beliefs against the actual repo.
 * Must be called after {@link initDriftPipeline}.
 *
 * The fan-out emits three lanes (`repo_analysis`, `belief_analysis`,
 * `drift_summary`). All three are read so the fan-out is fully consumed, but the
 * returned report is parsed from `drift_summary`. On malformed/missing output,
 * returns a safe report rather than throwing.
 */
export async function runDriftDetection(ctx: DriftContext): Promise<DriftReportJson> {
  if (!_client || !_token) {
    throw new Error('Drift pipeline not initialized — call initDriftPipeline() first.');
  }

  const payload = JSON.stringify({ github: ctx.github ?? null, beliefs: ctx.beliefs });

  const result = await _client.send(_token, payload, { name: 'context.json' }, 'application/json');

  // Read all three lanes so the fan-out is fully consumed. The repo_analysis and
  // belief_analysis lanes are intermediate signals; only drift_summary is returned.
  const repoRaw = result?.repo_analysis?.[0] ?? '{}';
  const beliefRaw = result?.belief_analysis?.[0] ?? '{}';
  const summaryRaw = result?.drift_summary?.[0] ?? '{}';
  void repoRaw;
  void beliefRaw;

  let parsed: unknown;
  try {
    parsed = JSON.parse(summaryRaw);
  } catch {
    const summary = typeof summaryRaw === 'string' && summaryRaw.trim() ? summaryRaw : 'Analysis complete.';
    return { conflicts: [], aligned: [], summary };
  }

  return coerce(parsed);
}

/**
 * Tear down the pipeline and disconnect the client. Safe to call when never initialized.
 */
export async function shutdownDriftPipeline(): Promise<void> {
  if (_client && _token) {
    await _client.terminate(_token);
    await _client.disconnect();
  }
  _client = null;
  _token = null;
}

/** Defensively coerce arbitrary parsed JSON into a well-formed DriftReportJson. */
function coerce(parsed: unknown): DriftReportJson {
  if (typeof parsed !== 'object' || parsed === null) {
    return { ...EMPTY_REPORT };
  }

  const obj = parsed as Record<string, unknown>;

  const conflicts = coerceFindings(obj.conflicts);
  const aligned = coerceFindings(obj.aligned);
  const summary = typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary : 'Analysis complete.';

  return { conflicts, aligned, summary };
}

/** Coerce an unknown value into a well-formed array of drift findings. */
function coerceFindings(value: unknown): DriftReportJson['conflicts'] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item) => {
    if (typeof item !== 'object' || item === null) {
      return [];
    }
    const f = item as Record<string, unknown>;
    return [
      {
        topic: typeof f.topic === 'string' ? f.topic : '',
        team_belief: typeof f.team_belief === 'string' ? f.team_belief : '',
        code_evidence: typeof f.code_evidence === 'string' ? f.code_evidence : '',
        confidence:
          typeof f.confidence === 'number' && Number.isFinite(f.confidence) ? f.confidence : 0,
      },
    ];
  });
}
