import { TokenData, TokenRequestOptions } from './types';
import { OAuthService } from './services/oauth-service';
import { StorageStrategy } from './strategies/storage-strategy';
import { Logger, LogLevel } from './utils/logger';
import { AbortError, NoRefreshTokenError } from './errors';

/**
 * Hooks fired by the TokenManager.
 */
export interface TokenManagerHooks {
  /** Fired once per real token refresh (foreground, manual or background). */
  onRefreshed?: (tokenData: TokenData) => void | Promise<void>;
  /** Fired when a background sync refresh fails. */
  onBackgroundError?: (error: Error) => void | Promise<void>;
}

/**
 * Result of `getAccessTokenResult()`.
 */
export interface AccessTokenResult {
  accessToken: string;
  tokenData: TokenData;
  /** True only when this call caused (or joined) a real refresh at the provider. */
  refreshed: boolean;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

/**
 * Wait for a promise, but reject early with AbortError when the signal fires.
 */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(new AbortError(signal.reason));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new AbortError(signal.reason));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      error => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

/**
 * Token manager handles token refresh, expiry checks, and background sync.
 *
 * Refreshes are single-flight: concurrent callers (including background sync and
 * manual refreshes) share one in-flight request to the token endpoint.
 */
export class TokenManager {
  private oauthService: OAuthService;
  private storageStrategy?: StorageStrategy;
  private logger: Logger;
  private hooks: TokenManagerHooks;
  private backgroundSyncInterval?: NodeJS.Timeout;
  private backgroundSyncIntervalSecs?: number;
  private graceExpiryTimeSecs: number; // seconds before expiry to refresh
  private cachedTokenData: TokenData | null = null; // In-memory cache
  private loadInFlight?: Promise<AccessTokenResult>;
  private refreshInFlight?: Promise<TokenData>;

  constructor(
    oauthService: OAuthService,
    storageStrategy?: StorageStrategy, // Make optional
    backgroundSyncIntervalInSecs?: number, // seconds - if provided, sync is enabled
    graceExpiryTimeInSecs?: number, // seconds - default 0 (refresh only when expired)
    logger?: Logger,
    hooks: TokenManagerHooks = {}
  ) {
    this.oauthService = oauthService;
    this.storageStrategy = storageStrategy;
    this.backgroundSyncIntervalSecs = backgroundSyncIntervalInSecs;
    this.graceExpiryTimeSecs = graceExpiryTimeInSecs || 0; // Default to 0 if not provided
    this.logger = logger || new Logger(LogLevel.INFO);
    this.hooks = hooks;
  }

  /**
   * Check if token is expired, within grace period, or unusable
   */
  private isTokenExpired(tokenData: TokenData): boolean {
    if (!tokenData.accessToken || !tokenData.expiresAt) {
      return true; // No token or expiry info, consider expired
    }

    const now = Date.now();
    const gracePeriodMs = this.graceExpiryTimeSecs * 1000; // Convert seconds to milliseconds
    const effectiveExpiryTime = tokenData.expiresAt - gracePeriodMs;

    return now >= effectiveExpiryTime;
  }

  /**
   * Get valid access token, refreshing if necessary.
   * Checks in-memory cache first for performance.
   */
  async getAccessToken(options: TokenRequestOptions = {}): Promise<string> {
    const result = await this.getAccessTokenResult(options);
    return result.accessToken;
  }

  /**
   * Like `getAccessToken()`, but also tells you whether a refresh happened.
   */
  async getAccessTokenResult(options: TokenRequestOptions = {}): Promise<AccessTokenResult> {
    if (options.signal?.aborted) {
      throw new AbortError(options.signal.reason);
    }

    // Step 1: Check in-memory cache first
    if (this.cachedTokenData && !this.isTokenExpired(this.cachedTokenData)) {
      this.logger.debug('Returning token from cache');
      return {
        accessToken: this.cachedTokenData.accessToken,
        tokenData: this.cachedTokenData,
        refreshed: false,
      };
    }

    // Step 2: one shared load-or-refresh for all concurrent callers
    if (!this.loadInFlight) {
      this.loadInFlight = this.loadOrRefresh().finally(() => {
        this.loadInFlight = undefined;
      });
    }
    return abortable(this.loadInFlight, options.signal);
  }

  private async loadOrRefresh(): Promise<AccessTokenResult> {
    try {
      // Cache miss or expired - load from storage (if available)
      let tokenData: TokenData | null = null;
      if (this.storageStrategy) {
        tokenData = await this.storageStrategy.loadToken();
      } else {
        // No storage strategy - use cache only
        tokenData = this.cachedTokenData;
      }

      if (tokenData && !this.isTokenExpired(tokenData)) {
        this.cachedTokenData = tokenData;
        this.logger.debug('Token loaded from storage and cached in memory');
        return { accessToken: tokenData.accessToken, tokenData, refreshed: false };
      }

      this.logger.debug('Token expired or missing, refreshing...');
      const refreshed = await this.refreshWith(tokenData);
      return { accessToken: refreshed.accessToken, tokenData: refreshed, refreshed: true };
    } catch (error) {
      // Clear cache on error: never keep a token we could not validate
      this.cachedTokenData = null;
      this.logger.debug(`Failed to get access token: ${errorMessage(error)}`);
      throw error;
    }
  }

  /**
   * Refresh using the refresh token from `tokenData`, falling back to the configured one.
   * Single-flight: joins an in-flight refresh if there is one.
   */
  private refreshWith(tokenData: TokenData | null): Promise<TokenData> {
    if (this.refreshInFlight) {
      this.logger.debug('Joining in-flight token refresh');
      return this.refreshInFlight;
    }
    const refreshToken = tokenData?.refreshToken || this.oauthService.getRefreshToken();
    if (!refreshToken) {
      return Promise.reject(new NoRefreshTokenError());
    }
    this.refreshInFlight = this.performRefresh(refreshToken, tokenData).finally(() => {
      this.refreshInFlight = undefined;
    });
    return this.refreshInFlight;
  }

  private async performRefresh(
    refreshToken: string,
    current: TokenData | null
  ): Promise<TokenData> {
    const newTokenData = await this.oauthService.refreshAccessToken(refreshToken, {}, current);

    // Save to storage (if available)
    if (this.storageStrategy) {
      await this.storageStrategy.saveToken(newTokenData);
    }
    this.cachedTokenData = newTokenData;
    this.logger.debug('Token refreshed and saved');

    if (this.hooks.onRefreshed) {
      try {
        await this.hooks.onRefreshed(newTokenData);
      } catch (error) {
        this.logger.error(`onTokenRefreshed callback threw: ${errorMessage(error)}`);
      }
    }
    return newTokenData;
  }

  /**
   * Manually refresh token (shares an in-flight refresh if one is running)
   */
  async refreshToken(options: TokenRequestOptions = {}): Promise<TokenData> {
    if (options.signal?.aborted) {
      throw new AbortError(options.signal.reason);
    }
    const run = async (): Promise<TokenData> => {
      try {
        if (this.refreshInFlight) {
          return await this.refreshInFlight;
        }
        // Load from storage or cache
        let tokenData: TokenData | null = null;
        if (this.storageStrategy) {
          tokenData = await this.storageStrategy.loadToken();
        } else {
          tokenData = this.cachedTokenData;
        }
        this.logger.debug('Manually refreshing token...');
        return await this.refreshWith(tokenData);
      } catch (error) {
        this.cachedTokenData = null;
        this.logger.debug(`Failed to refresh token: ${errorMessage(error)}`);
        throw error;
      }
    };
    return abortable(run(), options.signal);
  }

  /**
   * Start background token sync. The timer is unref'd, so it never keeps the process alive.
   */
  startBackgroundSync(): void {
    if (this.backgroundSyncInterval) {
      this.logger.debug('Background sync already running');
      return;
    }

    if (!this.backgroundSyncIntervalSecs) {
      this.logger.debug('Background sync is not configured');
      return;
    }

    this.logger.debug(
      `Starting background sync (interval: ${this.backgroundSyncIntervalSecs} seconds)`
    );

    const intervalMs = this.backgroundSyncIntervalSecs * 1000;
    this.backgroundSyncInterval = setInterval(() => {
      void this.backgroundTick();
    }, intervalMs);
    this.backgroundSyncInterval.unref?.();
  }

  private async backgroundTick(): Promise<void> {
    try {
      this.logger.debug('Background sync: checking token...');

      // Check cache first, fallback to storage
      let tokenData: TokenData | null = this.cachedTokenData;
      if (!tokenData && this.storageStrategy) {
        tokenData = await this.storageStrategy.loadToken();
      }

      if (tokenData && this.isTokenExpired(tokenData)) {
        if (!tokenData.refreshToken && !this.oauthService.getRefreshToken()) {
          this.logger.warn('Background sync: no refresh token available');
          return;
        }
        this.logger.debug('Background sync: token expired, refreshing...');
        await this.refreshWith(tokenData);
        this.logger.debug('Background sync: token refreshed successfully');
      } else {
        this.logger.debug('Background sync: token still valid');
      }
    } catch (error) {
      this.cachedTokenData = null;
      this.logger.error(`Background sync error: ${errorMessage(error)}`);
      if (this.hooks.onBackgroundError) {
        try {
          await this.hooks.onBackgroundError(
            error instanceof Error ? error : new Error(errorMessage(error))
          );
        } catch (hookError) {
          this.logger.error(`onTokenError callback threw: ${errorMessage(hookError)}`);
        }
      }
    }
  }

  /**
   * Stop background token sync
   */
  stopBackgroundSync(): void {
    if (this.backgroundSyncInterval) {
      clearInterval(this.backgroundSyncInterval);
      this.backgroundSyncInterval = undefined;
      this.logger.debug('Background sync stopped');
    }
  }

  /**
   * Get current token data (uses cache)
   */
  async getTokenData(): Promise<TokenData | null> {
    // Return from cache if available
    if (this.cachedTokenData) {
      return this.cachedTokenData;
    }

    // Otherwise load from storage (if available)
    if (this.storageStrategy) {
      const tokenData = await this.storageStrategy.loadToken();
      if (tokenData) {
        this.cachedTokenData = tokenData; // Cache it
      }
      return tokenData;
    }

    return null;
  }

  /**
   * Set cached token (used after exchangeCodeForTokens)
   */
  setCachedToken(tokenData: TokenData): void {
    this.cachedTokenData = tokenData;
    this.logger.debug('Token cached in memory');
  }

  /**
   * Clear cached token
   */
  clearCache(): void {
    this.cachedTokenData = null;
    this.logger.debug('Token cache cleared');
  }

  /**
   * Cleanup resources
   */
  destroy(): void {
    this.stopBackgroundSync();
    this.clearCache();
  }
}
