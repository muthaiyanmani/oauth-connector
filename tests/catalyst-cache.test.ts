import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CatalystCacheStorageStrategy,
  CatalystIncomingMessage,
  ConfigError,
  StorageError,
  TokenData,
} from '../src';
import { json, MockServer, startMockServer } from './helpers/mock-server';
import { quietLogger } from './helpers/fixtures';

let server: MockServer;
let cache: Map<string, string>;
const envBackup = { ...process.env };

const httpReq = {
  headers: { 'x-zc-user-cred-token': 'CATALYST_TOKEN', 'x-zc-project-key': 'PROJECT_KEY' },
} as unknown as CatalystIncomingMessage;

beforeEach(async () => {
  cache = new Map();
  server = await startMockServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET') {
      const key = url.searchParams.get('cacheKey') ?? '';
      return json(res, 200, {
        status: 'success',
        data: { cache_name: key, cache_value: cache.get(key) ?? null },
      });
    }
    if (req.method === 'POST') {
      const body = JSON.parse(req.body);
      cache.set(body.cache_name, body.cache_value);
      return json(res, 200, { status: 'success', data: body });
    }
    if (req.method === 'DELETE') {
      cache.delete(url.searchParams.get('cacheKey') ?? '');
      return json(res, 200, { status: 'success', data: { cache_value: null } });
    }
    json(res, 405, {});
  });
  process.env.X_ZOHO_CATALYST_CONSOLE_URL = server.url;
  process.env.CATALYST_PROJECT_ID = '12345';
});

afterEach(async () => {
  process.env = { ...envBackup };
  await server.close();
});

const token: TokenData = {
  accessToken: 'AT',
  refreshToken: 'RT',
  expiresAt: Date.now() + 3600_000,
};

describe('CatalystCacheStorageStrategy', () => {
  it('URL-encodes the cache key', async () => {
    const strategy = new CatalystCacheStorageStrategy(
      { httpReq, key: 'tenant a&b=c#d/é' },
      quietLogger()
    );
    await strategy.saveToken(token);
    await strategy.loadToken();
    const get = server.requests.find(r => r.method === 'GET');
    expect(get?.url).toBe(
      `/baas/v1/project/12345/segment/Default/cache?cacheKey=${encodeURIComponent('tenant a&b=c#d/é')}`
    );
    expect(cache.get('tenant a&b=c#d/é')).toBeDefined();
  });

  it('round-trips an encrypted token and sends Catalyst auth headers', async () => {
    const strategy = new CatalystCacheStorageStrategy(
      { httpReq, key: 'tok', encryptionKey: 'k' },
      quietLogger()
    );
    await strategy.saveToken(token);
    expect(cache.get('tok')).not.toContain('AT');
    expect(await strategy.loadToken()).toMatchObject({ accessToken: 'AT', refreshToken: 'RT' });
    const post = server.requests.find(r => r.method === 'POST');
    expect(post?.headers.authorization).toBe('Bearer CATALYST_TOKEN');
    expect(post?.headers.project_id).toBe('PROJECT_KEY');
  });

  it('uses expiry_in_hours = 1 by default and honours expiryInHours', async () => {
    await new CatalystCacheStorageStrategy({ httpReq, key: 'a' }, quietLogger()).saveToken(token);
    await new CatalystCacheStorageStrategy(
      { httpReq, key: 'b', expiryInHours: 24 },
      quietLogger()
    ).saveToken(token);
    const bodies = server.requests.filter(r => r.method === 'POST').map(r => JSON.parse(r.body));
    expect(bodies[0].expiry_in_hours).toBe('1');
    expect(bodies[1].expiry_in_hours).toBe('24');
  });

  it('rejects an out-of-range expiryInHours', () => {
    expect(
      () => new CatalystCacheStorageStrategy({ httpReq, key: 'a', expiryInHours: 49 })
    ).toThrow(ConfigError);
    expect(() => new CatalystCacheStorageStrategy({ httpReq, key: 'a', expiryInHours: 0 })).toThrow(
      ConfigError
    );
  });

  it('deletes with an HTTP DELETE instead of writing an empty value', async () => {
    const strategy = new CatalystCacheStorageStrategy({ httpReq, key: 'k y' }, quietLogger());
    await strategy.saveToken(token);
    await strategy.deleteToken();
    const del = server.requests.find(r => r.method === 'DELETE');
    expect(del?.url).toContain('cacheKey=k%20y');
    expect(cache.has('k y')).toBe(false);
    expect(server.requests.filter(r => r.method === 'POST')).toHaveLength(1);
    expect(await strategy.loadToken()).toBeNull();
  });

  it('is a no-op outside the Catalyst runtime', async () => {
    delete process.env.X_ZOHO_CATALYST_CONSOLE_URL;
    const strategy = new CatalystCacheStorageStrategy({ httpReq, key: 'k' }, quietLogger());
    await strategy.saveToken(token);
    expect(await strategy.loadToken()).toBeNull();
    await strategy.deleteToken();
    expect(server.requests).toHaveLength(0);
  });

  it('keeps working when a save fails, but reports an unreadable cache', async () => {
    server.setHandler((_req, res) => json(res, 500, { status: 'failure' }));
    const strategy = new CatalystCacheStorageStrategy({ httpReq, key: 'k' }, quietLogger());
    await expect(strategy.saveToken(token)).resolves.toBeUndefined();
    await expect(strategy.loadToken()).rejects.toBeInstanceOf(StorageError);
  });

  it('treats a success response without data as a missing key', async () => {
    server.setHandler((_req, res) => json(res, 200, { status: 'success', data: null }));
    const strategy = new CatalystCacheStorageStrategy({ httpReq, key: 'k' }, quietLogger());
    await expect(strategy.loadToken()).resolves.toBeNull();
  });

  it('reports a token it cannot decrypt instead of treating it as missing', async () => {
    const writer = new CatalystCacheStorageStrategy(
      { httpReq, key: 'k', encryptionKey: 'right-key' },
      quietLogger()
    );
    await writer.saveToken(token);
    const reader = new CatalystCacheStorageStrategy(
      { httpReq, key: 'k', encryptionKey: 'wrong-key' },
      quietLogger()
    );
    await expect(reader.loadToken()).rejects.toBeInstanceOf(StorageError);
  });
});
