import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Connector, InvalidGrantError, OAuth, StorageStrategy, TokenData } from '../src';
import { json, MockServer, startMockServer, tokenOk } from './helpers/mock-server';
import { REFRESH, SECRET, genericService } from './helpers/fixtures';

let server: MockServer;
beforeEach(async () => {
  server = await startMockServer(tokenOk('AT'));
});
afterEach(async () => {
  await server.close();
});

describe('ConnectorOptions callbacks', () => {
  it('accepts onTokenRefreshed and onFetchingAccessToken in options', async () => {
    const refreshed: TokenData[] = [];
    let fetching = 0;
    const connector = new Connector(genericService(server.url), undefined, {
      onTokenRefreshed: token => void refreshed.push(token),
      onFetchingAccessToken: () => void fetching++,
    });
    await connector.getAccessToken();
    expect(refreshed).toHaveLength(1);
    expect(fetching).toBe(1);
  });

  it('fires onTokenError when exchanging a code fails', async () => {
    server.setHandler((_req, res) => json(res, 200, { error: 'invalid_code' }));
    const errors: Error[] = [];
    const connector = new Connector(genericService(server.url), undefined, {
      onTokenError: error => void errors.push(error),
    });
    await expect(connector.exchangeCodeForTokens('code', 'https://app/cb')).rejects.toBeInstanceOf(
      InvalidGrantError
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(InvalidGrantError);
  });
});

describe('ConnectorOptions logger', () => {
  it('sends service debug lines to a custom logger, redacted', async () => {
    const lines: string[] = [];
    const sink = (line: unknown): number => lines.push(String(line));
    const logger = { debug: sink, info: sink, warn: sink, error: sink };

    // Service built without its own logger: the connector's logger is attached to it
    const service = new OAuth({
      clientId: 'client-id',
      clientSecret: SECRET,
      authUrl: `${server.url}/auth`,
      refreshUrl: `${server.url}/oauth/v2/token`,
      refreshToken: REFRESH,
    });
    const connector = new Connector(service, undefined, { debug: true, logger });
    await connector.getAccessToken();

    expect(lines.some(line => line.includes('Making token request'))).toBe(true);
    expect(lines.join('\n')).not.toContain(SECRET);
    expect(lines.join('\n')).not.toContain(REFRESH);
  });

  it('logs a failed refresh once, not once per layer', async () => {
    server.setHandler((_req, res) => json(res, 200, { error: 'invalid_code' }));
    const errors: string[] = [];
    const noop = (): void => undefined;
    const logger = {
      debug: noop,
      info: noop,
      warn: noop,
      error: (l: unknown) => errors.push(String(l)),
    };
    const service = new OAuth({
      clientId: 'client-id',
      clientSecret: SECRET,
      authUrl: `${server.url}/auth`,
      refreshUrl: `${server.url}/oauth/v2/token`,
      refreshToken: REFRESH,
    });
    const connector = new Connector(service, undefined, { logger });
    await expect(connector.getAccessToken()).rejects.toBeInstanceOf(InvalidGrantError);
    expect(errors).toHaveLength(1);
  });
});

describe('ConnectorOptions compatibility', () => {
  it('accepts a plain-object storage strategy', async () => {
    let stored: TokenData | null = null;
    const storage = {
      saveToken: async (t: TokenData) => void (stored = t),
      loadToken: async () => stored,
      deleteToken: async () => void (stored = null),
    } as unknown as StorageStrategy;
    const connector = new Connector(genericService(server.url), storage);
    expect(await connector.getAccessToken()).toBe('AT1');
    expect(stored).not.toBeNull();
  });

  it('a shared service keeps the logger of the first connector that uses it', async () => {
    const first: string[] = [];
    const second: string[] = [];
    const sinkFor = (lines: string[]) => {
      const push = (line: unknown): number => lines.push(String(line));
      return { debug: push, info: push, warn: push, error: push };
    };
    const service = new OAuth({
      clientId: 'client-id',
      clientSecret: SECRET,
      authUrl: `${server.url}/auth`,
      refreshUrl: `${server.url}/oauth/v2/token`,
      refreshToken: REFRESH,
    });
    new Connector(service, undefined, { debug: true, logger: sinkFor(first) });
    const b = new Connector(service, undefined, { debug: true, logger: sinkFor(second) });
    await b.getAccessToken();

    expect(first.some(line => line.includes('Making token request'))).toBe(true);
    expect(second.some(line => line.includes('Making token request'))).toBe(false);
  });
});
