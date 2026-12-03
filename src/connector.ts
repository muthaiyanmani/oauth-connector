import { OAuthService } from './services/oauth-service';
import { StorageStrategy } from './strategies/storage-strategy';
import { TokenManager, AccessTokenResult } from './token-manager';
import {
  ConnectorOptions,
  TokenData,
  TokenRequestOptions,
  ExchangeCodeOptions,
  OnFetchingAccessTokenCallback,
  OnTokenRefreshedCallback,
  OnTokenErrorCallback,
} from './types';
import { Logger, LogLevel } from './utils/logger';

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Unknown error');
}

/**
 * Main Connector class that orchestrates OAuth service and persistence strategy
 */
export class Connector {
  private oauthService: OAuthService;
  private storageStrategy?: StorageStrategy;
  private tokenManager: TokenManager;
  private logger: Logger;

  // Callbacks
  /** Fired at the start of every `getAccessToken()` / `refreshToken()` call. */
  public onFetchingAccessToken?: OnFetchingAccessTokenCallback;
  /** Fired once per real refresh at the provider (foreground, manual or background). */
  public onTokenRefreshed?: OnTokenRefreshedCallback;
  /** Fired when getting/refreshing a token fails, including background sync failures. */
  public onTokenError?: OnTokenErrorCallback;

  constructor(
    oauthService: OAuthService,
    storageStrategy?: StorageStrategy, // Make optional
    options: ConnectorOptions = {}
  ) {
    this.oauthService = oauthService;
    this.storageStrategy = storageStrategy;

    this.onFetchingAccessToken = options.onFetchingAccessToken;
    this.onTokenRefreshed = options.onTokenRefreshed;
    this.onTokenError = options.onTokenError;

    // Setup logger
    const logLevel = options.debug ? LogLevel.DEBUG : LogLevel.INFO;
    this.logger = new Logger(logLevel, options.instanceId, options.logger);
    // Optional calls: plain-object strategies and mocks don't extend the base classes
    oauthService.attachLogger?.(this.logger);
    storageStrategy?.attachLogger?.(this.logger);

    // Create token manager
    const backgroundSyncIntervalInSecs = options.backgroundSyncIntervalInSecs;
    const graceExpiryTimeInSecs = options.graceExpiryTimeInSecs;

    this.tokenManager = new TokenManager(
      this.oauthService,
      this.storageStrategy,
      backgroundSyncIntervalInSecs,
      graceExpiryTimeInSecs,
      this.logger,
      {
        onRefreshed: async (tokenData: TokenData): Promise<void> => {
          if (this.onTokenRefreshed) {
            await this.onTokenRefreshed(tokenData);
          }
        },
        onBackgroundError: async (error: Error): Promise<void> => {
          if (this.onTokenError) {
            await this.onTokenError(error);
          }
        },
      }
    );

    // Start background sync if interval is provided
    if (backgroundSyncIntervalInSecs) {
      this.tokenManager.startBackgroundSync();
    }

    this.logger.debug(`Connector initialized (instance: ${options.instanceId || 'default'})`);
  }

  private async reportError(error: unknown, action: string): Promise<Error> {
    const err = toError(error);
    if (this.onTokenError) {
      try {
        await this.onTokenError(err);
      } catch (hookError) {
        this.logger.error(`onTokenError callback threw: ${toError(hookError).message}`);
      }
    }
    this.logger.error(`Failed to ${action}: ${err.message}`);
    return err;
  }

  /**
   * Get access token (auto-refreshes if expired).
   * Concurrent calls share a single refresh request.
   */
  async getAccessToken(options: TokenRequestOptions = {}): Promise<string> {
    const result = await this.getAccessTokenResult(options);
    return result.accessToken;
  }

  /**
   * Like `getAccessToken()`, but returns `{ accessToken, tokenData, refreshed }`.
   */
  async getAccessTokenResult(options: TokenRequestOptions = {}): Promise<AccessTokenResult> {
    try {
      if (this.onFetchingAccessToken) {
        await this.onFetchingAccessToken();
      }
      return await this.tokenManager.getAccessTokenResult(options);
    } catch (error) {
      throw await this.reportError(error, 'get access token');
    }
  }

  /**
   * Manually refresh token
   */
  async refreshToken(options: TokenRequestOptions = {}): Promise<TokenData> {
    try {
      if (this.onFetchingAccessToken) {
        await this.onFetchingAccessToken();
      }
      return await this.tokenManager.refreshToken(options);
    } catch (error) {
      throw await this.reportError(error, 'refresh token');
    }
  }

  /**
   * Get current token data
   */
  async getTokenData(): Promise<TokenData | null> {
    return await this.tokenManager.getTokenData();
  }

  /**
   * Get authorization URL for initial OAuth flow
   */
  getAuthorizationUrl(redirectUri: string, scopes?: string[]): string {
    return this.oauthService.getAuthorizationUrl(redirectUri, scopes);
  }

  /**
   * Exchange authorization code for tokens.
   * For Zoho multi-DC apps pass `{ accountsServer }` from the redirect.
   */
  async exchangeCodeForTokens(
    code: string,
    redirectUri: string,
    options: ExchangeCodeOptions = {}
  ): Promise<TokenData> {
    try {
      this.logger.debug('Exchanging authorization code for tokens');
      const tokenData = await this.oauthService.exchangeCodeForTokens(code, redirectUri, options);

      // Save to storage (if available)
      if (this.storageStrategy) {
        await this.storageStrategy.saveToken(tokenData);
      }

      // Update cache
      this.tokenManager.setCachedToken(tokenData);

      this.logger.debug('Tokens obtained and saved');
      return tokenData;
    } catch (error) {
      throw await this.reportError(error, 'exchange code for tokens');
    }
  }

  /**
   * Delete stored token
   */
  async deleteToken(): Promise<void> {
    try {
      if (this.storageStrategy) {
        await this.storageStrategy.deleteToken();
      }
      this.tokenManager.clearCache();
      this.logger.debug('Token deleted');
    } catch (error) {
      this.logger.error(`Failed to delete token: ${toError(error).message}`);
      throw error;
    }
  }

  /**
   * Start background sync
   */
  startBackgroundSync(): void {
    this.tokenManager.startBackgroundSync();
  }

  /**
   * Stop background sync
   */
  stopBackgroundSync(): void {
    this.tokenManager.stopBackgroundSync();
  }

  /**
   * Cleanup resources
   */
  destroy(): void {
    this.tokenManager.destroy();
    this.logger.debug('Connector destroyed');
  }
}
