import { IncomingMessage } from 'http';
import type { LoggerLike } from './utils/logger';
/**
 * Base OAuth configuration (shared fields)
 */
export interface BaseOAuthConfig {
  clientId: string; // OAuth Client ID
  clientSecret: string; // OAuth Client Secret
  refreshToken?: string; // Initial refresh token (optional)
  timeoutMs?: number; // Token request timeout in ms (default 15000, 0 disables)
}

/**
 * Zoho-specific OAuth configuration
 */
export interface ZohoOauthConfig {
  clientId: string; // OAuth Client ID
  clientSecret: string; // OAuth Client Secret
  /**
   * Zoho accounts server, e.g. "accounts.zoho.com", "accounts.zoho.in" or "https://accounts.zoho.eu".
   * Must be a known Zoho data centre unless `allowCustomAccountsDomain` is set.
   * Either `accountsDomain` or `dataCenter` is required.
   */
  accountsDomain?: string;
  /** Zoho data centre shorthand, e.g. "us", "in", "eu". Alternative to `accountsDomain`. */
  dataCenter?: ZohoDataCenter;
  refreshToken?: string; // Initial refresh token (optional)
  timeoutMs?: number; // Token request timeout in ms (default 15000, 0 disables)
  /**
   * Skip the Zoho domain allow-list (for tests, proxies or new data centres).
   * Allows a full URL including scheme, e.g. "http://127.0.0.1:8080".
   */
  allowCustomAccountsDomain?: boolean;
  // URLs are built internally: https://${accountsDomain}/oauth/v2/auth and https://${accountsDomain}/oauth/v2/token
}

/**
 * Zoho data centre codes, as returned in the `location` query parameter of the OAuth redirect.
 * See https://www.zoho.com/developer/oauth/multi-dc-support.html
 */
export type ZohoDataCenter = 'us' | 'eu' | 'in' | 'au' | 'jp' | 'ca' | 'sa' | 'uk' | 'ae' | 'sg';

/**
 * Generic OAuth connector configuration (for Google and others)
 */
export interface ConnectorConfig extends BaseOAuthConfig {
  authUrl: string; // OAuth authorization URL
  refreshUrl: string; // Token refresh URL
}

/**
 * Token data structure
 */
export interface TokenData {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number; // timestamp in milliseconds
  tokenType?: string;
  scope?: string;
  apiDomain?: string; // Zoho: API domain for this user's data centre (e.g. https://www.zohoapis.in)
  accountsServer?: string; // Zoho: accounts server the token was issued by (e.g. https://accounts.zoho.in)
}

/**
 * Remote storage strategy configuration
 */
export interface RemoteStorageConfig {
  onUpload: (data: TokenData) => Promise<void>;
  onDownload: () => Promise<TokenData | null>;
  /**
   * Remove the stored token (called by `connector.deleteToken()`).
   * If omitted, `onUpload(null)` is called instead, so `onUpload` must handle `null`.
   */
  onDelete?: () => Promise<void>;
  encryptionKey?: string;
}

/**
 * Local storage strategy configuration
 */
export interface LocalStorageConfig {
  filePath: string;
  encryptionKey?: string;
}

/**
 * Extended IncomingMessage with Catalyst-specific headers
 */
export interface CatalystIncomingMessage extends IncomingMessage {
  catalystHeaders?: Record<string, string | string[] | undefined>;
}

/**
 * Catalyst Cache storage strategy configuration
 */
export interface CatalystCacheStorageConfig {
  httpReq: CatalystIncomingMessage; // Node.js HTTP request object with Catalyst headers
  key: string; // Cache key for storing the token
  encryptionKey?: string;
  expiryInHours?: number; // Cache entry expiry in hours (1-48, default 1)
}

/**
 * Connector options
 */
export interface ConnectorOptions {
  instanceId?: string; // Shown as a prefix in log lines
  backgroundSyncIntervalInSecs?: number; // seconds - if provided, background sync is enabled automatically
  graceExpiryTimeInSecs?: number; // seconds - refresh token when expiresAt - graceExpiryTimeInSecs is reached
  debug?: boolean;
  /**
   * Where log lines go (default `console`). Lines are redacted before they reach it.
   * Also used by the OAuth service and storage strategy unless they were given their own logger.
   */
  logger?: LoggerLike;
  /** Same as assigning `connector.onFetchingAccessToken`. */
  onFetchingAccessToken?: OnFetchingAccessTokenCallback;
  /** Same as assigning `connector.onTokenRefreshed`. */
  onTokenRefreshed?: OnTokenRefreshedCallback;
  /** Same as assigning `connector.onTokenError`. */
  onTokenError?: OnTokenErrorCallback;
}

/**
 * OAuth token response
 */
export interface OAuthTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number; // seconds
  token_type?: string;
  scope?: string;
  api_domain?: string;
  error?: string;
  error_description?: string;
}

/**
 * Per-call options for token operations
 */
export interface TokenRequestOptions {
  /**
   * Stop waiting for the token when this signal fires (rejects with `AbortError`).
   * A refresh shared with other callers keeps running for them and is still bounded by the timeout.
   */
  signal?: AbortSignal;
}

/**
 * Options for exchanging an authorization code
 */
export interface ExchangeCodeOptions extends TokenRequestOptions {
  /**
   * Zoho: the `accounts-server` query parameter from the OAuth redirect.
   * The token exchange (and later refreshes) are sent to this data centre.
   */
  accountsServer?: string;
}

/**
 * Callback function types
 */
export type OnFetchingAccessTokenCallback = () => void | Promise<void>;
export type OnTokenRefreshedCallback = (token: TokenData) => void | Promise<void>;
export type OnTokenErrorCallback = (error: Error) => void | Promise<void>;
