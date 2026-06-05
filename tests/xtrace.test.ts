import 'dotenv/config';
import { describe, it, expect } from 'vitest';
import {
  ingestBelief,
  searchBeliefs,
  getAllBeliefs,
  findContradiction,
  type Belief,
} from '../src/memory/xtrace.js';

const TIMEOUT = 30000;

describe('xtrace belief memory client (live integration)', () => {
  it(
    'ingestBelief then searchBeliefs finds the stored belief',
    async () => {
      const channel = `test-chan-${Date.now()}-search`;
      await ingestBelief(channel, 'Backend', 'Butterbase');

      const results = await searchBeliefs(channel, 'What is the backend?');
      expect(results.length).toBeGreaterThan(0);
      const joined = results.map((b) => b.content.toLowerCase()).join(' ');
      expect(joined).toContain('butterbase');
    },
    TIMEOUT,
  );

  it(
    'findContradiction detects a differing value and ignores the same value',
    async () => {
      const channel = `test-chan-${Date.now()}-contradict`;
      await ingestBelief(channel, 'Backend', 'Butterbase');

      const contradiction = await findContradiction(channel, 'Backend', 'PlanetScale');
      expect(contradiction).not.toBeNull();
      expect((contradiction as Belief).content.toLowerCase()).toContain('butterbase');

      const noContradiction = await findContradiction(channel, 'Backend', 'Butterbase');
      expect(noContradiction).toBeNull();
    },
    TIMEOUT,
  );

  it(
    'channel isolation: a belief in channel A is not returned for channel B',
    async () => {
      const base = Date.now();
      const channelA = `test-chan-${base}-A`;
      const channelB = `test-chan-${base}-B`;

      await ingestBelief(channelA, 'Frontend', 'Spectrum');

      const beliefsB = await getAllBeliefs(channelB);
      const joinedB = beliefsB.map((b) => b.content.toLowerCase()).join(' ');
      expect(joinedB).not.toContain('spectrum');
    },
    TIMEOUT,
  );
});
