import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Connector,
  EncryptionService,
  LocalStorageStrategy,
  RemoteStorageStrategy,
  StorageError,
  TokenData,
} from '../src';
import { MockServer, startMockServer, tokenOk } from './helpers/mock-server';
import { genericService, quietLogger } from './helpers/fixtures';

let server: MockServer;
let dir: string;
beforeEach(async () => {
  server = await startMockServer(tokenOk('AT'));
  dir = await mkdtemp(join(tmpdir(), 'oauth-connector-'));
});
afterEach(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

const valid = (overrides: Partial<TokenData> = {}): TokenData => ({
  accessToken: 'STORED',
  refreshToken: 'STORED_RT',
  expiresAt: Date.now() + 3600_000,
  ...overrides,
});

describe('EncryptionService', () => {
  it('round-trips and rejects tampering', async () => {
    const enc = new EncryptionService();
    const cipher = await enc.encrypt('hello', 'key');
    expect(cipher).not.toContain('hello');
    expect(await enc.decrypt(cipher, 'key')).toBe('hello');
    await expect(enc.decrypt(cipher, 'wrong')).rejects.toThrow(/Decryption failed/);
  });
});

describe('in-memory only (no strategy)', () => {
  it('caches the token after the first refresh', async () => {
    const connector = new Connector(genericService(server.url));
    expect(await connector.getAccessToken()).toBe('AT1');
    expect(await connector.getAccessToken()).toBe('AT1');
    expect(server.requests).toHaveLength(1);
  });
});

describe('LocalStorageStrategy', () => {
  it('persists an encrypted token and reuses it across connectors', async () => {
    const filePath = join(dir, 'nested', 'tokens.json');
    const make = (): Connector =>
      new Connector(
        genericService(server.url),
        new LocalStorageStrategy({ filePath, encryptionKey: 'k' }, quietLogger())
      );

    expect(await make().getAccessToken()).toBe('AT1');
    const raw = await readFile(filePath, 'utf8');
    expect(raw).not.toContain('AT1');

    // A fresh connector (new process) loads from disk without hitting the provider
    expect(await make().getAccessToken()).toBe('AT1');
    expect(server.requests).toHaveLength(1);
  });

  it('refreshes an expired stored token with the stored refresh token', async () => {
    const strategy = new LocalStorageStrategy({ filePath: join(dir, 't.json') }, quietLogger());
    await strategy.saveToken(valid({ expiresAt: Date.now() - 1000 }));
    const connector = new Connector(genericService(server.url), strategy);
    expect(await connector.getAccessToken()).toBe('AT1');
    expect(server.requests[0].body).toContain('refresh_token=STORED_RT');
    expect((await strategy.loadToken())?.accessToken).toBe('AT1');
  });

  it('returns null for a missing file and deletes idempotently', async () => {
    const strategy = new LocalStorageStrategy({ filePath: join(dir, 'none.json') }, quietLogger());
    expect(await strategy.loadToken()).toBeNull();
    await expect(strategy.deleteToken()).resolves.toBeUndefined();
  });

  it.skipIf(process.platform === 'win32')(
    'writes the token file readable by the owner only',
    async () => {
      const filePath = join(dir, 'tokens.json');
      await new LocalStorageStrategy({ filePath }, quietLogger()).saveToken(valid());
      expect((await stat(filePath)).mode & 0o777).toBe(0o600);
    }
  );
});

describe('RemoteStorageStrategy', () => {
  it('reports a token it cannot decrypt as StorageError', async () => {
    let stored: unknown = null;
    const write = new RemoteStorageStrategy(
      { onUpload: async d => void (stored = d), onDownload: async () => null, encryptionKey: 'a' },
      quietLogger()
    );
    await write.saveToken(valid());
    const read = new RemoteStorageStrategy(
      {
        onUpload: async () => undefined,
        onDownload: async () => stored as TokenData,
        encryptionKey: 'b',
      },
      quietLogger()
    );
    await expect(read.loadToken()).rejects.toBeInstanceOf(StorageError);
  });

  it('deletes through onDelete when provided', async () => {
    const uploads: unknown[] = [];
    let deleted = 0;
    const strategy = new RemoteStorageStrategy(
      {
        onUpload: async data => void uploads.push(data),
        onDownload: async () => null,
        onDelete: async () => void deleted++,
      },
      quietLogger()
    );
    await strategy.deleteToken();
    expect(deleted).toBe(1);
    expect(uploads).toHaveLength(0);
  });

  it('stores an encrypted wrapper and decrypts it on load', async () => {
    let stored: unknown = null;
    const strategy = new RemoteStorageStrategy(
      {
        onUpload: async data => {
          stored = data;
        },
        onDownload: async () => stored as TokenData | null,
        encryptionKey: 'k',
      },
      quietLogger()
    );
    await strategy.saveToken(valid());
    expect(stored).toMatchObject({ _encrypted: true });
    expect(JSON.stringify(stored)).not.toContain('STORED');
    expect(await strategy.loadToken()).toMatchObject({ accessToken: 'STORED' });
  });

  it('uses a valid remote token without refreshing', async () => {
    const strategy = new RemoteStorageStrategy(
      { onUpload: async () => undefined, onDownload: async () => valid() },
      quietLogger()
    );
    const connector = new Connector(genericService(server.url), strategy);
    expect(await connector.getAccessToken()).toBe('STORED');
    expect(server.requests).toHaveLength(0);
  });

  it('treats a stored token without accessToken as expired', async () => {
    const strategy = new RemoteStorageStrategy(
      {
        onUpload: async () => undefined,
        onDownload: async () => valid({ accessToken: undefined as unknown as string }),
      },
      quietLogger()
    );
    const connector = new Connector(genericService(server.url), strategy);
    expect(await connector.getAccessToken()).toBe('AT1');
  });
});
