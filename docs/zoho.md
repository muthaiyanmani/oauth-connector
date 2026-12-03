# Zoho guide

## Data centres

Zoho stores each account in one data centre (DC). OAuth requests must go to that DC's accounts
server. Verified against https://www.zoho.com/developer/oauth/multi-dc-support.html and
https://accounts.zoho.com/oauth/serverinfo (2026-12-02).

| `dataCenter` | Accounts server |
|---|---|
| `us` | `https://accounts.zoho.com` |
| `eu` | `https://accounts.zoho.eu` |
| `in` | `https://accounts.zoho.in` |
| `au` | `https://accounts.zoho.com.au` |
| `jp` | `https://accounts.zoho.jp` |
| `ca` | `https://accounts.zohocloud.ca` |
| `sa` | `https://accounts.zoho.sa` |
| `uk` | `https://accounts.zoho.uk` |
| `ae` | `https://accounts.zoho.ae` |
| `sg` | `https://accounts.zoho.sg` |

Call Zoho APIs on the `api_domain` Zoho returns with the token (`tokenData.apiDomain`).

```ts
new ZohoOAuth({ clientId, clientSecret, dataCenter: 'in', refreshToken });
// or, equivalently (validated):
new ZohoOAuth({ clientId, clientSecret, accountsDomain: 'accounts.zoho.in', refreshToken });
```

An `accountsDomain` that is not in the table throws `ConfigError` (`INVALID_CONFIG`). This stops the
client secret being sent to a mistyped or attacker-controlled host. Use
`allowCustomAccountsDomain: true` only for tests or proxies.

## Self client (server-to-server, single org)

1. In https://api-console.zoho.com create a **Self Client**, generate a grant code with your scopes.
2. Exchange it within its validity window:

```ts
const connector = new Connector(new ZohoOAuth({ clientId, clientSecret, dataCenter: 'in' }), storage);
const tokens = await connector.exchangeCodeForTokens(grantCode, REDIRECT_URI); // the redirect URI registered for the client
// tokens.refreshToken: store it (secret manager / env); Zoho shows it only once
```

3. From then on, `connector.getAccessToken()`.

## Server-based app (multi-user, multi-DC)

```ts
// 1. Redirect the user
res.redirect(connector.getAuthorizationUrl(REDIRECT_URI, ['ZohoCRM.modules.ALL']));

// 2. Callback
const { code, accountsServer, location, error } = ZohoOAuth.parseCallback(req.url);
if (error || !code) throw new Error(error ?? 'missing code');
const tokens = await connector.exchangeCodeForTokens(code, REDIRECT_URI, { accountsServer });
// The exchange goes to the user's DC (validated against the table). tokens.accountsServer and
// tokens.apiDomain are saved with the token by your storage strategy.

// 3. Later / after restart: the same shared ZohoOAuth works for every user
const userConnector = new Connector(zoho, storageForUser);
// Refreshes read tokenData.accountsServer and go to the user's DC, whatever dataCenter `zoho` was built with.
```

`exchangeCodeForTokens` never changes the shared `ZohoOAuth` instance, so a callback from one user
can't redirect another user's refreshes.

Enable the DCs you need in the client's **Settings** tab in the API console (Multi DC support). If you use per-DC client
secrets, use the secret for the user's DC (otherwise expect `INVALID_CLIENT`).

## Limits (from Zoho's docs)

- Max **10 access tokens per refresh token in 10 minutes**; beyond that Zoho answers
  `"error": "Access Denied"` → `RATE_LIMITED`.
- Max 20 refresh tokens per user; generating a 21st silently revokes the oldest → `INVALID_GRANT`.
- Access tokens last 1 hour. Grant codes are single-use and short-lived.

oauth-connector's cache and single-flight refresh keep one Connector to at most one refresh per
expiry. Reuse Connectors.

## Error bodies with HTTP 200

Zoho's token endpoint returns HTTP 200 with `{"error":"invalid_code"}` for expired/used codes and
revoked refresh tokens. oauth-connector treats any body with `error` (or without `access_token`)
as a failure and throws `InvalidGrantError`; it never caches it.

## Catalyst

Use `CatalystCacheStorageStrategy` in Catalyst Functions / AppSail. Create `ZohoOAuth` once and
a `Connector` per request. See [storage.md](./storage.md#catalyst-cache).
