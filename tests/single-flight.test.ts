import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Connector, InvalidGrantError } from '../src';
import { json, MockServer, startMockServer, tokenOk } from './helpers/mock-server';
import { genericService } from './helpers/fixtures';

let server: MockServer;
beforeEach(async () => {
  server = await startMockServer();
});
afterEach(async () => {
  await server.close();
});

describe('single-flight refresh', () => {
  it('shares one token request between concurrent getAccessToken calls', async () => {
    server.setHandler(tokenOk('AT', 3600, 100));
    const connector = new Connector(genericService(server.url));

    const tokens = await Promise.all(Array.from({ length: 10 }, () => connector.getAccessToken()));

    expect(server.requests).toHaveLength(1);
    expect(new Set(tokens)).toEqual(new Set(['AT1']));
  });

  it('shares one request between getAccessToken and refreshToken', async () => {
    server.setHandler(tokenOk('AT', 3600, 100));
    const connector = new Connector(genericService(server.url));

    const [token, data] = await Promise.all([connector.getAccessToken(), connector.refreshToken()]);

    expect(server.requests).toHaveLength(1);
    expect(data.accessToken).toBe(token);
  });

  it('propagates a shared failure to every caller and retries on the next call', async () => {
    server.setHandler((_req, res) => json(res, 200, { error: 'invalid_code' }, 50));
    const connector = new Connector(genericService(server.url));

    const results = await Promise.allSettled([
      connector.getAccessToken(),
      connector.getAccessToken(),
      connector.getAccessToken(),
    ]);
    expect(results.every(r => r.status === 'rejected')).toBe(true);
    for (const r of results) {
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(InvalidGrantError);
    }
    expect(server.requests).toHaveLength(1);

    server.setHandler(tokenOk('AT'));
    await expect(connector.getAccessToken()).resolves.toBe('AT1');
    expect(server.requests).toHaveLength(2);
  });

  it('fires onTokenRefreshed only for a real refresh', async () => {
    server.setHandler(tokenOk('AT', 3600));
    const connector = new Connector(genericService(server.url));
    const onTokenRefreshed = vi.fn();
    connector.onTokenRefreshed = onTokenRefreshed;

    await connector.getAccessToken(); // refresh
    await connector.getAccessToken(); // cache hit
    await connector.getAccessToken(); // cache hit
    expect(onTokenRefreshed).toHaveBeenCalledTimes(1);

    await connector.refreshToken(); // manual refresh
    expect(onTokenRefreshed).toHaveBeenCalledTimes(2);
    expect(server.requests).toHaveLength(2);
  });

  it('fires onTokenRefreshed once for concurrent callers', async () => {
    server.setHandler(tokenOk('AT', 3600, 50));
    const connector = new Connector(genericService(server.url));
    const onTokenRefreshed = vi.fn();
    connector.onTokenRefreshed = onTokenRefreshed;
    await Promise.all(Array.from({ length: 5 }, () => connector.getAccessToken()));
    expect(onTokenRefreshed).toHaveBeenCalledTimes(1);
  });

  it('reports whether a call refreshed via getAccessTokenResult', async () => {
    server.setHandler(tokenOk('AT', 3600));
    const connector = new Connector(genericService(server.url));
    expect((await connector.getAccessTokenResult()).refreshed).toBe(true);
    expect((await connector.getAccessTokenResult()).refreshed).toBe(false);
  });

  it('refreshes inside the grace period', async () => {
    server.setHandler(tokenOk('AT', 30)); // expires in 30s
    const connector = new Connector(genericService(server.url), undefined, {
      graceExpiryTimeInSecs: 60,
    });
    await connector.getAccessToken();
    await connector.getAccessToken();
    expect(server.requests).toHaveLength(2);
  });

  it('does not fail the call when onTokenRefreshed throws', async () => {
    server.setHandler(tokenOk('AT'));
    const connector = new Connector(genericService(server.url));
    connector.onTokenRefreshed = () => {
      throw new Error('callback boom');
    };
    await expect(connector.getAccessToken()).resolves.toBe('AT1');
  });
});
