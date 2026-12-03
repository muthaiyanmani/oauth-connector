/**
 * Keys whose values must never appear in logs or error messages.
 */
const SENSITIVE_KEYS = [
  'client_secret',
  'clientSecret',
  'refresh_token',
  'refreshToken',
  'access_token',
  'accessToken',
  'id_token',
  'code',
  'code_verifier',
  'password',
  'encryptionKey',
];

const KEY_GROUP = SENSITIVE_KEYS.join('|');

// key=value in query strings / form bodies
const FORM_PATTERN = new RegExp(`(^|[?&\\s])(${KEY_GROUP})=([^&\\s]*)`, 'g');
// "key": "value" in JSON
const JSON_PATTERN = new RegExp(`("(?:${KEY_GROUP})"\\s*:\\s*)"[^"]*"`, 'g');
// Authorization headers
const BEARER_PATTERN = /\b(Bearer|Zoho-oauthtoken)\s+[A-Za-z0-9._~+/=-]+/gi;

export const REDACTED = '[REDACTED]';

/**
 * Replace secrets (client_secret, refresh_token, access_token, code, bearer tokens, ...)
 * in a string with `[REDACTED]`.
 */
export function redact(input: string): string {
  if (!input) {
    return input;
  }
  return input
    .replace(FORM_PATTERN, (_m, pre: string, key: string) => `${pre}${key}=${REDACTED}`)
    .replace(JSON_PATTERN, (_m, pre: string) => `${pre}"${REDACTED}"`)
    .replace(BEARER_PATTERN, (_m, scheme: string) => `${scheme} ${REDACTED}`);
}

/**
 * Redact any value for logging. Objects are JSON-serialised first.
 */
export function redactValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return redact(value);
  }
  if (value instanceof Error) {
    return redact(`${value.name}: ${value.message}`);
  }
  if (value && typeof value === 'object') {
    try {
      return redact(JSON.stringify(value));
    } catch {
      return '[Unserializable]';
    }
  }
  return value;
}

/**
 * Strip the query string from a URL for safe logging.
 */
export function safeUrl(url: string): string {
  const idx = url.indexOf('?');
  return idx === -1 ? url : `${url.slice(0, idx)}?${REDACTED}`;
}
