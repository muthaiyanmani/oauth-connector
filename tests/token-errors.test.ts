import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Connector,
  InvalidGrantError,
  NoRefreshTokenError,
  OAuth,
  OAuthConnectorError,
  TokenRequestError,
  isOAuthConnectorError,
} from '../src';
import * as errors from '../src/errors';
import { json, MockServer, startMockServer, tokenOk } from './helpers/mock-server';
import { genericService, quietLogger, zohoService } from './helpers/fixtures';

let server: MockServer;
beforeEach(async () => {
  server = await startMockServer();
});
afterEach(async () => {
  await server.close();
});

describe('token endpoint error bodies', () => {
  it('treats Zoho HTTP 200 + {"error":"invalid_code"} as InvalidGrantError and never caches it', async () => {
    server.setHandler((_req, res) => json(res, 200, { error: 'invalid_code' }));
    const connector = new Connector(zohoService(server.url));
    const onTokenError = vi.fn();
    const onTokenRefreshed = vi.fn();
    connector.onTokenError = onTokenError;
    connector.onTokenRefreshed = onTokenRefreshed;

    const error = await connector.getAccessToken().catch(e => e);
    expect(error).toBeInstanceOf(InvalidGrantError);
    expect(error).toBeInstanceOf(OAuthConnectorError);
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('INVALID_GRANT');
    expect(error.providerError).toBe('invalid_code');
    expect(error.retryable).toBe(false);
    expect(isOAuthConnectorError(error)).toBe(true);

    expect(onTokenError).toHaveBeenCalledTimes(1);
    expect(onTokenError.mock.calls[0][0]).toBe(error);
    expect(onTokenRefreshed).not.toHaveBeenCalled();
    expect(await connector.getTokenData()).toBeNull();

    // Not cached: the next call goes back to the provider
    await expect(connector.getAccessToken()).rejects.toBeInstanceOf(InvalidGrantError);
    expect(server.requests).toHaveLength(2);
  });

  it('fires onTokenError for a revoked refresh token on manual refresh', async () => {
    server.setHandler((_req, res) => json(res, 200, { error: 'invalid_code' }));
    const connector = new Connector(zohoService(server.url));
    const onTokenError = vi.fn();
    connector.onTokenError = onTokenError;
    await expect(connector.refreshToken()).rejects.toMatchObject({ code: 'INVALID_GRANT' });
    expect(onTokenError).toHaveBeenCalledTimes(1);
  });

  it('maps standard OAuth invalid_grant with HTTP 400', async () => {
    server.setHandler((_req, res) =>
      json(res, 400, { error: 'invalid_grant', error_description: 'Token has been revoked' })
    );
    const error = await genericService(server.url)
      .refreshAccessToken('rt')
      .catch(e => e);
    expect(error).toBeInstanceOf(InvalidGrantError);
    expect(error.status).toBe(400);
    expect(error.providerErrorDescription).toBe('Token has been revoked');
  });

  it('maps invalid_client to INVALID_CLIENT', async () => {
    server.setHandler((_req, res) => json(res, 200, { error: 'invalid_client' }));
    const error = await genericService(server.url)
      .refreshAccessToken('rt')
      .catch(e => e);
    expect(error).toBeInstanceOf(TokenRequestError);
    expect(error.code).toBe('INVALID_CLIENT');
  });

  it('maps Zoho throttling ("Access Denied") and HTTP 429 to RATE_LIMITED (retryable)', async () => {
    server.setHandler((_req, res) =>
      json(res, 200, {
        error: 'Access Denied',
        error_description: 'You have made too many requests continuously.',
      })
    );
    const zoho = await zohoService(server.url)
      .refreshAccessToken('rt')
      .catch(e => e);
    expect(zoho.code).toBe('RATE_LIMITED');
    expect(zoho.retryable).toBe(true);

    server.setHandler((_req, res) => json(res, 429, {}));
    const http429 = await genericService(server.url)
      .refreshAccessToken('rt')
      .catch(e => e);
    expect(http429.code).toBe('RATE_LIMITED');
    expect(http429.status).toBe(429);
  });

  it('maps 5xx to a retryable TOKEN_REQUEST_FAILED', async () => {
    server.setHandler((_req, res) => json(res, 503, { message: 'down' }));
    const error = await genericService(server.url)
      .refreshAccessToken('rt')
      .catch(e => e);
    expect(error.code).toBe('TOKEN_REQUEST_FAILED');
    expect(error.status).toBe(503);
    expect(error.retryable).toBe(true);
  });

  it('rejects a 200 response without access_token', async () => {
    server.setHandler((_req, res) => json(res, 200, { token_type: 'Bearer' }));
    const error = await genericService(server.url)
      .refreshAccessToken('rt')
      .catch(e => e);
    expect(error.code).toBe('TOKEN_REQUEST_FAILED');
    expect(error.message).toMatch(/malformed token response/);
  });

  it('rejects an authorization-code exchange that returns an error body', async () => {
    server.setHandler((_req, res) => json(res, 200, { error: 'invalid_code' }));
    const connector = new Connector(zohoService(server.url));
    await expect(connector.exchangeCodeForTokens('code', 'https://app/cb')).rejects.toBeInstanceOf(
      InvalidGrantError
    );
    expect(await connector.getTokenData()).toBeNull();
  });

  it('throws NoRefreshTokenError when nothing can be refreshed', async () => {
    const service = new OAuth(
      { clientId: 'c', clientSecret: 's', authUrl: 'x', refreshUrl: `${server.url}/t` },
      quietLogger()
    );
    const error = await new Connector(service).getAccessToken().catch(e => e);
    expect(error).toBeInstanceOf(NoRefreshTokenError);
    expect(error.code).toBe('NO_REFRESH_TOKEN');
    expect(server.requests).toHaveLength(0);
  });

  it('preserves the refresh token and api_domain on success', async () => {
    server.setHandler((_req, res) =>
      json(res, 200, {
        access_token: 'AT',
        expires_in: 3600,
        api_domain: 'https://www.zohoapis.in',
      })
    );
    const data = await zohoService(server.url).refreshAccessToken('rt-1');
    expect(data.accessToken).toBe('AT');
    expect(data.refreshToken).toBe('rt-1');
    expect(data.apiDomain).toBe('https://www.zohoapis.in');
    expect(data.expiresAt).toBeGreaterThan(Date.now() + 3500_000);
  });

  it('still works on the happy path', async () => {
    server.setHandler(tokenOk('ok'));
    await expect(new Connector(genericService(server.url)).getAccessToken()).resolves.toBe('ok1');
  });
});

describe('error names', () => {
  it('sets a stable name on every error class', () => {
    const samples: Array<[string, Error]> = [
      ['OAuthConnectorError', new errors.OAuthConnectorError('TIMEOUT', 'x')],
      ['TokenRequestError', new errors.TokenRequestError('x')],
      ['InvalidGrantError', new errors.InvalidGrantError('x')],
      ['NoRefreshTokenError', new errors.NoRefreshTokenError()],
      ['HttpError', new errors.HttpError(500, 'x')],
      ['NetworkError', new errors.NetworkError('x')],
      ['TimeoutError', new errors.TimeoutError(1)],
      ['AbortError', new errors.AbortError()],
      ['StorageError', new errors.StorageError('x')],
      ['ConfigError', new errors.ConfigError('x')],
    ];
    for (const [name, error] of samples) {
      expect(error.name).toBe(name);
      expect(error).toBeInstanceOf(errors.OAuthConnectorError);
    }
  });
});
