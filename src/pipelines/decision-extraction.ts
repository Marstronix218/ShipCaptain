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

let _client: RocketRideClient | null = null;
let _token: string | null = null;

/**
 * Start the decision-extraction pipeline once at application startup.
 * Constructs the client, connects, and launches the pipeline. Reuses an
 * already-running pipeline instance via `useExisting`.
 */
export async function initDecisionPipeline(): Promise<void> {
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
 * Classify a single Slack message into a structured ExtractionResult.
 * Must be called after {@link initDecisionPipeline}.
 *
 * On malformed/missing LLM output, returns a safe `none` result rather than throwing.
 */
export async function extractDecision(message: string): Promise<ExtractionResult> {
  if (!_client || !_token) {
    throw new Error('Decision pipeline not initialized — call initDecisionPipeline() first.');
  }

  const result = await _client.send(_token, message, { name: 'message.txt' }, 'text/plain');
  const raw = result?.answers?.[0] ?? '{}';

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...NONE_RESULT };
  }

  return coerce(parsed);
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

/** Defensively coerce arbitrary parsed JSON into a well-formed ExtractionResult. */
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
