import 'dotenv/config';
import {
  MemoryClient,
  type Memory,
  type IngestJob,
} from '@xtraceai/memory';

/**
 * A team belief stored in XTrace. The `content` is a human-readable statement
 * containing the decision topic and value, e.g.
 *   "Project decision — Topic: Backend. Value: Butterbase."
 */
export interface Belief {
  id: string;
  content: string;
  /** Memory type from the SDK ("fact" | "artifact" | "episode"). */
  type: Memory['type'];
  /** The channel this belief is scoped to (the XTrace `user_id`/`conv_id` axis). */
  scope: string;
  created_at: string;
}

/**
 * Per-channel scoping.
 *
 * XTrace's search AND-narrows on the `user_id` axis ("scope by what you pass"),
 * and `user_id` is documented as the indexed per-session namespace. We map a
 * Slack channel id onto that axis so memories for channel A can never surface in
 * channel B's searches. `conv_id` (required by ingest) is anchored to the same
 * channel id, and `app_id` is a constant product tag so we never collide with
 * other apps sharing the org.
 */
const APP_ID = 'shipcaptain';

let _client: MemoryClient | null = null;

function client(): MemoryClient {
  if (_client) return _client;

  const apiKey = process.env.XTRACE_API_KEY;
  const orgId = process.env.XTRACE_ORG_ID;
  if (!apiKey) throw new Error('XTRACE_API_KEY is not set');
  if (!orgId) throw new Error('XTRACE_ORG_ID is not set');

  _client = new MemoryClient({ apiKey, orgId });
  return _client;
}

/** Sentinel prefix so we can reliably parse topic/value back out of a belief. */
const BELIEF_PREFIX = 'Project decision —';

function beliefStatement(topic: string, value: string): string {
  return `${BELIEF_PREFIX} Topic: ${topic}. Value: ${value}.`;
}

function toBelief(memory: Memory, scope: string): Belief {
  return {
    id: memory.id,
    content: memory.text,
    type: memory.type,
    scope,
    created_at: memory.created_at,
  };
}

/**
 * Store a decision as a belief, scoped to the channel. Resolves only once the
 * memory has actually been extracted and is queryable — ingest is asynchronous,
 * so we hold the connection inline (`wait: true`) and, if the server falls back
 * to async, poll the job to completion via the SDK.
 */
export async function ingestBelief(
  channelId: string,
  topic: string,
  value: string,
): Promise<void> {
  const c = client();
  let job: IngestJob;
  try {
    job = await c.memories.ingest(
      {
        messages: [{ role: 'user', content: beliefStatement(topic, value) }],
        user_id: channelId,
        conv_id: channelId,
        app_id: APP_ID,
      },
      { wait: true },
    );
  } catch (err) {
    throw new Error(
      `XTrace ingest failed for channel "${channelId}" (topic "${topic}"): ${
        (err as Error).message
      }`,
      { cause: err },
    );
  }

  // With { wait: true } the job may already be terminal. If not, poll it.
  if (job.status !== 'succeeded' && job.status !== 'failed') {
    try {
      job = await c.memories.jobs.pollUntilDone(job.id);
    } catch (err) {
      throw new Error(
        `XTrace ingest polling failed for channel "${channelId}" (topic "${topic}"): ${
          (err as Error).message
        }`,
        { cause: err },
      );
    }
  }

  if (job.status === 'failed') {
    throw new Error(
      `XTrace ingest job failed for channel "${channelId}" (topic "${topic}"): ${
        job.error?.message ?? 'unknown error'
      }`,
    );
  }
}

/** Natural-language search of beliefs within a channel's scope. */
export async function searchBeliefs(
  channelId: string,
  query: string,
): Promise<Belief[]> {
  const c = client();
  try {
    const res = await c.memories.search({
      query,
      user_id: channelId,
      app_id: APP_ID,
      mode: 'retrieve',
      limit: 25,
    });
    return res.data.map((m) => toBelief(m, channelId));
  } catch (err) {
    throw new Error(
      `XTrace search failed for channel "${channelId}": ${(err as Error).message}`,
      { cause: err },
    );
  }
}

/** Return all beliefs for a channel (used by /drift to gather team beliefs). */
export async function getAllBeliefs(channelId: string): Promise<Belief[]> {
  const c = client();
  const beliefs: Belief[] = [];
  try {
    for await (const memory of c.memories.list({
      user_id: channelId,
      conv_id: channelId,
      app_id: APP_ID,
    })) {
      beliefs.push(toBelief(memory, channelId));
    }
  } catch (err) {
    throw new Error(
      `XTrace list failed for channel "${channelId}": ${(err as Error).message}`,
      { cause: err },
    );
  }
  return beliefs;
}

/**
 * Extract the recorded value from a belief statement of the form
 * "... Topic: <topic>. Value: <value>." Returns null if the statement doesn't
 * match the expected shape.
 */
function parseBelief(content: string): { topic: string; value: string } | null {
  const match = content.match(/Topic:\s*(.+?)\.\s*Value:\s*(.+?)\.?\s*$/i);
  if (!match) return null;
  return { topic: match[1].trim(), value: match[2].trim() };
}

function normalize(s: string): string {
  return s.trim().toLowerCase();
}

/**
 * Search the channel scope for the given topic and return the first belief that
 * is about the same topic but records a DIFFERENT value than `newValue` — i.e. a
 * contradiction. Returns null when no conflicting belief exists.
 *
 * Matching is tolerant of case. We prefer parsing the structured
 * "Topic:/Value:" statement; when a returned belief doesn't parse (e.g. a
 * differently-worded memory), we fall back to substring checks against the
 * topic and value.
 */
export async function findContradiction(
  channelId: string,
  topic: string,
  newValue: string,
): Promise<Belief | null> {
  const candidates = await searchBeliefs(channelId, topic);
  const wantTopic = normalize(topic);
  const wantValue = normalize(newValue);

  for (const belief of candidates) {
    const content = normalize(belief.content);
    const parsed = parseBelief(belief.content);

    const sameTopic = parsed
      ? normalize(parsed.topic) === wantTopic
      : content.includes(wantTopic);
    if (!sameTopic) continue;

    if (parsed) {
      if (normalize(parsed.value) !== wantValue) return belief;
    } else {
      // Unstructured belief mentioning the topic but not the new value.
      if (!content.includes(wantValue)) return belief;
    }
  }

  return null;
}
