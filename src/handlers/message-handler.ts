import { extractDecisions } from '../pipelines/decision-extraction.js';
import {
  insertDecision,
  getDecisions,
  markDecisionSuperseded,
  markDecisionDone,
} from '../db/butterbase.js';
import { ingestBelief } from '../memory/xtrace.js';

/**
 * Everything the message handler needs to react to a single Slack message:
 * the message itself plus the two reply primitives (channel and threaded).
 */
export interface MessageContext {
  text: string;
  userId: string;
  channelId: string;
  ts: string;
  reply: (text: string) => Promise<void>;
  replyInThread: (text: string, threadTs?: string) => Promise<void>;
}

/** Minimum classifier confidence below which a message is treated as noise. */
const CONFIDENCE_THRESHOLD = 0.7;

/**
 * Core orchestration run on every Slack message: classify it, persist any
 * decision/completion to Butterbase + XTrace, and surface a contradiction
 * alert when a new decision conflicts with a remembered belief.
 */
export async function handleMessage(ctx: MessageContext): Promise<void> {
  const results = await extractDecisions(ctx.text);
  console.log(
    `[msg] "${ctx.text}" → ${
      results.length
        ? results.map((r) => `${r.type} ${r.topic}=${r.value ?? '-'} (${r.confidence})`).join('; ')
        : 'none'
    }`,
  );

  // A single message can carry several decisions (e.g. one tool chosen as both
  // backend and database). Process each in turn.
  for (const result of results) {
    if (result.confidence < CONFIDENCE_THRESHOLD) continue;

    if (result.type === 'completion' && result.topic) {
      await markDecisionDone(ctx.channelId, result.topic);
      await ctx.reply(`✅ Marked *${result.topic}* as done.`);
      continue;
    }

    if (result.type === 'decision' && result.topic && result.value) {
      await applyDecision(ctx, result.topic, result.value, result.confidence);
    }
  }
}

/**
 * Record one decision: supersede any prior active decision on the same topic
 * (linking them in the tree), or acknowledge a restatement, or log a fresh one.
 */
async function applyDecision(
  ctx: MessageContext,
  topic: string,
  value: string,
  confidence: number,
): Promise<void> {
  // Prior *current* decisions on the SAME topic (case-insensitive): anything not
  // already superseded — i.e. active, conflict, or done. A conflict/done node is
  // still the current belief, so a new decision must supersede it (and link to it
  // in the tree), not spawn a disconnected node.
  const priorCurrent = (await getDecisions(ctx.channelId)).filter(
    (d) => sameTopic(d.topic, topic) && d.status !== 'superseded',
  );

  // Restatement of an already-current value → acknowledge, don't duplicate.
  if (priorCurrent.some((d) => sameValue(d.value, value))) {
    await ctx.reply(`✓ Already tracking *${topic}* = ${value} — no change.`);
    return;
  }

  const newDecision = await insertDecision({
    channel_id: ctx.channelId,
    topic,
    value,
    status: 'active',
    confidence,
    source_user: ctx.userId,
    source_ts: ctx.ts,
  });

  await ingestBelief(ctx.channelId, topic, value);

  // Any prior current decision on this topic is superseded by the new one,
  // which links the old node to the new in the decision tree.
  if (priorCurrent.length > 0) {
    for (const prior of priorCurrent) {
      await markDecisionSuperseded(prior.id, newDecision.id);
    }
    const previous = priorCurrent.map((d) => d.value).join(', ');
    await ctx.replyInThread(
      `⚠️ This contradicts an earlier decision — *${topic}* was previously *${previous}*. Updated to *${value}*.`,
      ctx.ts,
    );
  } else {
    await ctx.reply(`Got it — logged: *${topic}* = ${value}`);
  }
}

/** Compare two topics for equivalence (trimmed, case-insensitive). */
function sameTopic(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Compare two decision values, ignoring case and leading filler words. */
function sameValue(a: string, b: string): boolean {
  return normalizeValue(a) === normalizeValue(b);
}

/** Normalize a value for comparison: lowercase, trimmed, common verbs stripped. */
function normalizeValue(v: string): string {
  if (typeof v !== 'string') return '';
  return v.trim().toLowerCase().replace(/^(use|using|the)\s+/g, '');
}
