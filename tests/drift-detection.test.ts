import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  initDriftPipeline,
  runDriftDetection,
  shutdownDriftPipeline,
  type DriftContext,
} from '../src/pipelines/drift-detection.js';

const TIMEOUT = 60000;

describe('drift-detection RocketRide pipeline (live integration)', () => {
  beforeAll(async () => {
    await initDriftPipeline();
  }, TIMEOUT);

  afterAll(async () => {
    await shutdownDriftPipeline();
  }, TIMEOUT);

  it(
    'flags conflicts when code contradicts team beliefs',
    async () => {
      const ctx: DriftContext = {
        github: {
          readme: 'ShipCaptain uses Supabase for the database and Firebase Auth for login.',
          packageJson: JSON.stringify({
            dependencies: {
              '@supabase/supabase-js': '^2.0.0',
              firebase: '^10.0.0',
            },
          }),
          recentCommits: [
            'feat: wire up Supabase client',
            'feat: add Firebase Auth provider',
            'chore: configure Firebase project',
          ],
        },
        beliefs: [
          { topic: 'Backend', value: 'Butterbase' },
          { topic: 'Auth', value: 'Clerk' },
        ],
      };

      const report = await runDriftDetection(ctx);

      expect(report.conflicts.length).toBeGreaterThan(0);
      expect(report.summary).toBeTruthy();
    },
    TIMEOUT,
  );
});
