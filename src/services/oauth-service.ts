import { ConnectorConfig, OAuthTokenResponse, TokenData } from '../types';
import { Logger, defaultLogger } from '../utils/logger';
import { HttpClient, RequestControlOptions } from '../utils/http-client';
import { redact, safeUrl } from '../utils/redact';
import { HttpError, InvalidGrantError, OAuthConnectorError, TokenRequestError } from '../errors';

const INVALID_GRANT_ERRORS = new Set(['invalid_grant', 'invalid_code', 'invalid_token']);
const INVALID_CLIENT_ERRORS = new Set([
  'invalid_client',
  'invalid_client_secret',
  'unauthorized_client',
]);

/**
 * Map a token endpoint error body (and HTTP status) to a typed error.
 * Exported for custom OAuthService subclasses.
 */
export function toTokenError(data: unknown, status?: number): OAuthConnectorError {
  const body = (data && typeof data === 'object' ? data : {}) as Partial<OAuthTokenResponse>;
  const providerError = typeof body.error === 'string' ? body.error : undefined;
  const providerErrorDescription =
    typeof body.error_description === 'string' ? redact(body.error_description) : undefined;
  const detail = providerError
    ? `${providerError}${providerErrorDescription ? ` (${providerErrorDescription})` : ''}`
    : status
      ? `HTTP ${status}`
      : 'malformed token response';
  const options = { status, providerError, providerErrorDescription };

  if (providerError && INVALID_GRANT_ERRORS.has(providerError)) {
    return new InvalidGrantError(
      `Token request rejected: ${detail}. The refresh token or authorization code is invalid, expired, already used or revoked; re-authenticate.`,
      options
    );
  }
  if (providerError && INVALID_CLIENT_ERRORS.has(providerError)) {
    return new TokenRequestError(`Token request rejected: ${detail}`, {
      ...options,
      code: 'INVALID_CLIENT',
    });
  }
  if (status === 429 || (providerError && /access denied|too many/i.test(providerError))) {
    return new TokenRequestError(`Token request throttled: ${detail}`, {
      ...options,
      code: 'RATE_LIMITED',
      retryable: true,
    });
  }
  return new TokenRequestError(`Token request failed: ${detail}`, {
    ...options,
    retryable: status !== undefined && status >= 500,
  });
}

/**
 * Abstract base class for OAuth services
 */
export abstract class OAuthService {
  protected config: ConnectorConfig;
  protected logger: Logger;
  protected httpClient: HttpClient;

  constructor(config: ConnectorConfig, logger?: Logger) {
    this.config = config;
    this.logger = logger || defaultLogger;
    this.httpClient = new HttpClient(this.logger, config.timeoutMs);
  }

  /**
   * Get refresh token from config (if available)
   */
  getRefreshToken(): string | undefined {
    return this.config.refreshToken;
  }

  /**
   * Use the connector's logger, unless this service was given its own.
   * @internal
   */
  attachLogger(logger: Logger): void {
    if (this.logger === defaultLogger) {
      this.logger = logger;
      this.httpClient = new HttpClient(logger, this.config.timeoutMs);
    }
  }

  /**
   * Refresh access token using refresh token.
   * `current` is the token being refreshed (from storage or cache), when there is one.
   */
  abstract refreshAccessToken(
    refreshToken: string,
    control?: RequestControlOptions,
    current?: TokenData | null
  ): Promise<TokenData>;

  /**
   * Get authorization URL for initial OAuth flow
   */
  abstract getAuthorizationUrl(redirectUri: string, scopes?: string[]): string;

  /**
   * Exchange authorization code for tokens
   */
  abstract exchangeCodeForTokens(
    code: string,
    redirectUri: string,
    control?: RequestControlOptions
  ): Promise<TokenData>;

  /**
   * Make a token endpoint request.
   *
   * Throws a typed error when the provider returns an error, including providers
   * (like Zoho) that answer HTTP 200 with `{ "error": "invalid_code" }`.
   */
  protected async makeTokenRequest(
    url: string,
    params: Record<string, string>,
    control: RequestControlOptions = {}
  ): Promise<OAuthTokenResponse> {
    this.logger.debug(`Making token request to: ${safeUrl(url)}`);

    const formData = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      formData.append(key, value);
    });

    let data: OAuthTokenResponse;
    try {
      const response = await this.httpClient.post<OAuthTokenResponse>(
        url,
        formData.toString(),
        { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        control
      );
      data = response.data;
    } catch (error) {
      const mapped = error instanceof HttpError ? toTokenError(error.data, error.status) : error;
      this.logger.debug(
        `Token request error: ${mapped instanceof Error ? mapped.message : 'Unknown error'}`
      );
      throw mapped;
    }

    if (!data || typeof data !== 'object' || data.error || !data.access_token) {
      const error = toTokenError(data);
      this.logger.debug(`Token request error: ${error.message}`);
      throw error;
    }

    this.logger.debug('Token request successful');
    return data;
  }

  /**
   * Convert OAuth response to TokenData
   */
  protected convertToTokenData(response: OAuthTokenResponse): TokenData {
    if (!response || !response.access_token) {
      throw toTokenError(response);
    }
    const expiresIn = Number(response.expires_in) || 3600; // Default to 1 hour
    const expiresAt = Date.now() + expiresIn * 1000;

    const tokenData: TokenData = {
      accessToken: response.access_token,
      refreshToken: response.refresh_token,
      expiresAt,
      tokenType: response.token_type || 'Bearer',
      scope: response.scope,
    };
    if (response.api_domain) {
      tokenData.apiDomain = response.api_domain;
    }
    return tokenData;
  }
}
