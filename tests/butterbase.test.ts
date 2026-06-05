import 'dotenv/config';
import { describe, it, expect } from 'vitest';
import {
  insertDecision,
  getDecisions,
  markDecisionSuperseded,
  markDecisionDone,
  markDecisionConflict,
  upsertRepo,
  getRepo,
  insertDriftReport,
  getLatestDriftReport,
  type DriftReportJson,
} from '../src/db/butterbase.js';

describe('butterbase client (live integration)', () => {
  it('inserts a decision and retrieves it via getDecisions', async () => {
    const channelId = `test-${Date.now()}-insert`;
    const inserted = await insertDecision({
      channel_id: channelId,
      topic: 'database',
      value: 'use postgres',
      status: 'active',
      confidence: 0.9,
      source_user: 'U123',
      source_ts: '1700000000.000100',
    });

    expect(inserted.id).toBeTruthy();
    expect(inserted.channel_id).toBe(channelId);
    expect(inserted.topic).toBe('database');
    expect(inserted.value).toBe('use postgres');
    expect(inserted.status).toBe('active');
    expect(inserted.confidence).toBe(0.9);

    const decisions = await getDecisions(channelId);
    expect(decisions.length).toBe(1);
    expect(decisions[0].id).toBe(inserted.id);
    expect(decisions[0].value).toBe('use postgres');
  });

  it('returns decisions ordered by created_at ascending', async () => {
    const channelId = `test-${Date.now()}-order`;
    const first = await insertDecision({
      channel_id: channelId,
      topic: 'a',
      value: 'first',
      status: 'active',
      confidence: null,
    });
    const second = await insertDecision({
      channel_id: channelId,
      topic: 'b',
      value: 'second',
      status: 'active',
      confidence: null,
    });

    const decisions = await getDecisions(channelId);
    expect(decisions.map((d) => d.id)).toEqual([first.id, second.id]);
  });

  it('marks a decision superseded by another', async () => {
    const channelId = `test-${Date.now()}-supersede`;
    const oldDecision = await insertDecision({
      channel_id: channelId,
      topic: 'framework',
      value: 'use express',
      status: 'active',
      confidence: 0.8,
    });
    const newDecision = await insertDecision({
      channel_id: channelId,
      topic: 'framework',
      value: 'use fastify',
      status: 'active',
      confidence: 0.95,
    });

    await markDecisionSuperseded(oldDecision.id, newDecision.id);

    const decisions = await getDecisions(channelId);
    const updated = decisions.find((d) => d.id === oldDecision.id)!;
    expect(updated.status).toBe('superseded');
    expect(updated.superseded_by).toBe(newDecision.id);
  });

  it('marks active decisions for a topic as done', async () => {
    const channelId = `test-${Date.now()}-done`;
    const decision = await insertDecision({
      channel_id: channelId,
      topic: 'deploy',
      value: 'ship it',
      status: 'active',
      confidence: null,
    });

    await markDecisionDone(channelId, 'deploy');

    const decisions = await getDecisions(channelId);
    const updated = decisions.find((d) => d.id === decision.id)!;
    expect(updated.status).toBe('done');
  });

  it('marks a decision as conflict', async () => {
    const channelId = `test-${Date.now()}-conflict`;
    const decision = await insertDecision({
      channel_id: channelId,
      topic: 'auth',
      value: 'use jwt',
      status: 'active',
      confidence: null,
    });

    await markDecisionConflict(decision.id);

    const decisions = await getDecisions(channelId);
    const updated = decisions.find((d) => d.id === decision.id)!;
    expect(updated.status).toBe('conflict');
  });

  it('upserts a repo, then updates it without duplicating', async () => {
    const channelId = `test-${Date.now()}-repo`;

    expect(await getRepo(channelId)).toBeNull();

    await upsertRepo(channelId, 'https://github.com/acme/first');
    const repo1 = await getRepo(channelId);
    expect(repo1).not.toBeNull();
    expect(repo1!.repo_url).toBe('https://github.com/acme/first');

    await upsertRepo(channelId, 'https://github.com/acme/second');
    const repo2 = await getRepo(channelId);
    expect(repo2).not.toBeNull();
    expect(repo2!.repo_url).toBe('https://github.com/acme/second');
    // Same row (channel_id is unique), so id should be unchanged.
    expect(repo2!.id).toBe(repo1!.id);
  });

  it('round-trips a drift report jsonb', async () => {
    const channelId = `test-${Date.now()}-drift`;
    const report: DriftReportJson = {
      conflicts: [
        {
          topic: 'database',
          team_belief: 'postgres',
          code_evidence: 'mysql in config',
          confidence: 0.7,
        },
      ],
      aligned: [
        {
          topic: 'framework',
          team_belief: 'fastify',
          code_evidence: 'fastify imported',
          confidence: 0.99,
        },
      ],
      summary: 'one conflict found',
    };

    const inserted = await insertDriftReport(channelId, report);
    expect(inserted.id).toBeTruthy();
    expect(inserted.channel_id).toBe(channelId);
    expect(inserted.report_json).toEqual(report);

    const latest = await getLatestDriftReport(channelId);
    expect(latest).not.toBeNull();
    expect(latest!.id).toBe(inserted.id);
    expect(latest!.report_json).toEqual(report);
  });

  it('returns null for getLatestDriftReport when none exist', async () => {
    const channelId = `test-${Date.now()}-nodrift`;
    expect(await getLatestDriftReport(channelId)).toBeNull();
  });
});
