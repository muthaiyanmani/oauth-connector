import { afterEach, beforeEach, vi } from 'vitest';

// Keep test output clean; individual tests inspect these spies.
beforeEach(() => {
  if (!process.env.DEBUG_TESTS) {
    for (const level of ['debug', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation(() => undefined);
    }
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});
