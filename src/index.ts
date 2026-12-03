// Main exports
export { Connector } from './connector';

// Storage Strategies
export { StorageStrategy } from './strategies/storage-strategy';
export { LocalStorageStrategy } from './strategies/local-storage-strategy';
export { RemoteStorageStrategy } from './strategies/remote-storage-strategy';
export { CatalystCacheStorageStrategy } from './strategies/catalyst-cache-storage-strategy';

// OAuth Services
export { OAuthService, toTokenError } from './services/oauth-service';
export { ZohoOAuth } from './services/zoho-oauth';
export { GoogleOAuth } from './services/google-oauth';
export { OAuth } from './services/oauth';

// Zoho data centres
export {
  ZOHO_ACCOUNTS_DOMAINS,
  getZohoAccountsDomain,
  isZohoAccountsDomain,
  resolveZohoAccountsUrl,
  parseZohoCallback,
} from './services/zoho-dc';
export type { ZohoCallbackParams } from './services/zoho-dc';

// Errors
export {
  OAuthConnectorError,
  TokenRequestError,
  InvalidGrantError,
  NoRefreshTokenError,
  HttpError,
  NetworkError,
  TimeoutError,
  AbortError,
  StorageError,
  ConfigError,
  isOAuthConnectorError,
} from './errors';
export type { OAuthErrorCode, OAuthConnectorErrorOptions } from './errors';

// Types
export type {
  BaseOAuthConfig,
  ZohoOauthConfig,
  ZohoDataCenter,
  ConnectorConfig,
  TokenData,
  RemoteStorageConfig,
  LocalStorageConfig,
  CatalystCacheStorageConfig,
  CatalystIncomingMessage,
  ConnectorOptions,
  OAuthTokenResponse,
  TokenRequestOptions,
  ExchangeCodeOptions,
  OnFetchingAccessTokenCallback,
  OnTokenRefreshedCallback,
  OnTokenErrorCallback,
} from './types';
export type { AccessTokenResult, TokenManagerHooks } from './token-manager';

// Utilities
export { Logger, LogLevel } from './utils/logger';
export type { LoggerLike } from './utils/logger';
export { EncryptionService } from './utils/encryption';
export { TokenManager } from './token-manager';
export { HttpClient, DEFAULT_TIMEOUT_MS } from './utils/http-client';
export type {
  HttpClientOptions,
  HttpClientResponse,
  RequestControlOptions,
} from './utils/http-client';
export { redact } from './utils/redact';
