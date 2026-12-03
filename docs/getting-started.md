# Getting started

This guide goes from nothing to an authenticated API call in three steps:

1. Get a refresh token, once.
2. Create one `Connector`.
3. Call `getAccessToken()` before each API request.

The examples use Zoho. Google and generic OAuth 2.0 providers work the same way; see
[the last section](#google-and-other-providers).

## 1. Install

```bash
npm install oauth-connector
```

You need Node.js 18 or later, running on a server. Do not ship this package to browsers: it uses
your client secret.

## 2. Get a refresh token

The SDK keeps an access token fresh, but it needs a refresh token to start from. How you get one
depends on who the token is for.

| You are building | Use |
|---|---|
| A backend, script or integration for **your own** Zoho org | [Self Client](#option-a-self-client-your-own-org) |
| An app where **each user** connects their own Zoho account | [Authorization-code flow](#option-b-authorization-code-flow-each-user-connects) |

### Option A: Self Client (your own org)

1. Open the [Zoho API Console](https://api-console.zoho.com) and create a **Self Client**.
2. On the **Generate Code** tab, enter your scopes (for example `ZohoCRM.modules.ALL`) and create a
   code. The code is valid for a few minutes only.
3. Exchange the code straight away with a one-off script:

```ts
// scripts/get-refresh-token.ts: run once, then delete the code
import { Connector, ZohoOAuth } from 'oauth-connector';

const connector = new Connector(
  new ZohoOAuth({
    clientId: process.env.ZOHO_CLIENT_ID!,
    clientSecret: process.env.ZOHO_CLIENT_SECRET!,
    dataCenter: 'us', // the DC your Zoho account lives in: us, eu, in, au, jp, ca, sa, uk, ae, sg
  })
);

// Self Clients have no redirect URI: pass '' and the SDK leaves redirect_uri out of the request
const tokens = await connector.exchangeCodeForTokens(process.argv[2], '');
console.log('ZOHO_REFRESH_TOKEN=' + tokens.refreshToken); // shown once: put it in your secret manager
```

Save the refresh token as `ZOHO_REFRESH_TOKEN` in your environment or secret manager. It does not
expire on its own.

### Option B: Authorization-code flow (each user connects)

Register your redirect URI in the API Console (a **Server-based Application**), then add two routes:

```ts
import express from 'express';
import { Connector, ZohoOAuth, RemoteStorageStrategy } from 'oauth-connector';

const REDIRECT_URI = 'https://your-app.example.com/oauth/zoho/callback';

// One service for the whole app (safe to share: each user's DC is kept on their token)
export const zohoService = new ZohoOAuth({
  clientId: process.env.ZOHO_CLIENT_ID!,
  clientSecret: process.env.ZOHO_CLIENT_SECRET!,
  dataCenter: 'us', // used for the consent screen; each user's own DC is used after that
});

const app = express();

// 1. Send the user to Zoho's consent screen
app.get('/oauth/zoho/start', (_req, res) => {
  res.redirect(zohoService.getAuthorizationUrl(REDIRECT_URI, ['ZohoCRM.modules.ALL']));
});

// 2. Zoho redirects back with ?code=...&accounts-server=...
app.get('/oauth/zoho/callback', async (req, res) => {
  const { code, accountsServer, error } = ZohoOAuth.parseCallback(req.originalUrl);
  if (error || !code) {
    return res.status(400).send(`Zoho authorization failed: ${error ?? 'missing code'}`);
  }

  const connector = connectorFor(req.user.id); // see step 3
  await connector.exchangeCodeForTokens(code, REDIRECT_URI, { accountsServer });
  res.redirect('/settings?zoho=connected');
});
```

Passing `accountsServer` matters. A user in the EU or India data centre must be authorized,
and refreshed, at their own data centre. The SDK records it on `tokenData.accountsServer` and uses
it for every later refresh, even after a restart.

## 3. Create one Connector and use it

A `Connector` pairs an OAuth service with a place to keep tokens. **Create it once and reuse it.**
Its in-memory cache, and the way it shares one refresh between concurrent callers, only work if it
lives longer than one request.

### Single org (Self Client)

```ts
// zoho.ts
import { Connector, ZohoOAuth, isOAuthConnectorError } from 'oauth-connector';

const zohoAuth = new ZohoOAuth({
  clientId: process.env.ZOHO_CLIENT_ID!,
  clientSecret: process.env.ZOHO_CLIENT_SECRET!,
  dataCenter: 'us',
  refreshToken: process.env.ZOHO_REFRESH_TOKEN!,
});

// No storage needed: the access token lives in memory, the refresh token comes from env
export const zoho = new Connector(zohoAuth);
```

Optional settings go in a third argument (pass `undefined` for storage if you don't use one):

```ts
export const zoho = new Connector(zohoAuth, undefined, {
  graceExpiryTimeInSecs: 60, // refresh a minute before expiry
  onTokenError: error =>
    console.error('Zoho token error', isOAuthConnectorError(error) ? error.code : error.message),
});
```

### One connector per user

Keep each user's tokens in your database with `RemoteStorageStrategy`, and cache one connector
per user:

```ts
const connectors = new Map<string, Connector>();

export function connectorFor(userId: string): Connector {
  let connector = connectors.get(userId);
  if (!connector) {
    connector = new Connector(
      zohoService, // the shared ZohoOAuth from step 2
      new RemoteStorageStrategy({
        onUpload: async tokens => db.oauthTokens.upsert(userId, tokens),
        onDownload: async () => db.oauthTokens.find(userId), // TokenData or null
        onDelete: async () => db.oauthTokens.remove(userId),
        encryptionKey: process.env.TOKEN_ENCRYPTION_KEY,
      }),
      { graceExpiryTimeInSecs: 60 }
    );
    connectors.set(userId, connector);
  }
  return connector;
}
```

### Call the API

```ts
const { accessToken, tokenData } = await zoho.getAccessTokenResult();

// Zoho: call the API domain of the user's data centre, and use the Zoho-oauthtoken scheme
const apiDomain = tokenData.apiDomain ?? 'https://www.zohoapis.com';
const response = await fetch(`${apiDomain}/crm/v8/Leads`, {
  headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
});
```

Call `getAccessToken()` (or `getAccessTokenResult()`) right before each request. It returns the
cached token and only goes to Zoho when the token is about to expire.

## 4. Handle errors

Every error the SDK throws has a stable `code`. The one to handle in product code is
`INVALID_GRANT`: the user revoked access, or the refresh token is no longer valid. Ask them to
connect again; retrying will not help.

```ts
import { isOAuthConnectorError } from 'oauth-connector';

try {
  const token = await zoho.getAccessToken();
} catch (error) {
  if (isOAuthConnectorError(error) && error.code === 'INVALID_GRANT') {
    await zoho.deleteToken();
    return redirectToReconnect();
  }
  throw error; // TIMEOUT, NETWORK_ERROR, RATE_LIMITED... check error.retryable
}
```

All codes: [errors.md](./errors.md).

## 5. Before production

- Load `clientSecret`, `refreshToken` and `encryptionKey` from your secret manager, never from source.
- Set `graceExpiryTimeInSecs: 60`.
- Reuse connectors. Zoho allows only 10 refreshes per refresh token per 10 minutes.
- Use `encryptionKey` for any storage outside the process (file, database, Redis, Catalyst Cache).
- Pass `logger` (for example your pino instance) to send the SDK's logs to your log pipeline.
  Secrets are redacted before they reach it. A shared service (like `zohoService`) logs through the
  first connector it was given to; pass it its own `Logger` if that matters.
- Using `backgroundSyncIntervalInSecs`? Call `connector.destroy()` on shutdown.

## Google and other providers

Only the service changes:

```ts
import { Connector, GoogleOAuth, OAuth } from 'oauth-connector';

const google = new Connector(
  new GoogleOAuth({
    clientId: process.env.GOOGLE_CLIENT_ID!,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    refreshUrl: 'https://oauth2.googleapis.com/token',
    refreshToken: process.env.GOOGLE_REFRESH_TOKEN,
  })
);

const other = new Connector(
  new OAuth({ clientId, clientSecret, authUrl, refreshUrl: tokenEndpointUrl, refreshToken })
);
```

Google uses `Authorization: Bearer <token>`. Next: [API reference](./api-reference.md) ·
[Storage](./storage.md) · [Zoho guide](./zoho.md).
