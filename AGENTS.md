# AGENTS.md: oauth-connector

> Guide for AI coding assistants (Cursor, Copilot, Claude Code, Codex, etc.) working in a project
> that depends on `oauth-connector`. This file ships inside the npm package at
> `node_modules/oauth-connector/AGENTS.md` and `node_modules/oauth-connector/dist/AGENTS.md`.
> Full reference: `node_modules/oauth-connector/docs/`.

## What it is

`oauth-connector` is a small, zero-dependency Node.js (>= 18) library that **gets you a valid OAuth 2.0
access token and keeps it fresh**. You give it an OAuth provider (Zoho, Google, or any standard
OAuth 2.0 server) and, optionally, a storage strategy. It then:

- returns a cached access token, refreshing it with the refresh token when it expires
  (or `graceExpiryTimeInSecs` before it expires);
- shares **one** refresh request between concurrent callers (single-flight);
- persists tokens through a storage strategy (memory, local file, any remote store, or Zoho Catalyst Cache),
  optionally AES-256-GCM encrypted;
- throws **typed errors with stable codes** (`INVALID_GRANT`, `TIMEOUT`, ...);
- knows Zoho's data centres and the `accounts-server` multi-DC flow.

It ships ESM + CJS builds and TypeScript types.

## When to use it / when not to

Use it when server-side code needs to **call an API with a stored refresh token** (Zoho CRM/Books/Desk/Catalyst
APIs, Google APIs, other OAuth 2.0 APIs) and you want refresh, caching and persistence handled.

Do not use it for:
- browser / frontend code (it uses Node's `http`, `https`, `fs`, `crypto`);
- user login / sessions ("Sign in with Google" for your app): use an auth library (Auth.js, Passport, etc.);
- client-credentials or service-account JWT flows (not implemented).

## Install

```bash
npm install oauth-connector
```

```ts
import { Connector, ZohoOAuth } from 'oauth-connector';       // ESM / TypeScript
const { Connector, ZohoOAuth } = require('oauth-connector');  // CommonJS
```

## Core model

```
Connector(oauthService, storageStrategy?, options?)
  ├─ oauthService:     ZohoOAuth | GoogleOAuth | OAuth (generic) | your subclass of OAuthService
  ├─ storageStrategy:  undefined (memory only) | LocalStorageStrategy | RemoteStorageStrategy
  │                    | CatalystCacheStorageStrategy | your subclass of StorageStrategy
  └─ options:          { graceExpiryTimeInSecs?, backgroundSyncIntervalInSecs?, onTokenRefreshed?,
                         onTokenError?, onFetchingAccessToken?, logger?, debug?, instanceId? }

await connector.getAccessToken({ signal? })        -> string
await connector.getAccessTokenResult({ signal? })  -> { accessToken, tokenData, refreshed }
await connector.refreshToken({ signal? })          -> TokenData (force refresh)
await connector.exchangeCodeForTokens(code, redirectUri, { accountsServer?, signal? }) -> TokenData
connector.getAuthorizationUrl(redirectUri, scopes?) -> string
await connector.getTokenData() / deleteToken()
connector.onTokenRefreshed / onTokenError / onFetchingAccessToken   (also assignable after construction)
connector.destroy()                                 (stops background sync, clears cache)
```

**Create one `Connector` per credential set and reuse it** (module scope / singleton). Creating a new
Connector per request throws away the in-memory cache and single-flight protection.

## Quickstart per strategy

### 1. Memory only (simplest; token lost on restart)

```ts
import { Connector, ZohoOAuth } from 'oauth-connector';

const connector = new Connector(
  new ZohoOAuth({
    clientId: process.env.ZOHO_CLIENT_ID!,
    clientSecret: process.env.ZOHO_CLIENT_SECRET!,
    dataCenter: 'in',                         // or accountsDomain: 'accounts.zoho.in'
    refreshToken: process.env.ZOHO_REFRESH_TOKEN!,
  }),
  undefined,
  { graceExpiryTimeInSecs: 60 }
);

const token = await connector.getAccessToken();
await fetch('https://www.zohoapis.in/crm/v8/Leads', {
  headers: { Authorization: `Zoho-oauthtoken ${token}` },
});
```

### 2. Local file (single long-running server, CLI, scripts)

```ts
import { Connector, LocalStorageStrategy, ZohoOAuth } from 'oauth-connector';

const storage = new LocalStorageStrategy({
  filePath: './.tokens/zoho.json',             // add to .gitignore
  encryptionKey: process.env.TOKEN_ENCRYPTION_KEY, // optional, recommended
});
const connector = new Connector(new ZohoOAuth({ /* ... */ dataCenter: 'us' }), storage);
```

### 3. Remote store (Redis, S3, DB, KV...: anything with get/set)

```ts
import { Connector, RemoteStorageStrategy, GoogleOAuth, type TokenData } from 'oauth-connector';

const storage = new RemoteStorageStrategy({
  onUpload: async (data: TokenData) => {
    await redis.set('oauth:google', JSON.stringify(data));
  },
  onDownload: async () => {
    const raw = await redis.get('oauth:google'); // throw on store failure; null only when nothing is stored
    return raw ? (JSON.parse(raw) as TokenData) : null;
  },
  onDelete: async () => {
    await redis.del('oauth:google'); // optional; without it deleteToken() calls onUpload(null)
  },
  encryptionKey: process.env.TOKEN_ENCRYPTION_KEY, // stored value becomes { _encrypted, _data }
});

const connector = new Connector(
  new GoogleOAuth({
    clientId: process.env.GOOGLE_CLIENT_ID!,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    refreshUrl: 'https://oauth2.googleapis.com/token',
    refreshToken: process.env.GOOGLE_REFRESH_TOKEN,
  }),
  storage
);
```

### 4. Zoho Catalyst Cache (Catalyst Functions / AppSail only)

```ts
import { Connector, CatalystCacheStorageStrategy, ZohoOAuth } from 'oauth-connector';

const zohoService = new ZohoOAuth({ /* ... */ dataCenter: 'in' }); // once, module scope

app.get('/api/leads', async (req, res) => {
  const storage = new CatalystCacheStorageStrategy({
    httpReq: req,              // the incoming Catalyst request (carries x-zc-* headers)
    key: 'zoho-crm-token',     // cache key (URL-encoded for you)
    expiryInHours: 1,          // 1..48, default 1
    encryptionKey: process.env.TOKEN_ENCRYPTION_KEY,
  });
  const connector = new Connector(zohoService, storage); // per request: the strategy needs req
  const token = await connector.getAccessToken();
  // ...call Zoho with `Zoho-oauthtoken ${token}`; never send the token to the client
});
```

Outside the Catalyst runtime (missing `X_ZOHO_CATALYST_CONSOLE_URL`, `CATALYST_PROJECT_ID`, or the
`x-zc-user-cred-token` / `x-zc-project-key` headers) this strategy is a **silent no-op**: tokens live in
memory only. A failed save is logged at WARN. A failed read (cache error, or a wrong `encryptionKey`)
throws `StorageError` instead of refreshing on every request. Because the cache entry expires
(default 1 h), always also pass `refreshToken` in the ZohoOAuth config.

### 5. Generic OAuth 2.0 provider

```ts
import { Connector, OAuth } from 'oauth-connector';
const connector = new Connector(
  new OAuth({ clientId, clientSecret, authUrl, refreshUrl: tokenEndpointUrl, refreshToken })
);
```

## Zoho data centres

| `dataCenter` | Accounts server |
|---|---|
| `us` | `accounts.zoho.com` |
| `eu` | `accounts.zoho.eu` |
| `in` | `accounts.zoho.in` |
| `au` | `accounts.zoho.com.au` |
| `jp` | `accounts.zoho.jp` |
| `ca` | `accounts.zohocloud.ca` (**not** `accounts.zoho.ca`) |
| `sa` | `accounts.zoho.sa` |
| `uk` | `accounts.zoho.uk` |
| `ae` | `accounts.zoho.ae` |
| `sg` | `accounts.zoho.sg` |

- `accountsDomain` accepts a host (`accounts.zoho.in`) or URL (`https://accounts.zoho.in`) and is
  **validated against this list**; anything else throws `ConfigError` (`INVALID_CONFIG`).
  `allowCustomAccountsDomain: true` disables the check (tests/proxies only).
- **Multi-DC apps:** Zoho's redirect includes `location` and `accounts-server`. Exchange the code at
  the user's DC:

```ts
const { code, accountsServer, error } = ZohoOAuth.parseCallback(req.url);
if (error || !code) throw new Error(error ?? 'missing code');
const tokens = await connector.exchangeCodeForTokens(code, REDIRECT_URI, { accountsServer });
// tokens.accountsServer / tokens.apiDomain are stored with the token. Later refreshes (even after a
// restart, with a shared ZohoOAuth for every user) go to tokens.accountsServer. Call APIs on tokens.apiDomain.
```

- Zoho scopes are comma-separated (handled for you): `getAuthorizationUrl(uri, ['ZohoCRM.modules.ALL', 'ZohoCRM.users.READ'])`.
- Zoho limits: max **10 access-token refreshes per refresh token per 10 minutes** and 20 refresh tokens
  per user. Reuse one Connector so the cache and single-flight keep you under the limit.

## Errors

All errors extend `OAuthConnectorError` (which extends `Error`) and have `code`, `retryable`, and
(when from HTTP) `status`, `providerError`, `providerErrorDescription`.

| `code` | Class | Meaning | What to do |
|---|---|---|---|
| `INVALID_GRANT` | `InvalidGrantError` | Refresh token / code invalid, expired, used, or **revoked**. Zoho sends this as HTTP 200 + `{"error":"invalid_code"}`. | Re-run the authorization flow; do not retry. |
| `INVALID_CLIENT` | `TokenRequestError` | Client ID/secret rejected (or wrong DC secret). | Fix configuration. |
| `RATE_LIMITED` | `TokenRequestError` | Provider throttled (HTTP 429, Zoho "Access Denied"). | Back off; reuse cached tokens. |
| `TOKEN_REQUEST_FAILED` | `TokenRequestError` | Other provider error or malformed response. | Check `retryable`. |
| `NO_REFRESH_TOKEN` | `NoRefreshTokenError` | No refresh token in storage or config. | Authorize first / pass `refreshToken`. |
| `TIMEOUT` | `TimeoutError` | Request exceeded `timeoutMs` (default 15000). | Retry later. |
| `ABORTED` | `AbortError` | Your `AbortSignal` fired. | None. |
| `NETWORK_ERROR` | `NetworkError` | DNS / connection failure. | Retry with backoff. |
| `HTTP_ERROR` | `HttpError` | Non-2xx from a non-token endpoint (e.g. Catalyst cache). | Body is on non-enumerable `error.data`. |
| `STORAGE_ERROR` | `StorageError` | A stored token could not be read (Catalyst cache failure, or it can't be decrypted or parsed: wrong `encryptionKey`?). | Fix the store or key; the SDK doesn't refresh in this case. |
| `INVALID_CONFIG` | `ConfigError` | Bad config (unknown Zoho domain, bad `expiryInHours`). | Fix configuration. |

```ts
import { isOAuthConnectorError } from 'oauth-connector';
try {
  await connector.getAccessToken();
} catch (e) {
  if (isOAuthConnectorError(e) && e.code === 'INVALID_GRANT') {
    // ask the user to reconnect Zoho
  }
  throw e;
}
```

`onTokenError` fires for foreground failures (including `exchangeCodeForTokens`) **and** background-sync failures.
`onTokenRefreshed` fires **once per real refresh** (never on cache hits).

## Do

- Load `clientSecret`, `refreshToken` and `encryptionKey` from environment variables or a secret manager.
- Reuse one `Connector` per credential set; call `getAccessToken()` right before each API call.
- Set `graceExpiryTimeInSecs` (e.g. `60`) so tokens are refreshed shortly before they expire.
- Handle `INVALID_GRANT` by prompting re-authorization; branch on `error.code`, not `error.message`.
- Pass an `AbortSignal` from your request context when you need to stop waiting.
- Pass `logger` (pino, winston, console) in options to route SDK logs; `debug: true` covers the service and storage too.
- Start from `docs/getting-started.md` when the user has no refresh token yet.
- Persist `tokenData.accountsServer` / `tokenData.apiDomain` for Zoho multi-DC users.
- Use `encryptionKey` for any storage that leaves the process (file, Redis, S3, Catalyst cache).
- Call `connector.destroy()` on shutdown if you enabled `backgroundSyncIntervalInSecs`.

## Don't

- Don't log tokens or `TokenData`; the SDK's logger redacts secrets, your `console.log(token)` does not.
- Don't create a Connector per request (except Catalyst Cache, where the strategy needs `req`; the cache then provides persistence).
- Don't retry `INVALID_GRANT` / `INVALID_CLIENT` in a loop: Zoho will throttle you.
- Don't hard-code `accounts.zoho.ca` (wrong) or build Zoho URLs yourself; use `dataCenter`.
- Don't rely on background sync in serverless/Catalyst functions; the timer only runs while the
  instance is warm (it is `unref`'d and never keeps the process alive).
- Don't commit token files; add the `LocalStorageStrategy` path to `.gitignore`.
- Don't use this package in browser bundles.

## Common pitfalls

| Symptom | Cause / fix |
|---|---|
| `INVALID_GRANT` right after setup | Zoho grant codes expire in ~2 min and are single-use; regenerate and exchange immediately. Or the refresh token was revoked (password change, 21st refresh token, Connected Apps). |
| Self Client code exchange fails on the redirect URI | Self Clients have no redirect URI: call `exchangeCodeForTokens(code, '')` so `redirect_uri` is left out. |
| `INVALID_CONFIG: "..." is not a known Zoho accounts server` | Typo or unsupported DC; use `dataCenter`. Canada is `accounts.zohocloud.ca`. |
| `INVALID_CLIENT` for EU/IN users | Multi-DC app with per-DC secrets: use the secret for that DC. |
| `RATE_LIMITED` / "Access Denied" | More than 10 refreshes per 10 min: you are creating many Connectors or not persisting tokens. |
| Catalyst token never persists | Not running in Catalyst, or `httpReq` lacks `x-zc-*` headers: strategy is a no-op. |
| Process does not exit | Should not happen from this SDK (timers are unref'd); check your own handles. |
| Types wrong under `moduleResolution: node16` | Fixed in 0.1.0 (separate `.d.mts`/`.d.ts`). Upgrade. |

## Custom provider or storage

```ts
import { OAuthService, StorageStrategy, type TokenData } from 'oauth-connector';

class MyStore extends StorageStrategy {
  async saveToken(t: TokenData) { await db.put('token', await this.encryptIfNeeded(JSON.stringify(t))); }
  async loadToken() { const v = await db.get('token'); return v ? JSON.parse(await this.decryptIfNeeded(v)) : null; }
  async deleteToken() { await db.delete('token'); }
}
// new MyStore(process.env.TOKEN_ENCRYPTION_KEY)
```

For a custom provider, extend `OAuthService` and use the protected `makeTokenRequest(url, params, control)`:
it already throws typed errors for error bodies.

## Version notes

- **0.1.0**: typed errors, single-flight refresh, default 15 s timeout + AbortSignal, log redaction,
  Zoho DC validation + `accounts-server`, Catalyst `expiryInHours` + real delete, `onTokenRefreshed`
  fix, fixed ESM types. See `CHANGELOG.md` and `docs/migration.md`.
