# Errors

Every error thrown by oauth-connector is an `OAuthConnectorError` (which extends `Error`).

```ts
class OAuthConnectorError extends Error {
  code: OAuthErrorCode;
  retryable: boolean;
  status?: number;                    // HTTP status, when relevant
  providerError?: string;             // e.g. "invalid_code"
  providerErrorDescription?: string;  // redacted
  cause?: unknown;
}
```

| Code | Class | When | Retryable |
|---|---|---|---|
| `INVALID_GRANT` | `InvalidGrantError` | `invalid_grant`, `invalid_code`, `invalid_token`: refresh token or code invalid, expired, used, or revoked. Includes Zoho's HTTP 200 + `{"error":"invalid_code"}`. | no |
| `INVALID_CLIENT` | `TokenRequestError` | `invalid_client`, `invalid_client_secret`, `unauthorized_client`. | no |
| `RATE_LIMITED` | `TokenRequestError` | HTTP 429, or Zoho `"error": "Access Denied"` (10 refreshes / 10 min). | yes |
| `TOKEN_REQUEST_FAILED` | `TokenRequestError` | Any other error body, non-2xx, or a 2xx without `access_token`. | 5xx only |
| `NO_REFRESH_TOKEN` | `NoRefreshTokenError` | No refresh token in storage or config. | no |
| `HTTP_ERROR` | `HttpError` | Non-2xx from `HttpClient` (non-token endpoints). Raw body on non-enumerable `.data`. | 429/5xx |
| `NETWORK_ERROR` | `NetworkError` | Connection failures. | yes |
| `TIMEOUT` | `TimeoutError` | Exceeded `timeoutMs` (default 15000). Has `.timeoutMs`. | yes |
| `ABORTED` | `AbortError` | The caller's `AbortSignal` fired. | no |
| `STORAGE_ERROR` | `StorageError` | A stored token could not be read: the Catalyst cache failed, or the token could not be decrypted or parsed (wrong `encryptionKey`?). The SDK does not refresh in this case, so an outage can't use up the provider's refresh limit. | after fixing the store |
| `INVALID_CONFIG` | `ConfigError` | Unknown Zoho domain/DC, invalid `expiryInHours`, missing Zoho domain. | no |

## Handling

```ts
import { isOAuthConnectorError, InvalidGrantError } from 'oauth-connector';

try {
  const token = await connector.getAccessToken();
} catch (error) {
  if (error instanceof InvalidGrantError) {
    // revoked / expired: mark the integration disconnected and ask the user to reconnect
  } else if (isOAuthConnectorError(error) && error.retryable) {
    // TIMEOUT, NETWORK_ERROR, RATE_LIMITED, 5xx: retry later with backoff
  } else {
    throw error;
  }
}
```

## Guarantees

- Error messages and logs never contain the client secret, tokens, authorization codes, or raw
  response bodies.
- A failed refresh is never cached; the next call tries again.
- `onTokenError` receives the same error instance that is thrown.
