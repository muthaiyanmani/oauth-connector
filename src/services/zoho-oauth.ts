import { OAuthService } from './oauth-service';
import { ZohoOauthConfig, ConnectorConfig, TokenData, ExchangeCodeOptions } from '../types';
import { Logger } from '../utils/logger';
import { RequestControlOptions } from '../utils/http-client';
import { ConfigError } from '../errors';
import {
  getZohoAccountsDomain,
  parseZohoCallback,
  resolveZohoAccountsUrl,
  ZohoCallbackParams,
} from './zoho-dc';

function resolveBaseUrl(config: ZohoOauthConfig): string {
  const allowCustom = config.allowCustomAccountsDomain === true;
  if (config.accountsDomain) {
    return resolveZohoAccountsUrl(config.accountsDomain, allowCustom);
  }
  if (config.dataCenter) {
    return `https://${getZohoAccountsDomain(config.dataCenter)}`;
  }
  throw new ConfigError('ZohoOAuth requires either `accountsDomain` or `dataCenter`.');
}

/**
 * Zoho OAuth service implementation
 */
export class ZohoOAuth extends OAuthService {
  private zohoConfig: ZohoOauthConfig;
  private readonly authUrl: string;
  private readonly refreshUrl: string;

  constructor(config: ZohoOauthConfig, logger?: Logger) {
    // Build URLs from accountsDomain / dataCenter (validated against Zoho's data centres)
    const baseUrl = resolveBaseUrl(config);
    const connectorConfig: ConnectorConfig = {
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      authUrl: `${baseUrl}/oauth/v2/auth`,
      refreshUrl: `${baseUrl}/oauth/v2/token`,
      refreshToken: config.refreshToken,
      timeoutMs: config.timeoutMs,
    };
    super(connectorConfig, logger);
    this.zohoConfig = config;
    this.authUrl = connectorConfig.authUrl;
    this.refreshUrl = connectorConfig.refreshUrl;
  }

  /**
   * Parse a Zoho OAuth redirect (code, state, location, accounts-server).
   */
  static parseCallback(input: string | URLSearchParams): ZohoCallbackParams {
    return parseZohoCallback(input);
  }

  /**
   * The token endpoint currently used for exchange and refresh.
   */
  getTokenUrl(): string {
    return this.refreshUrl;
  }

  /** Token endpoint of a given accounts server, validated against the Zoho allow-list. */
  private tokenUrlFor(accountsServer?: string): string {
    if (!accountsServer) {
      return this.refreshUrl;
    }
    const baseUrl = resolveZohoAccountsUrl(
      accountsServer,
      this.zohoConfig.allowCustomAccountsDomain === true
    );
    return `${baseUrl}/oauth/v2/token`;
  }

  /**
   * Refresh access token using Zoho's refresh token endpoint.
   * Refresh tokens are bound to the data centre that issued them, so a token with
   * `accountsServer` is refreshed there, not at the configured domain.
   */
  async refreshAccessToken(
    refreshToken: string,
    control?: RequestControlOptions,
    current?: TokenData | null
  ): Promise<TokenData> {
    this.logger.debug('Refreshing Zoho access token');

    const params = {
      refresh_token: refreshToken,
      client_id: this.zohoConfig.clientId,
      client_secret: this.zohoConfig.clientSecret,
      grant_type: 'refresh_token',
    };

    const tokenUrl = this.tokenUrlFor(current?.accountsServer);
    const response = await this.makeTokenRequest(tokenUrl, params, control);
    const tokenData = this.convertToTokenData(response);

    // Zoho does not return a new refresh token on refresh, so preserve the old one
    if (!tokenData.refreshToken) {
      tokenData.refreshToken = refreshToken;
    }
    if (!tokenData.apiDomain && current?.apiDomain) {
      tokenData.apiDomain = current.apiDomain;
    }
    tokenData.accountsServer = tokenUrl.replace(/\/oauth\/v2\/token$/, '');

    this.logger.debug('Zoho access token refreshed successfully');
    return tokenData;
  }

  /**
   * Get Zoho authorization URL
   */
  getAuthorizationUrl(redirectUri: string, scopes: string[] = ['ZohoCRM.modules.ALL']): string {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.zohoConfig.clientId,
      scope: scopes.join(','),
      redirect_uri: redirectUri,
      access_type: 'offline',
      prompt: 'consent',
    });

    return `${this.authUrl}?${params.toString()}`;
  }

  /**
   * Exchange authorization code for tokens.
   *
   * Pass `options.accountsServer` (the `accounts-server` parameter of the redirect) for
   * multi-DC apps: the exchange goes to the user's data centre, and the returned
   * `tokenData.accountsServer` sends later refreshes there too.
   */
  async exchangeCodeForTokens(
    code: string,
    redirectUri: string,
    options: ExchangeCodeOptions = {}
  ): Promise<TokenData> {
    this.logger.debug('Exchanging Zoho authorization code for tokens');

    const tokenUrl = this.tokenUrlFor(options.accountsServer);

    const params: Record<string, string> = {
      grant_type: 'authorization_code',
      client_id: this.zohoConfig.clientId,
      client_secret: this.zohoConfig.clientSecret,
      code,
    };
    // Self Client codes have no redirect URI; pass '' to leave it out
    if (redirectUri) {
      params.redirect_uri = redirectUri;
    }

    const response = await this.makeTokenRequest(tokenUrl, params, {
      signal: options.signal,
    });
    const tokenData = this.convertToTokenData(response);
    tokenData.accountsServer = tokenUrl.replace(/\/oauth\/v2\/token$/, '');

    this.logger.debug('Zoho tokens obtained successfully');
    return tokenData;
  }
}
