import { describe, expect, it } from 'vitest';
import { UpApiError, UpRateLimitError, withBackoff } from './upClient';

function collectSleeps(): { delays: number[]; sleepFn: (ms: number) => Promise<void> } {
  const delays: number[] = [];
  return {
    delays,
    sleepFn: (ms) => {
      delays.push(ms);
      return Promise.resolve();
    },
  };
}

describe('withBackoff', () => {
  it('retries 429s with 0.5s/1s/2s/4s/8s delays then throws', async () => {
    const { delays, sleepFn } = collectSleeps();
    let calls = 0;
    await expect(
      withBackoff(
        () => {
          calls++;
          return Promise.reject(new UpRateLimitError());
        },
        { sleepFn },
      ),
    ).rejects.toBeInstanceOf(UpRateLimitError);
    expect(calls).toBe(6);
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000]);
  });

  it('returns the value once a retry succeeds', async () => {
    const { delays, sleepFn } = collectSleeps();
    let calls = 0;
    const result = await withBackoff(
      () => {
        calls++;
        return calls <= 2 ? Promise.reject(new UpRateLimitError()) : Promise.resolve('ok');
      },
      { sleepFn },
    );
    expect(result).toBe('ok');
    expect(calls).toBe(3);
    expect(delays).toEqual([500, 1000]);
  });

  it('does not retry non-429 errors', async () => {
    const { delays, sleepFn } = collectSleeps();
    let calls = 0;
    await expect(
      withBackoff(
        () => {
          calls++;
          return Promise.reject(new UpApiError('boom', 500));
        },
        { sleepFn },
      ),
    ).rejects.toBeInstanceOf(UpApiError);
    expect(calls).toBe(1);
    expect(delays).toEqual([]);
  });
});
