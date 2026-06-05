import {
  insertDecision,
  markDecisionSuperseded,
} from '../db/butterbase.js';
import { ingestBelief } from '../memory/xtrace.js';

/**
 * Handle the `/seed-demo` slash command: populate Butterbase + XTrace with a
 * realistic sample decision history (including revisions and a conflict) so the
 * `/drift` report has something to chew on. ADDITIVE — never wipes existing data.
 */
export async function handleSeedDemo(
  channelId: string,
  reply: (text: string) => Promise<void>,
): Promise<void> {
  await reply('🌱 Seeding demo data...');

  // Earlier decisions get older timestamps (smaller unix epoch seconds).
  const now = Math.floor(Date.now() / 1000);
  const ts = (secsAgo: number): string => String(now - secsAgo);

  // --- Backend: Supabase (active) → Butterbase (active), supersede ----------
  const backendSupabase = await insertDecision({
    channel_id: channelId,
    topic: 'Backend',
    value: 'Supabase',
    status: 'active',
    confidence: 0.9,
    source_user: 'demo-user',
    source_ts: ts(6000),
  });
  await ingestBelief(channelId, 'Backend', 'Supabase');

  const backendButterbase = await insertDecision({
    channel_id: channelId,
    topic: 'Backend',
    value: 'Butterbase',
    status: 'active',
    confidence: 0.95,
    source_user: 'demo-user',
    source_ts: ts(2000),
  });
  await ingestBelief(channelId, 'Backend', 'Butterbase');
  await markDecisionSuperseded(backendSupabase.id, backendButterbase.id);

  // --- Auth: Firebase (active) → Clerk (conflict), supersede ----------------
  const authFirebase = await insertDecision({
    channel_id: channelId,
    topic: 'Auth',
    value: 'Firebase',
    status: 'active',
    confidence: 0.88,
    source_user: 'demo-user',
    source_ts: ts(5000),
  });
  await ingestBelief(channelId, 'Auth', 'Firebase');

  const authClerk = await insertDecision({
    channel_id: channelId,
    topic: 'Auth',
    value: 'Clerk',
    status: 'conflict',
    confidence: 0.92,
    source_user: 'demo-user',
    source_ts: ts(1500),
  });
  await ingestBelief(channelId, 'Auth', 'Clerk');
  await markDecisionSuperseded(authFirebase.id, authClerk.id);

  // --- API Layer: REST (done) -----------------------------------------------
  await insertDecision({
    channel_id: channelId,
    topic: 'API Layer',
    value: 'REST',
    status: 'done',
    confidence: 0.85,
    source_user: 'demo-user',
    source_ts: ts(4000),
  });
  await ingestBelief(channelId, 'API Layer', 'REST');

  // --- Deployment: Vercel (active) ------------------------------------------
  await insertDecision({
    channel_id: channelId,
    topic: 'Deployment',
    value: 'Vercel',
    status: 'active',
    confidence: 0.97,
    source_user: 'demo-user',
    source_ts: ts(1000),
  });
  await ingestBelief(channelId, 'Deployment', 'Vercel');

  await reply(
    [
      '✅ Demo data seeded:',
      '• Backend: Supabase → Butterbase _(revised)_',
      '• Auth: Firebase → Clerk _(conflict — code still shows Firebase)_',
      '• API Layer: REST _(done)_',
      '• Deployment: Vercel _(active)_',
      '',
      'Try `/drift` to see the report.',
    ].join('\n'),
  );
}
