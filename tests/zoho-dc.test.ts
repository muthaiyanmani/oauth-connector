import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ConfigError,
  Connector,
  RemoteStorageStrategy,
  TokenData,
  ZOHO_ACCOUNTS_DOMAINS,
  ZohoOAuth,
  getZohoAccountsDomain,
  isZohoAccountsDomain,
  parseZohoCallback,
  resolveZohoAccountsUrl,
} from '../src';
import { json, MockServer, startMockServer } from './helpers/mock-server';
import { quietLogger } from './helpers/fixtures';

describe('Zoho data centres', () => {
  it('maps every data centre to the documented accounts server', () => {
    expect(ZOHO_ACCOUNTS_DOMAINS).toEqual({
      us: 'accounts.zoho.com',
      eu: 'accounts.zoho.eu',
      in: 'accounts.zoho.in',
      au: 'accounts.zoho.com.au',
      jp: 'accounts.zoho.jp',
      ca: 'accounts.zohocloud.ca',
      sa: 'accounts.zoho.sa',
      uk: 'accounts.zoho.uk',
      ae: 'accounts.zoho.ae',
      sg: 'accounts.zoho.sg',
    });
    expect(getZohoAccountsDomain('ca')).toBe('accounts.zohocloud.ca');
  });

  it.each([
    ['accounts.zoho.in', 'https://accounts.zoho.in'],
    ['https://accounts.zoho.eu/', 'https://accounts.zoho.eu'],
    ['ACCOUNTS.ZOHO.COM.AU', 'https://accounts.zoho.com.au'],
  ])('normalises %s', (input, expected) => {
    expect(resolveZohoAccountsUrl(input)).toBe(expected);
  });

  it.each([
    'accounts.zoho.ca',
    'evil.example.com',
    'http://accounts.zoho.com',
    'accounts.zoho.com.evil.io',
    '',
  ])('rejects %s', input => {
    expect(() => resolveZohoAccountsUrl(input)).toThrow(ConfigError);
  });

  it('isZohoAccountsDomain checks the allow-list', () => {
    expect(isZohoAccountsDomain('https://accounts.zoho.sa')).toBe(true);
    expect(isZohoAccountsDomain('accounts.zoho.ca')).toBe(false);
  });

  it('builds URLs from dataCenter', () => {
    const zoho = new ZohoOAuth(
      { clientId: 'c', clientSecret: 's', dataCenter: 'ca' },
      quietLogger()
    );
    expect(zoho.getAuthorizationUrl('https://app/cb')).toMatch(
      /^https:\/\/accounts\.zohocloud\.ca\/oauth\/v2\/auth\?/
    );
    expect(zoho.getTokenUrl()).toBe('https://accounts.zohocloud.ca/oauth/v2/token');
  });

  it('keeps accepting the existing accountsDomain config', () => {
    const zoho = new ZohoOAuth(
      { clientId: 'c', clientSecret: 's', accountsDomain: 'accounts.zoho.in' },
      quietLogger()
    );
    expect(zoho.getTokenUrl()).toBe('https://accounts.zoho.in/oauth/v2/token');
  });

  it('throws ConfigError for an unknown domain or missing config', () => {
    expect(
      () => new ZohoOAuth({ clientId: 'c', clientSecret: 's', accountsDomain: 'zoho.evil.com' })
    ).toThrow(ConfigError);
    expect(() => new ZohoOAuth({ clientId: 'c', clientSecret: 's' })).toThrow(ConfigError);
  });

  it('parses the OAuth redirect', () => {
    expect(
      parseZohoCallback(
        'https://app/cb?code=1000.abc&location=in&accounts-server=https%3A%2F%2Faccounts.zoho.in&state=xyz'
      )
    ).toEqual({
      code: '1000.abc',
      state: 'xyz',
      error: undefined,
      location: 'in',
      accountsServer: 'https://accounts.zoho.in',
    });
    expect(ZohoOAuth.parseCallback('?error=access_denied').error).toBe('access_denied');
  });
});

describe('accounts-server handling', () => {
  let appDc: MockServer;
  let userDc: MockServer;
  beforeEach(async () => {
    appDc = await startMockServer((_req, res) => json(res, 200, { error: 'invalid_code' }));
    userDc = await startMockServer((req, res) =>
      json(res, 200, {
        access_token: req.body.includes('grant_type=authorization_code') ? 'FIRST' : 'REFRESHED',
        refresh_token: 'RT',
        api_domain: 'https://www.zohoapis.in',
        expires_in: 1,
      })
    );
  });
  afterEach(async () => {
    await appDc.close();
    await userDc.close();
  });

  it('exchanges the code at the user data centre and keeps refreshing there', async () => {
    const zoho = new ZohoOAuth(
      {
        clientId: 'c',
        clientSecret: 's',
        accountsDomain: appDc.url,
        allowCustomAccountsDomain: true,
      },
      quietLogger()
    );
    const connector = new Connector(zoho);
    const data = await connector.exchangeCodeForTokens('code', 'https://app/cb', {
      accountsServer: userDc.url,
    });
    expect(data.accessToken).toBe('FIRST');
    expect(data.accountsServer).toBe(userDc.url);
    expect(data.apiDomain).toBe('https://www.zohoapis.in');

    // expires_in: 1 -> already inside 0s grace soon; force a refresh
    const refreshed = await connector.refreshToken();
    expect(refreshed.accessToken).toBe('REFRESHED');
    expect(appDc.requests).toHaveLength(0);
    expect(userDc.requests).toHaveLength(2);
  });

  it('refreshes a stored token at the data centre that issued it after a restart', async () => {
    let stored: TokenData | null = null;
    const storage = (): RemoteStorageStrategy =>
      new RemoteStorageStrategy(
        { onUpload: async d => void (stored = d), onDownload: async () => stored },
        quietLogger()
      );
    const appConfig = {
      clientId: 'c',
      clientSecret: 's',
      accountsDomain: appDc.url,
      allowCustomAccountsDomain: true,
    };

    const first = new Connector(new ZohoOAuth(appConfig, quietLogger()), storage());
    await first.exchangeCodeForTokens('code', 'https://app/cb', { accountsServer: userDc.url });

    // New process: fresh service configured for the app's own DC, same storage
    const second = new Connector(new ZohoOAuth(appConfig, quietLogger()), storage());
    const refreshed = await second.refreshToken();
    expect(refreshed.accessToken).toBe('REFRESHED');
    expect(refreshed.accountsServer).toBe(userDc.url);
    expect(appDc.requests).toHaveLength(0);
  });

  it('does not repoint a shared service when exchanging a code', async () => {
    const zoho = new ZohoOAuth(
      {
        clientId: 'c',
        clientSecret: 's',
        accountsDomain: appDc.url,
        allowCustomAccountsDomain: true,
      },
      quietLogger()
    );
    await zoho.exchangeCodeForTokens('code', 'https://app/cb', { accountsServer: userDc.url });
    expect(zoho.getTokenUrl()).toBe(`${appDc.url}/oauth/v2/token`);
  });

  it('leaves redirect_uri out when it is empty (Self Client)', async () => {
    const zoho = new ZohoOAuth(
      {
        clientId: 'c',
        clientSecret: 's',
        accountsDomain: userDc.url,
        allowCustomAccountsDomain: true,
      },
      quietLogger()
    );
    await zoho.exchangeCodeForTokens('code', '');
    expect(userDc.requests[0].body).not.toContain('redirect_uri');
  });

  it('rejects an accounts-server that is not a Zoho data centre', async () => {
    const zoho = new ZohoOAuth(
      { clientId: 'c', clientSecret: 's', dataCenter: 'us' },
      quietLogger()
    );
    await expect(
      zoho.exchangeCodeForTokens('code', 'https://app/cb', {
        accountsServer: 'https://evil.example',
      })
    ).rejects.toBeInstanceOf(ConfigError);
  });
});
