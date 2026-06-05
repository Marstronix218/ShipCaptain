import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  initDecisionPipeline,
  extractDecisions,
  shutdownDecisionPipeline,
} from '../src/pipelines/decision-extraction.js';

const TIMEOUT = 30000;

describe('decision-extraction RocketRide pipeline (live integration)', () => {
  beforeAll(async () => {
    await initDecisionPipeline();
  }, TIMEOUT);

  afterAll(async () => {
    await shutdownDecisionPipeline();
  }, TIMEOUT);

  it(
    'classifies a technology commitment as a decision',
    async () => {
      const results = await extractDecisions("We're switching to Butterbase for our backend.");
      const backend = results.find((r) => r.topic?.toLowerCase().includes('backend'));
      expect(backend).toBeDefined();
      expect(backend!.type).toBe('decision');
      expect(backend!.value?.toLowerCase()).toContain('butterbase');
      expect(backend!.confidence).toBeGreaterThanOrEqual(0.7);
    },
    TIMEOUT,
  );

  it(
    'splits one tool spanning two categories into two decisions',
    async () => {
      const results = await extractDecisions(
        'We are using Supabase as the backend and database.',
      );
      const topics = results.map((r) => r.topic?.toLowerCase());
      expect(topics).toContain('backend');
      expect(topics).toContain('database');
      for (const r of results) {
        expect(r.type).toBe('decision');
        expect(r.value?.toLowerCase()).toContain('supabase');
      }
    },
    TIMEOUT,
  );

  it(
    'classifies a finished task as a completion',
    async () => {
      const results = await extractDecisions('Auth integration is done and merged.');
      const auth = results.find((r) => r.topic?.toLowerCase().includes('auth'));
      expect(auth).toBeDefined();
      expect(auth!.type).toBe('completion');
    },
    TIMEOUT,
  );

  it(
    'classifies chatter as noise (no items)',
    async () => {
      const results = await extractDecisions('haha yeah good idea lets grab lunch');
      expect(results.length).toBe(0);
    },
    TIMEOUT,
  );
});
