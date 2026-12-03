import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AbortError, Connector, DEFAULT_TIMEOUT_MS, HttpClient, TimeoutError } from '../src';
import { MockServer, startMockServer, tokenOk } from './helpers/mock-server';
import { genericService, quietLogger } from './helpers/fixtures';

let server: MockServer;
beforeEach(async () => {
  server = await startMockServer();
});
afterEach(async () => {
  await server.close();
});

const hang = (): void => {
  /* never respond */
};

describe('timeouts', () => {
  it('has a real default timeout', () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(15_000);
  });

  it('rejects a hung token endpoint with TimeoutError and a correct message', async () => {
    server.setHandler(hang);
    const connector = new Connector(genericService(server.url, { timeoutMs: 200 }));
    const started = Date.now();
    const error = await connector.getAccessToken().catch(e => e);
    expect(error).toBeInstanceOf(TimeoutError);
    expect(error.code).toBe('TIMEOUT');
    expect(error.retryable).toBe(true);
    expect(error.message).toBe('Request timed out after 200ms');
    expect(error.message).not.toContain('undefined');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('applies a per-request timeout on HttpClient', async () => {
    server.setHandler(hang);
    const client = new HttpClient(quietLogger());
    await expect(client.get(`${server.url}/x`, {}, { timeout: 100 })).rejects.toMatchObject({
      code: 'TIMEOUT',
      timeoutMs: 100,
    });
  });
});

describe('AbortSignal', () => {
  it('rejects immediately when the signal is already aborted', async () => {
    server.setHandler(tokenOk());
    const connector = new Connector(genericService(server.url));
    const controller = new AbortController();
    controller.abort();
    await expect(connector.getAccessToken({ signal: controller.signal })).rejects.toBeInstanceOf(
      AbortError
    );
    expect(server.requests).toHaveLength(0);
  });

  it('aborts an in-flight HttpClient request', async () => {
    server.setHandler(hang);
    const client = new HttpClient(quietLogger());
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    const error = await client
      .post(`${server.url}/x`, 'a=b', {}, { signal: controller.signal })
      .catch(e => e);
    expect(error).toBeInstanceOf(AbortError);
    expect(error.code).toBe('ABORTED');
  });

  it('stops one caller waiting without cancelling the shared refresh for others', async () => {
    server.setHandler(tokenOk('AT', 3600, 150));
    const connector = new Connector(genericService(server.url));
    const controller = new AbortController();

    const aborted = connector.getAccessToken({ signal: controller.signal });
    const other = connector.getAccessToken();
    setTimeout(() => controller.abort(), 20);

    await expect(aborted).rejects.toBeInstanceOf(AbortError);
    await expect(other).resolves.toBe('AT1');
    expect(server.requests).toHaveLength(1);
  });
});
