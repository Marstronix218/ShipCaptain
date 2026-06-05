import { extractDecision } from '../pipelines/decision-extraction.js';
import {
  insertDecision,
  getDecisions,
  markDecisionSuperseded,
  markDecisionDone,
} from '../db/butterbase.js';
import { ingestBelief, findContradiction } from '../memory/xtrace.js';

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
  const result = await extractDecision(ctx.text);

  // Noise filter: ignore low-confidence classifications and non-events.
  if (result.confidence < CONFIDENCE_THRESHOLD || result.type === 'none') {
    return;
  }

  if (result.type === 'completion' && result.topic) {
    await markDecisionDone(ctx.channelId, result.topic);
    await ctx.reply(`✅ Marked *${result.topic}* as done.`);
    return;
  }

  if (result.type === 'decision' && result.topic && result.value) {
    // Check for a contradicting belief BEFORE inserting the new decision.
    const contradicting = await findContradiction(
      ctx.channelId,
      result.topic,
      result.value,
    );

    // Capture the prior active decision(s) on this topic before inserting.
    const priorActive = (await getDecisions(ctx.channelId)).filter(
      (d) => d.topic === result.topic && d.status === 'active',
    );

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
      for (const prior of priorActive) {
        await markDecisionSuperseded(prior.id, newDecision.id);
      }
      await ctx.replyInThread(
        `⚠️ This contradicts an earlier decision — *${result.topic}* was previously set to *${extractBeliefValue(
          contradicting.content,
        )}*. Updated.`,
        ctx.ts,
      );
    } else {
      await ctx.reply(`Got it — logged: *${result.topic}* = ${result.value}`);
    }
  }
}

/**
 * Pull the recorded value out of a belief content string such as
 * "Project decision — Topic: Backend. Value: Butterbase." Falls back to the
 * whole content when the expected shape isn't present.
 */
function extractBeliefValue(content: string): string {
  const match = content.match(/value:\s*([^.]+)/i);
  return match ? match[1].trim() : content;
}
