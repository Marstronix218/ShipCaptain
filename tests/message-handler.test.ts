import { describe, it, expect, beforeEach, vi } from 'vitest';

// --- Mocks (hoisted to top by vitest) ---------------------------------------
vi.mock('../src/pipelines/decision-extraction.js', () => ({
  extractDecisions: vi.fn(),
}));
vi.mock('../src/db/butterbase.js', () => ({
  insertDecision: vi.fn(),
  getDecisions: vi.fn(),
  markDecisionSuperseded: vi.fn(),
  markDecisionDone: vi.fn(),
}));
vi.mock('../src/memory/xtrace.js', () => ({
  ingestBelief: vi.fn(),
}));

import { handleMessage, type MessageContext } from '../src/handlers/message-handler.js';
import { extractDecisions } from '../src/pipelines/decision-extraction.js';
import {
  insertDecision,
  getDecisions,
  markDecisionSuperseded,
  markDecisionDone,
} from '../src/db/butterbase.js';
import { ingestBelief } from '../src/memory/xtrace.js';

const mockExtract = vi.mocked(extractDecisions);
const mockInsert = vi.mocked(insertDecision);
const mockGetDecisions = vi.mocked(getDecisions);
const mockSuperseded = vi.mocked(markDecisionSuperseded);
const mockDone = vi.mocked(markDecisionDone);
const mockIngest = vi.mocked(ingestBelief);

// --- Reusable context -------------------------------------------------------
const replies: Array<{ kind: 'reply' | 'thread'; text: string; threadTs?: string }> = [];

function makeCtx(text: string): MessageContext {
  return {
    text,
    userId: 'U123',
    channelId: 'C999',
    ts: '1718000000.000100',
    reply: async (t: string) => {
      replies.push({ kind: 'reply', text: t });
    },
    replyInThread: async (t: string, threadTs?: string) => {
      replies.push({ kind: 'thread', text: t, threadTs });
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  replies.length = 0;
  // Sensible defaults
  mockInsert.mockResolvedValue({ id: 'd-default' } as any);
  mockGetDecisions.mockResolvedValue([]);
  mockSuperseded.mockResolvedValue(undefined);
  mockDone.mockResolvedValue(undefined);
  mockIngest.mockResolvedValue(undefined);
});

describe('handleMessage', () => {
  it('logs a decision with no contradiction', async () => {
    mockExtract.mockResolvedValue([
      { type: 'decision', topic: 'Backend', value: 'Butterbase', confidence: 0.9 },
    ]);
    mockGetDecisions.mockResolvedValue([]);

    await handleMessage(makeCtx('we are going with butterbase'));

    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(mockIngest).toHaveBeenCalledWith('C999', 'Backend', 'Butterbase');
    expect(mockSuperseded).not.toHaveBeenCalled();

    const reply = replies.find((r) => r.kind === 'reply');
    expect(reply).toBeDefined();
    expect(reply!.text).toContain('Backend');
    expect(reply!.text).toContain('Butterbase');
    expect(replies.some((r) => r.kind === 'thread')).toBe(false);
  });

  it('records multiple decisions from a single message', async () => {
    mockExtract.mockResolvedValue([
      { type: 'decision', topic: 'Backend', value: 'Supabase', confidence: 0.93 },
      { type: 'decision', topic: 'Database', value: 'Supabase', confidence: 0.93 },
    ]);
    mockGetDecisions.mockResolvedValue([]);

    await handleMessage(makeCtx('we use supabase as the backend and database'));

    expect(mockInsert).toHaveBeenCalledTimes(2);
    expect(mockIngest).toHaveBeenCalledWith('C999', 'Backend', 'Supabase');
    expect(mockIngest).toHaveBeenCalledWith('C999', 'Database', 'Supabase');
    const texts = replies.map((r) => r.text).join(' | ');
    expect(texts).toContain('Backend');
    expect(texts).toContain('Database');
  });

  it('flags a decision that contradicts a remembered belief', async () => {
    mockExtract.mockResolvedValue([
      { type: 'decision', topic: 'Backend', value: 'PlanetScale', confidence: 0.95 },
    ]);
    mockGetDecisions.mockResolvedValue([
      { id: 'd1', topic: 'Backend', value: 'Butterbase', status: 'active' } as any,
    ]);
    mockInsert.mockResolvedValue({ id: 'd2' } as any);

    await handleMessage(makeCtx('actually lets use planetscale'));

    expect(mockSuperseded).toHaveBeenCalledWith('d1', 'd2');

    const thread = replies.find((r) => r.kind === 'thread');
    expect(thread).toBeDefined();
    expect(thread!.text).toContain('contradicts');
    expect(thread!.text).toContain('Butterbase');
    expect(thread!.threadTs).toBe('1718000000.000100');
    expect(replies.some((r) => r.kind === 'reply')).toBe(false);
  });

  it('supersedes a same-topic decision regardless of topic casing', async () => {
    mockExtract.mockResolvedValue([
      { type: 'decision', topic: 'Backend', value: 'Supabase', confidence: 0.92 },
    ]);
    // Prior decision stored with different casing — must still match.
    mockGetDecisions.mockResolvedValue([
      { id: 'd1', topic: 'backend', value: 'Butterbase', status: 'active' } as any,
    ]);
    mockInsert.mockResolvedValue({ id: 'd2' } as any);

    await handleMessage(makeCtx('use supabase as the backend'));

    expect(mockSuperseded).toHaveBeenCalledWith('d1', 'd2');
    const thread = replies.find((r) => r.kind === 'thread');
    expect(thread!.text).toContain('Butterbase');
    expect(thread!.text).toContain('Supabase');
  });

  it('supersedes a prior decision even when it is in conflict status', async () => {
    mockExtract.mockResolvedValue([
      { type: 'decision', topic: 'Database', value: 'Butterbase', confidence: 0.93 },
    ]);
    // Firebase was flagged as conflict by a prior /drift run — still current.
    mockGetDecisions.mockResolvedValue([
      { id: 'd1', topic: 'Database', value: 'Firebase', status: 'conflict' } as any,
    ]);
    mockInsert.mockResolvedValue({ id: 'd2' } as any);

    await handleMessage(makeCtx('use butterbase as the database now'));

    expect(mockSuperseded).toHaveBeenCalledWith('d1', 'd2');
    const thread = replies.find((r) => r.kind === 'thread');
    expect(thread!.text).toContain('Firebase');
    expect(thread!.text).toContain('Butterbase');
  });

  it('does not duplicate a node when the same value is restated', async () => {
    mockExtract.mockResolvedValue([
      { type: 'decision', topic: 'Backend', value: 'Supabase', confidence: 0.9 },
    ]);
    mockGetDecisions.mockResolvedValue([
      { id: 'd1', topic: 'Backend', value: 'Supabase', status: 'active' } as any,
    ]);

    await handleMessage(makeCtx('still going with supabase'));

    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockSuperseded).not.toHaveBeenCalled();
    const reply = replies.find((r) => r.kind === 'reply');
    expect(reply).toBeDefined();
    expect(reply!.text.toLowerCase()).toContain('already tracking');
  });

  it('marks a topic done on a completion', async () => {
    mockExtract.mockResolvedValue([
      { type: 'completion', topic: 'Auth', value: null, confidence: 0.9 },
    ]);

    await handleMessage(makeCtx('auth is shipped'));

    expect(mockDone).toHaveBeenCalledWith('C999', 'Auth');
    expect(mockInsert).not.toHaveBeenCalled();

    const reply = replies.find((r) => r.kind === 'reply');
    expect(reply).toBeDefined();
    expect(reply!.text).toContain('Auth');
    expect(reply!.text.toLowerCase()).toContain('done');
  });

  it('ignores noise (no items)', async () => {
    mockExtract.mockResolvedValue([]);

    await handleMessage(makeCtx('lol nice'));

    expect(replies.length).toBe(0);
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockDone).not.toHaveBeenCalled();
    expect(mockIngest).not.toHaveBeenCalled();
  });

  it('ignores a low-confidence decision', async () => {
    mockExtract.mockResolvedValue([
      { type: 'decision', topic: 'Backend', value: 'Butterbase', confidence: 0.5 },
    ]);

    await handleMessage(makeCtx('maybe butterbase idk'));

    expect(replies.length).toBe(0);
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockDone).not.toHaveBeenCalled();
    expect(mockIngest).not.toHaveBeenCalled();
  });
});
