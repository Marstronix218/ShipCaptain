import { describe, it, expect } from 'vitest';
import { AsyncQueue } from '../src/providers/slack.js';

describe('AsyncQueue', () => {
  it('delivers items pushed before pop()', async () => {
    const q = new AsyncQueue<string>();
    q.push('hello');
    const item = await q.pop();
    expect(item).toBe('hello');
  });

  it('delivers items pushed after pop() is waiting', async () => {
    const q = new AsyncQueue<string>();
    const promise = q.pop();
    q.push('world');
    expect(await promise).toBe('world');
  });

  it('handles many items in order', async () => {
    const q = new AsyncQueue<number>();
    q.push(1); q.push(2); q.push(3);
    expect(await q.pop()).toBe(1);
    expect(await q.pop()).toBe(2);
    expect(await q.pop()).toBe(3);
  });
});
