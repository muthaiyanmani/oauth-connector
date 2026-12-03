# oauth-connector

## 0.1.1

### Patch Changes

- cb09549: Docs: README usage walkthrough (generic OAuth, storage strategies, Zoho, Zoho with storage, Catalyst Cache) and simpler quick-start snippets in AGENTS.md and docs/getting-started.md.

## 0.1.0

### Minor Changes

- 43aef6a: SDK hardening, typed errors, Zoho multi-DC support and AI-assistant docs.

  **Fixes**
  - Zoho token responses with HTTP 200 and an `{"error": ...}` body (e.g. a revoked refresh token) are now failures: a typed error is thrown, nothing is cached, and `onTokenError` fires. Previously `getAccessToken()` resolved `undefined`.
  - Concurrent `getAccessToken()` / `refreshToken()` / background-sync calls now share a single refresh request (single-flight), protecting Zoho's 10-refreshes-per-10-minutes limit.
  - `onTokenRefreshed` fires once per real refresh instead of on most cache hits; `onTokenError` also fires for background-sync failures.
  - Requests have a real default timeout (15 s, `timeoutMs` option) and accept an `AbortSignal`; the timeout message no longer says `undefinedms`.
  - Secrets (client_secret, refresh/access tokens, authorization codes, bearer tokens) are redacted from logs and errors, and raw response bodies are no longer logged.
  - The background sync timer is `unref()`'d.
  - Catalyst Cache: cache keys are URL-encoded and `deleteToken()` uses a real `DELETE`. Failed saves are logged at WARN. Failed or undecryptable reads throw `StorageError` instead of looking like an empty cache, which would refresh on every request.
  - Zoho multi-DC: refreshes go to the data centre that issued the token (`tokenData.accountsServer`), including after a restart. `exchangeCodeForTokens` no longer repoints a shared `ZohoOAuth` instance.
  - `LocalStorageStrategy` writes the token file with `0600` permissions.
  - Unreadable stored tokens (wrong `encryptionKey`, store failure) raise `StorageError` from every built-in strategy.
  - A failed token call is logged once, not once per layer. `exchangeCodeForTokens` failures now fire `onTokenError`.
  - `debug: true` now also enables debug logs from the OAuth service and storage strategy.
  - ESM consumers now get `.d.mts` types (fixes "Masquerading as CJS"); `sideEffects: false`.

  **Features**
  - Typed error classes with stable codes: `OAuthConnectorError`, `InvalidGrantError`, `TokenRequestError`, `NoRefreshTokenError`, `TimeoutError`, `AbortError`, `NetworkError`, `HttpError`, `StorageError`, `ConfigError`, plus `isOAuthConnectorError()`.
  - Zoho data centres: `dataCenter` option (`us`, `eu`, `in`, `au`, `jp`, `ca`, `sa`, `uk`, `ae`, `sg`), validated `accountsDomain`, `exchangeCodeForTokens(code, uri, { accountsServer })`, `ZohoOAuth.parseCallback()`, and `TokenData.apiDomain` / `accountsServer`.
  - `CatalystCacheStorageStrategy` `expiryInHours` option (1-48, default 1).
  - `getAccessTokenResult()` returns `{ accessToken, tokenData, refreshed }`.
  - `ConnectorOptions` accepts `onTokenRefreshed`, `onTokenError`, `onFetchingAccessToken` and `logger` (any console-like logger, such as pino; output is redacted).
  - `RemoteStorageStrategy` accepts an optional `onDelete` callback.
  - New `docs/getting-started.md`: how to get the first refresh token (Zoho Self Client or the authorization-code flow), make the first API call, and handle errors.
  - `CatalystIncomingMessage` and the new types are exported.
  - `AGENTS.md`, `llms.txt` and a `docs/` API reference now ship in the npm package (`AGENTS.md` also at `dist/AGENTS.md`).

  **Behaviour changes**
  - `accountsDomain` must be a known Zoho accounts server (host or URL); otherwise `ConfigError`. Use `allowCustomAccountsDomain: true` for proxies/tests.
  - `HttpClient` rejects non-2xx with `HttpError` (body on non-enumerable `.data`, not in the message).
  - Errors thrown inside `onTokenRefreshed` are logged instead of failing the token call.

  See `docs/migration.md`.

## 0.0.9

### Patch Changes

- Fix CatalystCacheStorageStrategy when used outside of the Catalyst runtime.

## 0.0.1 – 0.0.7

Initial releases: `Connector`, Zoho/Google/generic OAuth services, local, remote and Catalyst Cache
storage strategies, AES-256-GCM encryption, background sync.
