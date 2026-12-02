import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Connector, HttpError, Logger, LogLevel, redact } from '../src';
import { json, MockServer, startMockServer } from './helpers/mock-server';
import { genericService, REFRESH, SECRET, zohoService } from './helpers/fixtures';

let server: MockServer;
beforeEach(async () => {
  server = await startMockServer();
});
afterEach(async () => {
  await server.close();
});

function consoleOutput(): string {
  return (['debug', 'info', 'warn', 'error'] as const)
    .flatMap(level => vi.mocked(console[level]).mock.calls)
    .map(args => args.map(String).join(' '))
    .join('\n');
}

describe('redact()', () => {
  it('redacts form/query parameters', () => {
    const out = redact(
      'grant_type=refresh_token&client_secret=abc&refresh_token=def&code=ghi&client_id=keep'
    );
    expect(out).toBe(
      'grant_type=refresh_token&client_secret=[REDACTED]&refresh_token=[REDACTED]&code=[REDACTED]&client_id=keep'
    );
  });

  it('redacts JSON fields and bearer tokens', () => {
    const out = redact(
      '{"access_token":"a1","refresh_token":"r1","expires_in":3600} Authorization: Bearer xyz.123 Zoho-oauthtoken 1000.abc'
    );
    expect(out).not.toMatch(/a1|r1|xyz\.123|1000\.abc/);
    expect(out).toContain('"expires_in":3600');
  });
});

describe('secrets never reach logs or errors', () => {
  it('does not include the response body (even an echoed client_secret) in errors or logs', async () => {
    server.setHandler((req, res) => {
      res.statusCode = 500;
      res.end(`echo:${req.body}`);
    });
    const connector = new Connector(genericService(server.url), undefined, { debug: true });
    const error = await connector.getAccessToken().catch(e => e);

    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain(REFRESH);
    expect(JSON.stringify(error)).not.toContain(SECRET);
    const logs = consoleOutput();
    expect(logs.length).toBeGreaterThan(0);
    expect(logs).not.toContain(SECRET);
    expect(logs).not.toContain(REFRESH);
  });

  it('keeps the raw body on a non-enumerable HttpError.data', () => {
    const error = new HttpError(400, 'Bad Request', { error: 'x', client_secret: 'leak' });
    expect(Object.keys(error)).not.toContain('data');
    expect(JSON.stringify(error)).not.toContain('leak');
    expect(error.data).toEqual({ error: 'x', client_secret: 'leak' });
  });

  it('does not log tokens or the authorization code in debug mode', async () => {
    server.setHandler((_req, res) =>
      json(res, 200, { access_token: 'ACCESS_TOKEN_VALUE', refresh_token: 'NEW_REFRESH_VALUE' })
    );
    const connector = new Connector(zohoService(server.url), undefined, { debug: true });
    await connector.exchangeCodeForTokens('AUTH_CODE_VALUE', 'https://app/cb');
    const logs = consoleOutput();
    for (const secret of ['ACCESS_TOKEN_VALUE', 'NEW_REFRESH_VALUE', 'AUTH_CODE_VALUE', SECRET]) {
      expect(logs).not.toContain(secret);
    }
  });

  it('redacts secrets passed directly to the Logger', () => {
    const logger = new Logger(LogLevel.DEBUG);
    logger.error('failed with refresh_token=abc123', { client_secret: 'zzz' });
    const logs = consoleOutput();
    expect(logs).not.toContain('abc123');
    expect(logs).not.toContain('zzz');
  });
});
