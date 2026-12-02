---
'oauth-connector': minor
---

SDK hardening, typed errors, Zoho multi-DC support and AI-assistant docs.

**Fixes**

- Zoho token responses with HTTP 200 and an `{"error": ...}` body (e.g. a revoked refresh token) are now failures: a typed error is thrown, nothing is cached, and `onTokenError` fires. Previously `getAccessToken()` resolved `undefined`.
- Concurrent `getAccessToken()` / `refreshToken()` / background-sync calls now share a single refresh request (single-flight), protecting Zoho's 10-refreshes-per-10-minutes limit.
- `onTokenRefreshed` fires once per real refresh instead of on most cache hits; `onTokenError` also fires for background-sync failures.
- Requests have a real default timeout (15 s, `timeoutMs` option) and accept an `AbortSignal`; the timeout message no longer says `undefinedms`.
- Secrets (client_secret, refresh/access tokens, authorization codes, bearer tokens) are redacted from logs and errors, and raw response bodies are no longer logged.
- The background sync timer is `unref()`'d.
- Catalyst Cache: cache keys are URL-encoded, `deleteToken()` uses a real `DELETE`, failures are logged at WARN.
- ESM consumers now get `.d.mts` types (fixes "Masquerading as CJS"); `sideEffects: false`.

**Features**

- Typed error classes with stable codes: `OAuthConnectorError`, `InvalidGrantError`, `TokenRequestError`, `NoRefreshTokenError`, `TimeoutError`, `AbortError`, `NetworkError`, `HttpError`, `StorageError`, `ConfigError`, plus `isOAuthConnectorError()`.
- Zoho data centres: `dataCenter` option (`us`, `eu`, `in`, `au`, `jp`, `ca`, `sa`, `uk`, `ae`, `sg`), validated `accountsDomain`, `exchangeCodeForTokens(code, uri, { accountsServer })`, `ZohoOAuth.parseCallback()`, and `TokenData.apiDomain` / `accountsServer`.
- `CatalystCacheStorageStrategy` `expiryInHours` option (1-48, default 1).
- `getAccessTokenResult()` returns `{ accessToken, tokenData, refreshed }`.
- `CatalystIncomingMessage` and the new types are exported.
- `AGENTS.md`, `llms.txt` and a `docs/` API reference now ship in the npm package (`AGENTS.md` also at `dist/AGENTS.md`).

**Behaviour changes**

- `accountsDomain` must be a known Zoho accounts server (host or URL); otherwise `ConfigError`. Use `allowCustomAccountsDomain: true` for proxies/tests.
- `HttpClient` rejects non-2xx with `HttpError` (body on non-enumerable `.data`, not in the message).
- Errors thrown inside `onTokenRefreshed` are logged instead of failing the token call.

See `docs/migration.md`.
