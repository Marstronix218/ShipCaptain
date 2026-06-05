import 'dotenv/config';
import { join } from 'path';
import { RocketRideClient } from 'rocketride';

/**
 * Structured result of classifying a single Slack message.
 *
 * - `decision`   — someone committed to a technology, framework, or approach.
 * - `completion` — someone marked a task done / shipped / merged.
 * - `none`       — noise; not a decision or completion.
 */
export interface ExtractionResult {
  type: 'decision' | 'completion' | 'none';
  topic: string | null;
  value: string | null;
  confidence: number;
}

const ALLOWED_TYPES = ['decision', 'completion', 'none'] as const;
const NONE_RESULT: ExtractionResult = { type: 'none', topic: null, value: null, confidence: 0 };

/**
 * System instructions carried in the message payload.
 *
 * The engine's `prompt` node does not reliably apply system instructions in this
 * build, so we prepend them to the message text itself (verified reliable against
 * the live local engine).
 */
const SYSTEM_PROMPT =
  'You are a project decision extractor. Read the Slack message below and respond with ONLY a single minified JSON object — no markdown, no code fences, no commentary. ' +
  'Schema: {"items":[{"type":"decision"|"completion","topic":string,"value":string|null,"confidence":number}]}. ' +
  'A "decision" is a commitment to a specific technology, framework, service, or approach (e.g. "We are using Butterbase", "Switching to Clerk for auth"). ' +
  'A "completion" marks a task done (e.g. "auth is done", "shipped the API layer", "merged the PR") — set value to null. ' +
  'If the message is neither (chatter, questions, jokes), return {"items":[]}. ' +
  'MULTIPLE ITEMS: emit ONE item per (topic, value) pair. If one tool covers several categories, emit a SEPARATE item for each — e.g. "Butterbase as the backend and database" → two items: {Backend, Butterbase} and {Database, Butterbase}. ' +
  'TOPIC RULES: each topic is one short canonical category in Title Case — strongly prefer one of: Backend, Database, Frontend, Auth, API, Hosting, Deployment, Styling, Testing, CI/CD, Language, Framework, ORM, Messaging, Payments, Analytics, Caching, Search. Never combine categories with "and"; never put the value inside the topic. ' +
  'VALUE RULES: the product/technology name ONLY, in its canonical form (e.g. "Supabase", "GraphQL", "Clerk") — no verbs, articles, or extra words ("use", "the", "for our backend"). ' +
  'confidence is 0.0-1.0.';

let _client: RocketRideClient | null = null;
let _token: string | null = null;

/**
 * Start the decision-extraction pipeline once at application startup.
 * Constructs the client, connects, and launches the pipeline. Reuses an
 * already-running pipeline instance via `useExisting`.
 */
export async function initDecisionPipeline(): Promise<void> {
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
    filepath: join(process.cwd(), 'pipelines', 'decision-extraction.pipe'),
    useExisting: true,
    env: {
      ROCKETRIDE_OPENAI_KEY: process.env.ROCKETRIDE_OPENAI_KEY ?? '',
      ROCKETRIDE_ANTHROPIC_KEY: process.env.ROCKETRIDE_ANTHROPIC_KEY ?? '',
    },
  });

  _token = result.token;
}

/**
 * Classify a single Slack message into zero or more structured decisions/completions.
 * Must be called after {@link initDecisionPipeline}.
 *
 * A single message can yield multiple results (e.g. one tool chosen as both the
 * backend and the database produces two items). On malformed/missing LLM output,
 * returns an empty array rather than throwing.
 */
export async function extractDecisions(message: string): Promise<ExtractionResult[]> {
  if (!_client || !_token) {
    throw new Error('Decision pipeline not initialized — call initDecisionPipeline() first.');
  }

  const payload = `${SYSTEM_PROMPT}\n\nMessage: ${message}`;
  const result = await sendWithRetry(payload);
  const raw = extractJsonObject(result?.answers?.[0] ?? '');
  if (!raw) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  return coerceMany(parsed);
}

/**
 * Send to the engine, re-establishing the connection + pipeline once if the
 * long-lived socket or pipeline task has dropped (e.g. "Server is not connected"
 * or "Failed to open a data pipe" after an idle period).
 */
async function sendWithRetry(payload: string): Promise<Awaited<ReturnType<RocketRideClient['send']>>> {
  if (!_client || !_token) await initDecisionPipeline();
  try {
    return await _client!.send(_token!, payload, { name: 'message.txt' }, 'text/plain');
  } catch {
    await initDecisionPipeline();
    return await _client!.send(_token!, payload, { name: 'message.txt' }, 'text/plain');
  }
}

/**
 * Tear down the pipeline and disconnect the client. Safe to call when never initialized.
 */
export async function shutdownDecisionPipeline(): Promise<void> {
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

/**
 * Coerce parsed JSON of shape `{ items: [...] }` into well-formed results,
 * dropping any item that isn't a usable decision/completion.
 */
function coerceMany(parsed: unknown): ExtractionResult[] {
  if (typeof parsed !== 'object' || parsed === null) return [];
  const items = (parsed as Record<string, unknown>).items;
  if (!Array.isArray(items)) return [];
  return items
    .map(coerce)
    .filter((r) => r.type !== 'none' && r.topic !== null);
}

/** Defensively coerce a single parsed item into a well-formed ExtractionResult. */
function coerce(parsed: unknown): ExtractionResult {
  if (typeof parsed !== 'object' || parsed === null) {
    return { ...NONE_RESULT };
  }

  const obj = parsed as Record<string, unknown>;

  const type = ALLOWED_TYPES.includes(obj.type as ExtractionResult['type'])
    ? (obj.type as ExtractionResult['type'])
    : 'none';

  const topic = typeof obj.topic === 'string' ? obj.topic : null;
  const value = typeof obj.value === 'string' ? obj.value : null;
  const confidence = typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
    ? obj.confidence
    : 0;

  return { type, topic, value, confidence };
}
