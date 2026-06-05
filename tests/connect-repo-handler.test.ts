import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../src/db/butterbase.js', () => ({
  upsertRepo: vi.fn(),
}));

import { handleConnectRepo } from '../src/handlers/connect-repo-handler.js';
import { upsertRepo } from '../src/db/butterbase.js';

const mockUpsertRepo = vi.mocked(upsertRepo);

const replies: string[] = [];
const reply = async (text: string): Promise<void> => {
  replies.push(text);
};

beforeEach(() => {
  vi.clearAllMocks();
  replies.length = 0;
  mockUpsertRepo.mockResolvedValue(undefined);
});

describe('handleConnectRepo', () => {
  it('stores a valid GitHub URL and confirms', async () => {
    await handleConnectRepo('C999', 'https://github.com/org/repo', reply);

    expect(mockUpsertRepo).toHaveBeenCalledTimes(1);
    expect(mockUpsertRepo).toHaveBeenCalledWith('C999', 'https://github.com/org/repo');
    expect(replies.length).toBe(1);
    expect(replies[0]).toContain('Connected');
  });

  it('rejects an invalid URL without storing', async () => {
    await handleConnectRepo('C999', 'not-a-url', reply);

    expect(mockUpsertRepo).not.toHaveBeenCalled();
    expect(replies.length).toBe(1);
    expect(replies[0]).toContain('❌');
  });

  it('rejects a github.com URL missing the https scheme', async () => {
    await handleConnectRepo('C999', 'github.com/org/repo', reply);

    expect(mockUpsertRepo).not.toHaveBeenCalled();
    expect(replies[0]).toContain('❌');
  });

  it('trims surrounding whitespace before validating and storing', async () => {
    await handleConnectRepo('C999', '  https://github.com/org/repo  ', reply);

    expect(mockUpsertRepo).toHaveBeenCalledWith('C999', 'https://github.com/org/repo');
    expect(replies[0]).toContain('Connected');
  });
});
