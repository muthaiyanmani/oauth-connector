import { OAuth, ZohoOAuth, Logger, LogLevel } from '../../src';

export const SECRET = 'SUPER_SECRET_CLIENT_SECRET';
export const REFRESH = 'REFRESH_TOKEN_VALUE_123';

/** A logger that stays quiet unless DEBUG_TESTS is set. */
export const quietLogger = (): Logger =>
  new Logger(process.env.DEBUG_TESTS ? LogLevel.DEBUG : (99 as LogLevel));

export function genericService(baseUrl: string, extra: { timeoutMs?: number } = {}): OAuth {
  return new OAuth(
    {
      clientId: 'client-id',
      clientSecret: SECRET,
      authUrl: `${baseUrl}/auth`,
      refreshUrl: `${baseUrl}/oauth/v2/token`,
      refreshToken: REFRESH,
      ...extra,
    },
    quietLogger()
  );
}

export function zohoService(baseUrl: string, extra: { timeoutMs?: number } = {}): ZohoOAuth {
  return new ZohoOAuth(
    {
      clientId: 'client-id',
      clientSecret: SECRET,
      accountsDomain: baseUrl,
      allowCustomAccountsDomain: true,
      refreshToken: REFRESH,
      ...extra,
    },
    quietLogger()
  );
}
