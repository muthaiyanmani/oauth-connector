# Storage strategies

A storage strategy persists `TokenData` between processes. Without one, tokens live in memory.
Reads always go through the in-memory cache first; storage is read on a cache miss or expiry and
written after every refresh.

## Memory only

```ts
const connector = new Connector(service); // no strategy
```

## Local file: `LocalStorageStrategy`

```ts
new LocalStorageStrategy({ filePath: './.tokens/zoho.json', encryptionKey: process.env.TOKEN_KEY });
```

Creates parent directories and writes the file with `0600` permissions (owner only). Missing file → `null`.
Delete is idempotent. Add the path to `.gitignore`.

## Remote: `RemoteStorageStrategy`

Bring any backend with three callbacks:

```ts
new RemoteStorageStrategy({
  onUpload: async data => { /* save TokenData */ },
  onDownload: async () => /* TokenData | null (null only when nothing is stored) */ null,
  onDelete: async () => { /* remove it */ }, // optional; without it, onUpload(null) is called
  encryptionKey: process.env.TOKEN_KEY,
});
```

Return `null` from `onDownload` only when nothing is stored. If the store fails, throw. A `null`
makes the connector refresh, and one refresh per request during an outage will hit the
provider's rate limit.

With `encryptionKey`, `onUpload` receives `{ _encrypted: true, _data: '<base64>' }` (store it as-is)
and `onDownload` should return the same object.

### Redis recipe

```ts
const storage = new RemoteStorageStrategy({
  onUpload: async data => void (await redis.set(key, JSON.stringify(data))),
  onDownload: async () => {
    const raw = await redis.get(key);
    return raw ? JSON.parse(raw) : null;
  },
  onDelete: async () => void (await redis.del(key)),
  encryptionKey: process.env.TOKEN_KEY,
});
```

## Catalyst Cache

```ts
new CatalystCacheStorageStrategy({
  httpReq: req,          // incoming Catalyst request
  key: 'zoho-token',     // URL-encoded automatically
  expiryInHours: 1,      // 1..48 (Catalyst max is 2 days), default 1
  encryptionKey: process.env.TOKEN_KEY,
});
```

- Active only when `X_ZOHO_CATALYST_CONSOLE_URL` and `CATALYST_PROJECT_ID` are set and the request
  carries `x-zc-user-cred-token` and `x-zc-project-key` (directly or on `catalystHeaders`). Otherwise
  every operation is a no-op.
- Uses the Catalyst Cache REST API on the `Default` segment: GET/POST to read and write, and
  `DELETE …/cache?cacheKey=` for `deleteToken()`.
- A failed **save** is logged at WARN and not thrown (the token stays in memory).
- A failed **read** (HTTP or network error, or a value that can't be decrypted or parsed) throws
  `StorageError`. A missing key returns `null`. Reads fail loudly so an outage or a wrong
  `encryptionKey` doesn't trigger a refresh on every request.
- The strategy needs the request, so the connector is created per request. Create the `ZohoOAuth`
  service once at module scope and share it.
- The cache entry expires, so keep `refreshToken` in the ZohoOAuth config as the long-term source.

## Custom strategy

```ts
import { StorageStrategy, type TokenData } from 'oauth-connector';

class DbStore extends StorageStrategy {
  constructor(private db: Db, encryptionKey?: string) { super(encryptionKey); }
  async saveToken(t: TokenData) { await this.db.put('oauth', await this.encryptIfNeeded(JSON.stringify(t))); }
  async loadToken() { const v = await this.db.get('oauth'); return v ? JSON.parse(await this.decryptIfNeeded(v)) : null; }
  async deleteToken() { await this.db.delete('oauth'); }
}
```

## Encryption

`encryptionKey` enables AES-256-GCM with a random salt and IV per write and an scrypt-derived key.
Use a long random secret from your secret manager. Changing it makes stored tokens unreadable: with
`LocalStorageStrategy`, `RemoteStorageStrategy` and Catalyst Cache, the next call throws `StorageError`.
To rotate the key, call `deleteToken()` and re-authorize, or seed the store again from the configured
`refreshToken`.
