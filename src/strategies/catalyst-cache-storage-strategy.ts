import { StorageStrategy } from './storage-strategy';
import { TokenData, CatalystCacheStorageConfig, CatalystIncomingMessage } from '../types';
import { Logger } from '../utils/logger';
import { HttpClient } from '../utils/http-client';
import { ConfigError, HttpError, StorageError } from '../errors';

/** Default Catalyst cache expiry for the stored token (hours). */
const DEFAULT_EXPIRY_IN_HOURS = 1;
/** Catalyst cache items live at most two days. */
const MAX_EXPIRY_IN_HOURS = 48;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

/**
 * Catalyst Cache API response structure
 */
interface CatalystCacheResponse {
  status: string;
  data: {
    cache_name: string;
    cache_value: string | null;
  };
}

/**
 * Catalyst Cache storage strategy
 *
 * Stores tokens in Catalyst cache using HTTP requests
 */
export class CatalystCacheStorageStrategy extends StorageStrategy {
  private httpReq?: CatalystIncomingMessage;
  private key: string = 'token';
  private expiryInHours: number;
  private httpClient: HttpClient;

  constructor(config?: CatalystCacheStorageConfig, logger?: Logger) {
    super(config?.encryptionKey, logger);
    this.httpReq = config?.httpReq;
    this.key = config?.key ?? 'token';
    const expiry = config?.expiryInHours ?? DEFAULT_EXPIRY_IN_HOURS;
    if (!Number.isFinite(expiry) || expiry <= 0 || expiry > MAX_EXPIRY_IN_HOURS) {
      throw new ConfigError(
        `CatalystCacheStorageStrategy: expiryInHours must be > 0 and <= ${MAX_EXPIRY_IN_HOURS} (got ${expiry})`
      );
    }
    this.expiryInHours = expiry;
    this.httpClient = new HttpClient(this.logger);
  }

  /** @internal */
  attachLogger(logger: Logger): void {
    super.attachLogger(logger);
    this.httpClient = new HttpClient(this.logger);
  }

  /**
   * Check if running in Catalyst environment
   */
  private isCatalystEnvironment(): boolean {
    const hasApiDomain = !!process.env.X_ZOHO_CATALYST_CONSOLE_URL;
    const hasProjectId = !!process.env.CATALYST_PROJECT_ID;
    const hasHttpReq = !!this.httpReq;

    return hasApiDomain && hasProjectId && hasHttpReq;
  }

  private getApiUrl(): string | null {
    const apiDomain = process.env.X_ZOHO_CATALYST_CONSOLE_URL;
    const projectId = process.env.CATALYST_PROJECT_ID;

    if (!apiDomain || !projectId) {
      return null;
    }

    const apiPath = `/baas/v1/project/${projectId}/segment/Default/cache`;
    return apiDomain + apiPath;
  }

  private getReqHeaders(): Record<string, string> | null {
    if (!this.httpReq) {
      return null;
    }

    const oauthToken =
      this.httpReq.headers['x-zc-user-cred-token'] ||
      this.httpReq.catalystHeaders?.['x-zc-user-cred-token'];
    const projectKey =
      this.httpReq.headers['x-zc-project-key'] ||
      this.httpReq.catalystHeaders?.['x-zc-project-key'];

    if (!oauthToken || !projectKey) {
      return null;
    }

    return {
      Authorization: `Bearer ${oauthToken}`,
      PROJECT_ID: projectKey as string,
      'Content-Type': 'application/json',
    };
  }
  /**
   * Read a cache value. Returns `null` for a missing key (or outside Catalyst);
   * throws `StorageError` when the cache cannot be read, so an outage is not mistaken
   * for "no token" (which would refresh on every request and hit Zoho's rate limit).
   */
  async getCache(key: string): Promise<string | null> {
    if (!this.isCatalystEnvironment()) {
      this.logger.debug('Not in Catalyst environment, skipping cache get operation');
      return null;
    }

    const apiUrl = this.getApiUrl();
    const reqHeaders = this.getReqHeaders();

    if (!reqHeaders) {
      this.logger.debug('Missing Catalyst request headers, skipping cache get');
      return null;
    }

    try {
      const fullUrl = `${apiUrl}?cacheKey=${encodeURIComponent(key)}`;
      const response = await this.httpClient.get<CatalystCacheResponse>(fullUrl, reqHeaders);

      if (response.data && response.data.status === 'success' && response.data.data) {
        return response.data.data.cache_value;
      }
      throw new StorageError('Unexpected Catalyst cache response');
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        return null;
      }
      if (error instanceof StorageError) {
        throw error;
      }
      throw new StorageError(`Failed to read Catalyst cache: ${errorMessage(error)}`, error);
    }
  }

  async setCache(key: string, value: string): Promise<void> {
    if (!this.isCatalystEnvironment()) {
      this.logger.debug('Not in Catalyst environment, skipping cache set operation');
      return;
    }

    const apiUrl = this.getApiUrl();
    const reqHeaders = this.getReqHeaders();

    if (!reqHeaders) {
      this.logger.debug('Missing Catalyst request headers, skipping cache set');
      return;
    }

    try {
      const reqBody = {
        cache_name: key,
        cache_value: value,
        expiry_in_hours: String(this.expiryInHours),
      };

      await this.httpClient.post<CatalystCacheResponse>(
        apiUrl!,
        JSON.stringify(reqBody),
        reqHeaders
      );
    } catch (error) {
      this.logger.warn(`Failed to set Catalyst cache: ${errorMessage(error)}`);
      // Don't throw: the token is still cached in memory
    }
  }

  /**
   * Save token to Catalyst cache
   */
  async saveToken(tokenData: TokenData): Promise<void> {
    if (!this.isCatalystEnvironment()) {
      this.logger.debug('Not in Catalyst environment, skipping token save');
      return;
    }

    try {
      this.logger.debug(`Saving token to Catalyst cache with key: ${this.key}`);

      const dataString = JSON.stringify(tokenData);
      const dataToStore = await this.encryptIfNeeded(dataString);
      await this.setCache(this.key, dataToStore);

      this.logger.debug('Token saved to Catalyst cache successfully');
    } catch (error) {
      this.logger.warn(`Failed to save token to Catalyst cache: ${errorMessage(error)}`);
      // Don't throw, gracefully degrade
    }
  }

  /**
   * Load token from Catalyst cache
   */
  async loadToken(): Promise<TokenData | null> {
    if (!this.isCatalystEnvironment()) {
      this.logger.debug('Not in Catalyst environment, skipping token load');
      return null;
    }

    this.logger.debug(`Loading token from Catalyst cache with key: ${this.key}`);
    const cachedValue = await this.getCache(this.key);

    if (!cachedValue) {
      this.logger.debug('No token found in Catalyst cache');
      return null;
    }

    try {
      const decrypted = await this.decryptIfNeeded(cachedValue);
      const tokenData = JSON.parse(decrypted) as TokenData;
      this.logger.debug('Token loaded from Catalyst cache successfully');
      return tokenData;
    } catch (error) {
      throw new StorageError(
        `Cached token could not be decrypted or parsed (wrong encryptionKey?): ${errorMessage(error)}`,
        error
      );
    }
  }

  /**
   * Delete a key from the Catalyst cache (DELETE .../cache?cacheKey=...)
   */
  async deleteCache(key: string): Promise<void> {
    if (!this.isCatalystEnvironment()) {
      this.logger.debug('Not in Catalyst environment, skipping cache delete operation');
      return;
    }

    const apiUrl = this.getApiUrl();
    const reqHeaders = this.getReqHeaders();

    if (!reqHeaders) {
      this.logger.debug('Missing Catalyst request headers, skipping cache delete');
      return;
    }

    try {
      await this.httpClient.delete<CatalystCacheResponse>(
        `${apiUrl}?cacheKey=${encodeURIComponent(key)}`,
        reqHeaders
      );
    } catch (error) {
      this.logger.warn(`Failed to delete Catalyst cache: ${errorMessage(error)}`);
    }
  }

  /**
   * Delete token from Catalyst cache
   */
  async deleteToken(): Promise<void> {
    if (!this.isCatalystEnvironment()) {
      this.logger.debug('Not in Catalyst environment, skipping token delete');
      return;
    }

    this.logger.debug(`Deleting token from Catalyst cache with key: ${this.key}`);
    await this.deleteCache(this.key);
    this.logger.debug('Token deleted from Catalyst cache');
  }
}
