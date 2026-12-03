# API reference

All exports come from the package root: `import { ... } from 'oauth-connector'`.

## `Connector`

```ts
new Connector(oauthService: OAuthService, storageStrategy?: StorageStrategy, options?: ConnectorOptions)
```

### `ConnectorOptions`

| Option | Type | Default | Description |
|---|---|---|---|
| `graceExpiryTimeInSecs` | `number` | `0` | Refresh when `expiresAt - grace` is reached. `60` is a good value. |
| `backgroundSyncIntervalInSecs` | `number` | off | Check/refresh the token on an interval (unref'd timer). Long-running servers only. |
| `onTokenRefreshed` | `OnTokenRefreshedCallback` | | Same as assigning the property (see Callbacks). |
| `onTokenError` | `OnTokenErrorCallback` | | Same as assigning the property. |
| `onFetchingAccessToken` | `OnFetchingAccessTokenCallback` | | Same as assigning the property. |
| `logger` | `LoggerLike` | `console` | Where log lines go: anything with `debug`/`info`/`warn`/`error` (pino, winston...). Lines are redacted first. Also used by the service and strategy unless they were built with their own `Logger`. A service shared by several connectors keeps the first connector's logger. |
| `debug` | `boolean` | `false` | Debug logging from the connector, its service and its strategy (secrets are always redacted). |
| `instanceId` | `string` | | Prefix for log lines. |

### Methods

| Method | Returns | Description |
|---|---|---|
| `getAccessToken(options?)` | `Promise<string>` | Valid access token; refreshes when expired. Concurrent calls share one refresh. |
| `getAccessTokenResult(options?)` | `Promise<AccessTokenResult>` | `{ accessToken, tokenData, refreshed }`. |
| `refreshToken(options?)` | `Promise<TokenData>` | Force a refresh (joins an in-flight one). |
| `getTokenData()` | `Promise<TokenData \| null>` | Cached or stored token data. |
| `getAuthorizationUrl(redirectUri, scopes?)` | `string` | Provider consent URL (`access_type=offline`, `prompt=consent`). |
| `exchangeCodeForTokens(code, redirectUri, options?)` | `Promise<TokenData>` | Exchange the authorization code, save to storage and cache. `options: ExchangeCodeOptions`. |
| `deleteToken()` | `Promise<void>` | Delete from storage and clear the cache. |
| `startBackgroundSync()` / `stopBackgroundSync()` | `void` | Control background sync. |
| `destroy()` | `void` | Stop background sync and clear the cache. |

`options` for token calls is `TokenRequestOptions`: `{ signal?: AbortSignal }`. Aborting rejects that
call with `AbortError`; a refresh shared with other callers keeps running (bounded by the timeout).

### Callbacks

Pass them in `ConnectorOptions`, or assign the properties at any time:

| Property | Signature | Fires |
|---|---|---|
| `onFetchingAccessToken` | `() => void \| Promise<void>` | At the start of `getAccessToken*()` / `refreshToken()`. |
| `onTokenRefreshed` | `(token: TokenData) => void \| Promise<void>` | Once per real refresh (foreground, manual, or background). Errors thrown here are logged, not propagated. |
| `onTokenError` | `(error: Error) => void \| Promise<void>` | When `getAccessToken*()`, `refreshToken()` or `exchangeCodeForTokens()` fails, and when a background refresh fails. |

## OAuth services

### `ZohoOAuth`

```ts
new ZohoOAuth(config: ZohoOauthConfig, logger?: Logger)
```

| Field | Type | Description |
|---|---|---|
| `clientId`, `clientSecret` | `string` | From the Zoho API console. |
| `dataCenter` | `ZohoDataCenter` | `'us' \| 'eu' \| 'in' \| 'au' \| 'jp' \| 'ca' \| 'sa' \| 'uk' \| 'ae' \| 'sg'`. |
| `accountsDomain` | `string` | Host or URL of a Zoho accounts server (validated). One of `dataCenter`/`accountsDomain` is required. |
| `refreshToken` | `string?` | Fallback refresh token when storage has none. |
| `timeoutMs` | `number?` | Token request timeout (default 15000, `0` disables). |
| `allowCustomAccountsDomain` | `boolean?` | Skip domain validation (tests/proxies). |

Extra members: `ZohoOAuth.parseCallback(urlOrQuery)` (static) and `getTokenUrl()` (the configured token endpoint).
A token with `accountsServer` (set by `exchangeCodeForTokens(..., { accountsServer })`) is always refreshed at
that data centre, so one `ZohoOAuth` instance can serve users from every DC.
Default scope for `getAuthorizationUrl` is `['ZohoCRM.modules.ALL']`; scopes are comma-joined.

### `GoogleOAuth` and `OAuth` (generic)

```ts
new GoogleOAuth(config: ConnectorConfig, logger?: Logger)
new OAuth(config: ConnectorConfig, logger?: Logger)
```

`ConnectorConfig`: `{ clientId, clientSecret, authUrl, refreshUrl, refreshToken?, timeoutMs? }`.
`refreshUrl` is the token endpoint (used for both refresh and code exchange).
Google default scopes: `['openid', 'email', 'profile']` (space-joined).

### `OAuthService` (abstract, for custom providers)

```ts
abstract refreshAccessToken(refreshToken: string, control?: RequestControlOptions, current?: TokenData | null): Promise<TokenData>;
// `current` is the token being refreshed (from storage/cache), e.g. to read provider-specific fields
abstract getAuthorizationUrl(redirectUri: string, scopes?: string[]): string;
abstract exchangeCodeForTokens(code: string, redirectUri: string, control?: RequestControlOptions): Promise<TokenData>;
protected makeTokenRequest(url, params, control?): Promise<OAuthTokenResponse>; // throws typed errors
protected convertToTokenData(response): TokenData;
getRefreshToken(): string | undefined;
```

`toTokenError(body, status?)` maps a token-endpoint error body to a typed error.

## Storage strategies

See [storage.md](./storage.md).

| Class | Config |
|---|---|
| `LocalStorageStrategy` | `{ filePath: string; encryptionKey?: string }` |
| `RemoteStorageStrategy` | `{ onUpload(data: TokenData): Promise<void>; onDownload(): Promise<TokenData \| null>; onDelete?(): Promise<void>; encryptionKey?: string }` |
| `CatalystCacheStorageStrategy` | `{ httpReq: CatalystIncomingMessage; key: string; encryptionKey?: string; expiryInHours?: number }` |
| `StorageStrategy` (abstract) | `saveToken`, `loadToken`, `deleteToken`; helpers `encryptIfNeeded`, `decryptIfNeeded` |

## Zoho helpers

| Export | Description |
|---|---|
| `ZOHO_ACCOUNTS_DOMAINS` | `Record<ZohoDataCenter, string>` of accounts hosts. |
| `getZohoAccountsDomain(dc)` | Host for a DC code; throws `ConfigError` for unknown codes. |
| `isZohoAccountsDomain(hostOrUrl)` | Allow-list check. |
| `resolveZohoAccountsUrl(hostOrUrl, allowCustom?)` | Normalise to `https://host`; throws `ConfigError` if not allowed. |
| `parseZohoCallback(urlOrQuery)` | `{ code, state, error, location, accountsServer }`. |

## Types

```ts
interface TokenData {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;        // epoch ms
  tokenType?: string;
  scope?: string;
  apiDomain?: string;       // Zoho api_domain
  accountsServer?: string;  // Zoho accounts server that issued the token
}

interface AccessTokenResult { accessToken: string; tokenData: TokenData; refreshed: boolean }
interface TokenRequestOptions { signal?: AbortSignal }
interface ExchangeCodeOptions extends TokenRequestOptions { accountsServer?: string }
```

Also exported: `BaseOAuthConfig`, `ZohoOauthConfig`, `ZohoDataCenter`, `ConnectorConfig`,
`RemoteStorageConfig`, `LocalStorageConfig`, `CatalystCacheStorageConfig`, `CatalystIncomingMessage`,
`ConnectorOptions`, `OAuthTokenResponse`, callback types, `TokenManagerHooks`, `ZohoCallbackParams`,
`OAuthErrorCode`, `HttpClientOptions`, `HttpClientResponse`, `RequestControlOptions`.

## Utilities (advanced)

| Export | Description |
|---|---|
| `TokenManager` | The refresh engine used by `Connector`. Prefer `Connector`. |
| `HttpClient` | Zero-dependency HTTP client with timeout (`DEFAULT_TIMEOUT_MS` = 15000) and AbortSignal; rejects non-2xx with `HttpError`. |
| `Logger`, `LogLevel` | Levelled logger with redaction: `new Logger(level?, prefix?, sink?: LoggerLike)`. |
| `LoggerLike` (type) | `{ debug, info, warn, error }`, e.g. `console` or pino. |
| `EncryptionService` | AES-256-GCM with scrypt key derivation. |
| `redact(str)` | Mask `client_secret`, `refresh_token`, `access_token`, `code`, bearer tokens. |

## Errors

See [errors.md](./errors.md).
