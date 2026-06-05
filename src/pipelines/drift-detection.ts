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

/**
 * System instructions carried in the message payload.
 *
 * The engine's `prompt` node does not reliably apply system instructions in this
 * build, so we prepend them to the payload itself (verified reliable against the
 * live local engine). The pipeline still fans out to three parallel LLM agents;
 * we consume the `drift_summary` lane.
 */
const DRIFT_SYSTEM_PROMPT =
  'You are a drift analyst. You are given JSON containing the team\'s current beliefs about the tech stack and, optionally, a snapshot of the actual GitHub repository (README, package.json, recent commits). ' +
  'Compare what the team believes against what the code actually shows. Identify conflicts (a belief that contradicts the code) and aligned areas (a belief the code confirms). ' +
  'If no repository snapshot is provided, look for internal contradictions among the beliefs themselves. ' +
  'Respond with ONLY a single minified JSON object — no markdown, no code fences, no commentary. ' +
  'Schema: {"conflicts":[{"topic":string,"team_belief":string,"code_evidence":string,"confidence":number}],"aligned":[{"topic":string,"team_belief":string,"code_evidence":string,"confidence":number}],"summary":string}. ' +
  'confidence is 0.0-1.0.';

let _client: RocketRideClient | null = null;
let _token: string | null = null;

/**
 * Start the drift-detection pipeline once at application startup.
 * Constructs the client, connects, and launches the pipeline. Reuses an
 * already-running pipeline instance via `useExisting`.
 */
export async function initDriftPipeline(): Promise<void> {
  // Drop any existing (possibly stale) client before reconnecting.
  if (_client) {
    try {
      await _client.disconnect();
    } catch {
      /* ignore — we're replacing it anyway */
    }
  }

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

  const context = JSON.stringify({ github: ctx.github ?? null, beliefs: ctx.beliefs });
  const payload = `${DRIFT_SYSTEM_PROMPT}\n\nContext:\n${context}`;

  const result = await sendWithRetry(payload);

  // The pipeline fans out to three parallel LLM agents; we consume the drift_summary lane.
  const summaryRaw = extractJsonObject(result?.drift_summary?.[0] ?? '');
  if (!summaryRaw) {
    return { ...EMPTY_REPORT };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(summaryRaw);
  } catch {
    return { ...EMPTY_REPORT };
  }

  return coerce(parsed);
}

/**
 * Send to the engine, re-establishing the connection + pipeline once if the
 * long-lived socket or pipeline task has dropped (e.g. "Server is not connected"
 * or "Failed to open a data pipe" after an idle period).
 */
async function sendWithRetry(payload: string): Promise<Awaited<ReturnType<RocketRideClient['send']>>> {
  if (!_client || !_token) await initDriftPipeline();
  try {
    return await _client!.send(_token!, payload, { name: 'context.txt' }, 'text/plain');
  } catch {
    await initDriftPipeline();
    return await _client!.send(_token!, payload, { name: 'context.txt' }, 'text/plain');
  }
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

/**
 * Extract a JSON object from an LLM answer that may be wrapped in markdown code
 * fences or surrounded by prose. Returns the substring from the first `{` to the
 * last `}`, or '' when none is found.
 */
function extractJsonObject(answer: string): string {
  if (typeof answer !== 'string') return '';
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return '';
  return answer.slice(start, end + 1);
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
