import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  initDecisionPipeline,
  extractDecision,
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
      const result = await extractDecision("We're switching to Butterbase for our backend.");
      expect(result.type).toBe('decision');
      expect(result.topic?.toLowerCase()).toContain('backend');
      expect(result.value?.toLowerCase()).toContain('butterbase');
      expect(result.confidence).toBeGreaterThanOrEqual(0.7);
    },
    TIMEOUT,
  );

  it(
    'classifies a finished task as a completion',
    async () => {
      const result = await extractDecision('Auth integration is done and merged.');
      expect(result.type).toBe('completion');
      expect(result.topic?.toLowerCase()).toContain('auth');
    },
    TIMEOUT,
  );

  it(
    'classifies chatter as noise',
    async () => {
      const result = await extractDecision('haha yeah good idea lets grab lunch');
      expect(result.type).toBe('none');
    },
    TIMEOUT,
  );
});
