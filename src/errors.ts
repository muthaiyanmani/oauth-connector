/**
 * Stable error codes thrown by oauth-connector.
 *
 * Match on `error.code` (or `instanceof`) instead of parsing messages.
 */
export type OAuthErrorCode =
  | 'INVALID_GRANT' // refresh token / authorization code is invalid, expired, used or revoked
  | 'INVALID_CLIENT' // client_id / client_secret rejected
  | 'RATE_LIMITED' // provider throttled the token request (e.g. Zoho "Access Denied")
  | 'TOKEN_REQUEST_FAILED' // any other provider error or malformed token response
  | 'NO_REFRESH_TOKEN' // nothing to refresh with: re-run the authorization flow
  | 'HTTP_ERROR' // non-2xx HTTP response from a non-token endpoint
  | 'NETWORK_ERROR' // socket / DNS / connection failure
  | 'TIMEOUT' // request exceeded the configured timeout
  | 'ABORTED' // caller's AbortSignal fired
  | 'STORAGE_ERROR' // a storage strategy failed to read or write
  | 'INVALID_CONFIG'; // bad configuration (e.g. unknown Zoho accounts domain)

export interface OAuthConnectorErrorOptions {
  cause?: unknown;
  status?: number;
  retryable?: boolean;
  providerError?: string;
  providerErrorDescription?: string;
}

/**
 * Base class for every error thrown by oauth-connector.
 * Extends `Error`, so existing `catch (e: Error)` code keeps working.
 */
export class OAuthConnectorError extends Error {
  readonly code: OAuthErrorCode;
  /** HTTP status code, when the error came from an HTTP response */
  readonly status?: number;
  /** Whether retrying the same request later may succeed */
  readonly retryable: boolean;
  /** Provider `error` field (e.g. `invalid_code`), when present */
  readonly providerError?: string;
  /** Provider `error_description` field, when present */
  readonly providerErrorDescription?: string;
  readonly cause?: unknown;

  constructor(code: OAuthErrorCode, message: string, options: OAuthConnectorErrorOptions = {}) {
    super(message);
    this.name = 'OAuthConnectorError';
    this.code = code;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.providerError = options.providerError;
    this.providerErrorDescription = options.providerErrorDescription;
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** The token endpoint returned an error (including Zoho's HTTP 200 + `{ "error": ... }`). */
export class TokenRequestError extends OAuthConnectorError {
  constructor(
    message: string,
    options: OAuthConnectorErrorOptions & {
      code?: Extract<OAuthErrorCode, 'TOKEN_REQUEST_FAILED' | 'INVALID_CLIENT' | 'RATE_LIMITED'>;
    } = {}
  ) {
    super(options.code ?? 'TOKEN_REQUEST_FAILED', message, options);
    this.name = 'TokenRequestError';
  }
}

/** The refresh token or authorization code is invalid, expired, already used, or revoked. */
export class InvalidGrantError extends OAuthConnectorError {
  constructor(message: string, options: OAuthConnectorErrorOptions = {}) {
    super('INVALID_GRANT', message, { ...options, retryable: false });
    this.name = 'InvalidGrantError';
  }
}

/** No refresh token is available in storage or config. */
export class NoRefreshTokenError extends OAuthConnectorError {
  constructor(message = 'No refresh token available. Please re-authenticate.') {
    super('NO_REFRESH_TOKEN', message);
    this.name = 'NoRefreshTokenError';
  }
}

/** A non-2xx HTTP response. The (possibly sensitive) body is kept off the message. */
export class HttpError extends OAuthConnectorError {
  /** Parsed response body. Not included in `message`; may contain sensitive data. */
  readonly data?: unknown;

  constructor(status: number, statusMessage: string, data?: unknown) {
    super('HTTP_ERROR', `HTTP ${status}: ${statusMessage}`, {
      status,
      retryable: status === 429 || status >= 500,
    });
    this.name = 'HttpError';
    Object.defineProperty(this, 'data', { value: data, enumerable: false });
  }
}

/** A connection-level failure (DNS, reset, refused...). */
export class NetworkError extends OAuthConnectorError {
  constructor(message: string, cause?: unknown) {
    super('NETWORK_ERROR', message, { cause, retryable: true });
    this.name = 'NetworkError';
  }
}

/** The request took longer than the configured timeout. */
export class TimeoutError extends OAuthConnectorError {
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super('TIMEOUT', `Request timed out after ${timeoutMs}ms`, { retryable: true });
    this.name = 'TimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

/** The caller's AbortSignal fired. */
export class AbortError extends OAuthConnectorError {
  constructor(reason?: unknown) {
    super('ABORTED', 'The operation was aborted', { cause: reason });
    this.name = 'AbortError';
  }
}

/** A storage strategy failed. */
export class StorageError extends OAuthConnectorError {
  constructor(message: string, cause?: unknown) {
    super('STORAGE_ERROR', message, { cause });
    this.name = 'StorageError';
  }
}

/** Invalid configuration, e.g. an accounts domain that is not a known Zoho data centre. */
export class ConfigError extends OAuthConnectorError {
  constructor(message: string) {
    super('INVALID_CONFIG', message);
    this.name = 'ConfigError';
  }
}

/** Type guard for oauth-connector errors. */
export function isOAuthConnectorError(error: unknown): error is OAuthConnectorError {
  return error instanceof OAuthConnectorError;
}
