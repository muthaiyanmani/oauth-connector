import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Connector, InvalidGrantError, TokenManager } from '../src';
import { json, MockServer, startMockServer, tokenOk } from './helpers/mock-server';
import { genericService, quietLogger } from './helpers/fixtures';

let server: MockServer;
beforeEach(async () => {
  server = await startMockServer();
});
afterEach(async () => {
  await server.close();
});

describe('background sync', () => {
  it('unrefs its timer so it never keeps the process alive', () => {
    const manager = new TokenManager(genericService(server.url), undefined, 60, 0, quietLogger());
    manager.startBackgroundSync();
    const timer = (manager as unknown as { backgroundSyncInterval: NodeJS.Timeout })
      .backgroundSyncInterval;
    expect(timer.hasRef()).toBe(false);
    manager.destroy();
  });

  it('refreshes an expired token and fires onTokenRefreshed once', async () => {
    server.setHandler(tokenOk('BG'));
    const connector = new Connector(genericService(server.url), undefined, {
      backgroundSyncIntervalInSecs: 0.05,
    });
    const onTokenRefreshed = vi.fn();
    connector.onTokenRefreshed = onTokenRefreshed;
    (connector as unknown as { tokenManager: TokenManager }).tokenManager.setCachedToken({
      accessToken: 'OLD',
      refreshToken: 'RT',
      expiresAt: Date.now() - 1,
    });
    await vi.waitFor(() => expect(onTokenRefreshed).toHaveBeenCalledTimes(1));
    connector.stopBackgroundSync();
    expect(await connector.getAccessToken()).toBe('BG1');
    expect(server.requests).toHaveLength(1);
    connector.destroy();
  });

  it('reports background refresh failures through onTokenError', async () => {
    server.setHandler((_req, res) => json(res, 200, { error: 'invalid_code' }));
    const connector = new Connector(genericService(server.url), undefined, {
      backgroundSyncIntervalInSecs: 0.05,
    });
    const onTokenError = vi.fn();
    connector.onTokenError = onTokenError;
    (connector as unknown as { tokenManager: TokenManager }).tokenManager.setCachedToken({
      accessToken: 'OLD',
      refreshToken: 'RT',
      expiresAt: Date.now() - 1,
    });
    await vi.waitFor(() => expect(onTokenError).toHaveBeenCalled());
    connector.destroy();
    expect(onTokenError.mock.calls[0][0]).toBeInstanceOf(InvalidGrantError);
  });
});
