import { ConfigError } from '../errors';
import type { ZohoDataCenter } from '../types';

/**
 * Zoho accounts servers per data centre.
 *
 * Sources (verified 2026-12-02):
 * - https://www.zoho.com/developer/oauth/multi-dc-support.html
 * - https://accounts.zoho.com/oauth/serverinfo
 *
 * Note: Canada is `accounts.zohocloud.ca` (not `accounts.zoho.ca`).
 */
export const ZOHO_ACCOUNTS_DOMAINS: Readonly<Record<ZohoDataCenter, string>> = Object.freeze({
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

const KNOWN_HOSTS = new Set(Object.values(ZOHO_ACCOUNTS_DOMAINS));

/**
 * Return the accounts host for a Zoho data centre code (e.g. "in" -> "accounts.zoho.in").
 */
export function getZohoAccountsDomain(dataCenter: ZohoDataCenter): string {
  const domain = ZOHO_ACCOUNTS_DOMAINS[dataCenter];
  if (!domain) {
    throw new ConfigError(
      `Unknown Zoho data centre "${String(dataCenter)}". Expected one of: ${Object.keys(ZOHO_ACCOUNTS_DOMAINS).join(', ')}`
    );
  }
  return domain;
}

/**
 * Whether a host (or URL) is a known Zoho accounts server.
 */
export function isZohoAccountsDomain(domainOrUrl: string): boolean {
  try {
    return KNOWN_HOSTS.has(parseHost(domainOrUrl).host);
  } catch {
    return false;
  }
}

function parseHost(domainOrUrl: string): { origin: string; host: string } {
  const trimmed = domainOrUrl.trim().replace(/\/+$/, '');
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(withScheme);
  return { origin: url.origin, host: url.host.toLowerCase() };
}

/**
 * Normalise and validate a Zoho accounts domain or URL, returning the base URL
 * (e.g. "accounts.zoho.in" -> "https://accounts.zoho.in").
 *
 * Throws `ConfigError` for anything that is not a known Zoho accounts server over HTTPS,
 * unless `allowCustom` is true.
 */
export function resolveZohoAccountsUrl(domainOrUrl: string, allowCustom = false): string {
  let parsed: { origin: string; host: string };
  try {
    parsed = parseHost(domainOrUrl);
  } catch {
    throw new ConfigError(`Invalid Zoho accounts domain "${domainOrUrl}"`);
  }
  if (allowCustom) {
    return parsed.origin;
  }
  if (!parsed.origin.startsWith('https://') || !KNOWN_HOSTS.has(parsed.host)) {
    throw new ConfigError(
      `"${domainOrUrl}" is not a known Zoho accounts server. Use one of: ${[...KNOWN_HOSTS].join(', ')} ` +
        '(or set allowCustomAccountsDomain: true).'
    );
  }
  return `https://${parsed.host}`;
}

/**
 * Parsed Zoho OAuth redirect parameters.
 */
export interface ZohoCallbackParams {
  code?: string;
  state?: string;
  error?: string;
  /** Data centre code of the user, e.g. "in" */
  location?: string;
  /** Accounts server of the user's data centre, e.g. "https://accounts.zoho.in" */
  accountsServer?: string;
}

/**
 * Parse the query string of a Zoho OAuth redirect.
 * Accepts a full URL, a query string ("?code=..."), or URLSearchParams.
 */
export function parseZohoCallback(input: string | URLSearchParams): ZohoCallbackParams {
  let params: URLSearchParams;
  if (input instanceof URLSearchParams) {
    params = input;
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    params = new URL(input).searchParams;
  } else {
    params = new URLSearchParams(input.startsWith('?') ? input.slice(1) : input);
  }
  const get = (key: string): string | undefined => params.get(key) ?? undefined;
  return {
    code: get('code'),
    state: get('state'),
    error: get('error'),
    location: get('location'),
    accountsServer: get('accounts-server'),
  };
}
