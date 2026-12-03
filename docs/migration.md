# Migrating from 0.0.x to 0.1.0

0.1.0 is backward compatible for normal usage. Behaviour changes to be aware of:

| Area | Before | Now |
|---|---|---|
| Zoho error bodies | HTTP 200 + `{"error": ...}` was treated as success; `getAccessToken()` resolved `undefined` and cached it. | Throws `InvalidGrantError` / `TokenRequestError`; nothing is cached; `onTokenError` fires. |
| `onTokenRefreshed` | Fired on almost every `getAccessToken()` (heuristic: >25 min left). | Fires once per real refresh, including background refreshes. Errors thrown inside it are logged, not propagated. |
| `onTokenError` | Foreground only. | Also fires for background-sync failures. |
| Concurrency | Each concurrent call made its own refresh request. | One shared request (single-flight). |
| Timeouts | None configured. | 15 s default per request (`timeoutMs`, `0` disables). |
| Error classes | Plain `Error` with the response body in the message. | `OAuthConnectorError` subclasses with `code`; bodies are never in messages or logs. Still `instanceof Error`. |
| `HttpClient` errors | `Error("HTTP 500: ... - <body>")`; unparseable JSON rejected. | `HttpError` (`.status`, non-enumerable `.data`); unparseable JSON returns the raw string. |
| Zoho `accountsDomain` | Any string, `https://` prepended. | Must be a known Zoho accounts server (host or URL); otherwise `ConfigError`. Escape hatch: `allowCustomAccountsDomain: true`. |
| Catalyst delete | Wrote an empty string. | Real `DELETE`. |
| Catalyst errors | Logged at DEBUG; a failed or undecryptable read returned "no token". | Failed saves are logged at WARN and not thrown. Failed reads throw `StorageError`, so no refresh happens. |
| Catalyst entry written with another `encryptionKey` | Treated as empty; a refresh replaced it. | Reads throw `StorageError` until you call `deleteToken()` or the entry expires (`expiryInHours`). Clear the key when you change `encryptionKey`. |
| Unreadable stored token (file/remote) | Raw `Error` (e.g. "Decryption failed"). | `StorageError` (`STORAGE_ERROR`), with the original error on `cause`. |
| Zoho multi-DC refresh | Refreshes went to the configured domain, or to whichever DC the last `exchangeCodeForTokens` used on that instance. | Refreshes go to `tokenData.accountsServer`. `exchangeCodeForTokens` no longer changes the `ZohoOAuth` instance. |
| Token file permissions | Default umask (often `0644`). | `0600`. Existing files are tightened on the next save. |
| Error logging | A failed refresh was logged at ERROR up to three times. | Logged once by `Connector`; inner layers log at DEBUG. |
| `exchangeCodeForTokens` failure | `onTokenError` not called. | `onTokenError` called. |
| Zoho `exchangeCodeForTokens(code, '')` | Sent `redirect_uri=`. | Leaves `redirect_uri` out, which is what Zoho Self Clients need. |
| Background sync timer | Kept the process alive. | `unref()`'d. |
| ESM types | `import` resolved to CJS `.d.ts`. | `import` → `.d.mts`, `require` → `.d.ts`. |

New (additive): `dataCenter`, `ZohoOAuth.parseCallback`, `exchangeCodeForTokens(..., { accountsServer })`,
`getAccessTokenResult()`, `AbortSignal` support, `TokenData.apiDomain` / `accountsServer`,
`CatalystCacheStorageConfig.expiryInHours`, `CatalystIncomingMessage` export, Zoho helpers, error classes, `redact`,
`ConnectorOptions.onTokenRefreshed` / `onTokenError` / `onFetchingAccessToken` / `logger`, `RemoteStorageConfig.onDelete`,
`LoggerLike`, and an optional third `current` argument to `OAuthService.refreshAccessToken`.

Removed: the undocumented `setInstanceId` hook on strategies (no built-in strategy implemented it). `instanceId` still prefixes log lines.

