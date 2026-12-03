# OAuth Connector SDK

A zero-dependency Node.js SDK for OAuth 2.0 token management: automatic single-flight refresh, typed errors, Zoho multi-data-centre support, and pluggable persistence (memory, local file, any remote store, Zoho Catalyst Cache).

[![CI](https://github.com/muthaiyanmani/oauth-connector/actions/workflows/ci.yml/badge.svg)](https://github.com/muthaiyanmani/oauth-connector/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/oauth-connector)](https://www.npmjs.com/package/oauth-connector)
[![npm downloads](https://img.shields.io/npm/dm/oauth-connector)](https://www.npmjs.com/package/oauth-connector)
[![types](https://img.shields.io/npm/types/oauth-connector)](https://www.npmjs.com/package/oauth-connector)
[![bundle size](https://img.shields.io/bundlephobia/minzip/oauth-connector)](https://bundlephobia.com/package/oauth-connector)
[![License](https://img.shields.io/github/license/muthaiyanmani/oauth-connector)](https://github.com/muthaiyanmani/oauth-connector/blob/main/LICENSE)

## Features

- 🔄 **Automatic Token Refresh**: refresh when expired or within a grace period; concurrent callers share **one** refresh request (single-flight)
- 🧯 **Typed Errors**: `InvalidGrantError`, `TimeoutError`, ... with stable `code`s; Zoho's HTTP 200 error bodies are detected
- 🌍 **Zoho Multi-DC**: `dataCenter: 'in'`, validated accounts domains, `accounts-server` callback handling
- 🔐 **Optional Persistence**: local file, remote storage (S3, Redis, DB...), or Zoho Catalyst Cache
- 🔒 **Encryption Support**: AES-256-GCM encryption for stored tokens
- ⏱️ **Timeouts & Cancellation**: 15 s default timeout, `AbortSignal` support
- 🙈 **Secret Redaction**: client secrets, tokens and codes never reach logs or error messages
- 🔁 **Background Sync**: optional interval refresh (timer never keeps the process alive)
- 🤖 **AI-ready docs**: [`AGENTS.md`](./AGENTS.md), [`llms.txt`](./llms.txt) and [`docs/`](./docs) ship inside the npm package

## Installation

```bash
npm install oauth-connector
```

## Quick Start

```typescript
import { Connector, ZohoOAuth } from 'oauth-connector';

// Create once (module scope) and reuse: the cache and shared refresh live on this object
const zoho = new Connector(
  new ZohoOAuth({
    clientId: process.env.ZOHO_CLIENT_ID!,
    clientSecret: process.env.ZOHO_CLIENT_SECRET!,
    dataCenter: 'us', // us | eu | in | au | jp | ca | sa | uk | ae | sg
    refreshToken: process.env.ZOHO_REFRESH_TOKEN!,
  }),
  undefined, // optional storage strategy; omitted = in-memory only
  { graceExpiryTimeInSecs: 60 }
);

// Before each API call
const token = await zoho.getAccessToken();
await fetch('https://www.zohoapis.com/crm/v8/Leads', {
  headers: { Authorization: `Zoho-oauthtoken ${token}` },
});
```

No refresh token yet? **[Getting started](./docs/getting-started.md)** shows how to get one (Zoho Self Client or the full authorization-code flow) and how to call the API on the user's data centre.

### Options and callbacks

Everything can be passed in one options object:

```typescript
import { Connector, isOAuthConnectorError } from 'oauth-connector';

const zoho = new Connector(service, storage, {
  graceExpiryTimeInSecs: 60,       // refresh 60 s before expiry
  onTokenRefreshed: token => console.log('refreshed, expires', new Date(token.expiresAt)),
  onTokenError: error => {
    // e.g. INVALID_GRANT: ask the user to reconnect
    console.error('token error', isOAuthConnectorError(error) ? error.code : error.message);
  },
  logger: pino(),                   // any console-like logger; secrets are redacted first
  debug: true,                      // debug lines from the connector, service and storage
});
```

A service or strategy built without its own logger uses the logger of the first connector it is
passed to. When several connectors share one service, pass a `Logger` to the service directly if
you need different output.

### Local File Strategy

```typescript
import { Connector, LocalStorageStrategy, ZohoOAuth } from 'oauth-connector';

const storage = new LocalStorageStrategy({
  filePath: './.tokens/zoho.json', // written with 0600 permissions; add to .gitignore
  encryptionKey: process.env.TOKEN_ENCRYPTION_KEY,
});

const zoho = new Connector(
  new ZohoOAuth({
    clientId: process.env.ZOHO_CLIENT_ID!,
    clientSecret: process.env.ZOHO_CLIENT_SECRET!,
    dataCenter: 'us',
    refreshToken: process.env.ZOHO_REFRESH_TOKEN!,
  }),
  storage
);

const token = await zoho.getAccessToken();
```

### Remote Strategy

Store tokens anywhere (S3, Redis, a database) with three callbacks:

```typescript
import { Connector, RemoteStorageStrategy, ZohoOAuth } from 'oauth-connector';
import type { TokenData } from 'oauth-connector';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

const s3 = new S3Client({ region: 'us-east-1' });
const object = { Bucket: 'my-token-bucket', Key: 'tokens.json' };

const storage = new RemoteStorageStrategy({
  onUpload: async (tokenData: TokenData) => {
    await s3.send(new PutObjectCommand({ ...object, Body: JSON.stringify(tokenData) }));
  },
  onDownload: async (): Promise<TokenData | null> => {
    try {
      const response = await s3.send(new GetObjectCommand(object));
      return JSON.parse(await response.Body!.transformToString());
    } catch (error) {
      if ((error as { name?: string }).name === 'NoSuchKey') return null; // nothing stored yet
      throw error; // anything else is a real failure, not "no token"
    }
  },
  onDelete: async () => {
    await s3.send(new DeleteObjectCommand(object));
  },
  encryptionKey: process.env.TOKEN_ENCRYPTION_KEY,
});

const zoho = new Connector(new ZohoOAuth({ /* ... */ dataCenter: 'us' }), storage);
```

### Catalyst Cache Strategy
> Note: This works only in Catalyst Functions and AppSail.

The strategy authenticates with the incoming request's Catalyst headers, so the connector is created per request. Create the `ZohoOAuth` service once and share it.

```typescript
import { Connector, CatalystCacheStorageStrategy, ZohoOAuth } from 'oauth-connector';
import express from 'express';

const zohoService = new ZohoOAuth({
  clientId: process.env.ZOHO_CLIENT_ID!,
  clientSecret: process.env.ZOHO_CLIENT_SECRET!,
  dataCenter: 'in',
  refreshToken: process.env.ZOHO_REFRESH_TOKEN!, // the cache entry expires; this is the long-term source
});

const app = express();

app.post('/api/oauth', async (req, res) => {
  const storage = new CatalystCacheStorageStrategy({
    httpReq: req,
    key: 'oauth-token',
    expiryInHours: 1, // Optional: 1-48, default 1
    encryptionKey: process.env.TOKEN_ENCRYPTION_KEY, // Optional
  });
  const connector = new Connector(zohoService, storage);

  const token = await connector.getAccessToken();
  const leads = await fetch('https://www.zohoapis.in/crm/v8/Leads', {
    headers: { Authorization: `Zoho-oauthtoken ${token}` },
  });
  res.json(await leads.json());
});
```

If the cache can't be read (an outage, or the wrong `encryptionKey`), `getAccessToken()` throws `StorageError` and does not refresh. That stops an outage from causing a refresh on every request. Saves that fail are logged and ignored.

### Zoho data centres and multi-DC apps

```typescript
import { Connector, ZohoOAuth } from 'oauth-connector';

const zoho = new ZohoOAuth({
  clientId: process.env.ZOHO_CLIENT_ID!,
  clientSecret: process.env.ZOHO_CLIENT_SECRET!,
  dataCenter: 'in', // us | eu | in | au | jp | ca | sa | uk | ae | sg
});
const connector = new Connector(zoho, storage);

// OAuth callback: exchange the code at the user's data centre
const { code, accountsServer, error } = ZohoOAuth.parseCallback(req.url);
if (error || !code) throw new Error(`Zoho authorization failed: ${error ?? 'missing code'}`);
const tokens = await connector.exchangeCodeForTokens(code, REDIRECT_URI, { accountsServer });
// tokens.accountsServer is stored with the token: refreshes go to the user's DC, even after a restart
```

Unknown accounts domains throw `ConfigError`. Canada is `accounts.zohocloud.ca`. See [docs/zoho.md](./docs/zoho.md).

### Error handling

```typescript
import { isOAuthConnectorError } from 'oauth-connector';

try {
  await connector.getAccessToken();
} catch (error) {
  if (isOAuthConnectorError(error) && error.code === 'INVALID_GRANT') {
    // refresh token revoked or expired: ask the user to reconnect
  }
}
```

| Code | Meaning |
|---|---|
| `INVALID_GRANT` | Refresh token / code invalid, expired, used or revoked (incl. Zoho HTTP 200 `invalid_code`) |
| `INVALID_CLIENT` | Client credentials rejected |
| `RATE_LIMITED` | Provider throttling (HTTP 429, Zoho "Access Denied") |
| `TOKEN_REQUEST_FAILED` | Other token endpoint errors |
| `NO_REFRESH_TOKEN` | Nothing to refresh with |
| `STORAGE_ERROR` | Stored token could not be read (e.g. wrong `encryptionKey`, Catalyst cache outage) |
| `TIMEOUT` / `ABORTED` / `NETWORK_ERROR` | Transport problems |
| `INVALID_CONFIG` | Bad configuration (e.g. unknown Zoho domain) |

Full list: [docs/errors.md](./docs/errors.md).

## API Reference

Start here: [docs/getting-started.md](./docs/getting-started.md). Full reference: [docs/api-reference.md](./docs/api-reference.md). Upgrading from 0.0.x: [docs/migration.md](./docs/migration.md).

### Connector

Main class that orchestrates OAuth service and persistence strategy.

#### Constructor

```typescript
new Connector(
  oauthService: OAuthService,
  storageStrategy?: StorageStrategy, // Optional
  options?: ConnectorOptions
)
```

#### Options

```typescript
interface ConnectorOptions {
  graceExpiryTimeInSecs?: number;   // Seconds - refresh token when expiresAt - graceExpiryTimeInSecs is reached (default: 0, 60 recommended)
  backgroundSyncIntervalInSecs?: number;  // Seconds between background syncs (if provided, sync is enabled)
  onTokenRefreshed?: (token: TokenData) => void | Promise<void>;
  onTokenError?: (error: Error) => void | Promise<void>;
  onFetchingAccessToken?: () => void | Promise<void>;
  logger?: LoggerLike;              // console-like ({ debug, info, warn, error }); default console
  debug?: boolean;                  // Enable debug logging
  instanceId?: string;              // Prefix for log lines
}
```

#### Methods

- `getAccessToken({ signal? }): Promise<string>` - Get access token (auto-refreshes if expired). Uses in-memory cache; concurrent calls share one refresh.
- `getAccessTokenResult({ signal? }): Promise<{ accessToken, tokenData, refreshed }>` - Same, plus whether a refresh happened
- `refreshToken({ signal? }): Promise<TokenData>` - Manually refresh token
- `getAuthorizationUrl(redirectUri, scopes?): string` - Consent URL for the initial OAuth flow
- `exchangeCodeForTokens(code, redirectUri, { accountsServer?, signal? }): Promise<TokenData>` - Exchange an authorization code and store the tokens
- `getTokenData(): Promise<TokenData | null>` - Current token data
- `deleteToken(): Promise<void>` - Delete stored token and clear cache
- `destroy(): void` - Cleanup resources (stops background sync and clears cache)

#### Callbacks

Pass them in `options` (above), or assign them later:

```typescript
connector.onFetchingAccessToken = () => {
  console.log('Fetching token...');
};

// Fires once per real refresh (foreground, manual or background)
connector.onTokenRefreshed = (token: TokenData) => {
  console.log('Token refreshed, expires at', new Date(token.expiresAt));
};

// Fires on failures, including code exchange and background sync failures
connector.onTokenError = (error: Error) => {
  console.error('Token error:', error);
};
```

**Note:** If no storage strategy is provided, the connector uses in-memory caching only. Tokens are cached for performance but not persisted across restarts.

## For AI coding assistants

The package ships [`AGENTS.md`](./AGENTS.md) (also at `dist/AGENTS.md`), [`llms.txt`](./llms.txt) and the [`docs/`](./docs) folder, so assistants can read `node_modules/oauth-connector/AGENTS.md` for usage rules, quickstarts and error codes.

## Security

Please report vulnerabilities privately; see [SECURITY.md](./SECURITY.md).

## Contributing

Contributions are welcome! Please read our [Contributing Guide](CONTRIBUTING.md) for details on our code of conduct and the process for submitting pull requests.

## Repository Links

- **GitHub**: [https://github.com/muthaiyanmani/oauth-connector](https://github.com/muthaiyanmani/oauth-connector)
- **Issues**: [https://github.com/muthaiyanmani/oauth-connector/issues](https://github.com/muthaiyanmani/oauth-connector/issues)
- **npm**: [https://www.npmjs.com/package/oauth-connector](https://www.npmjs.com/package/oauth-connector)

## Development

### Build

```bash
npm run build
```

### Test

```bash
npm test               # vitest
npm run test:coverage
npm run typecheck
npm run check:package  # publint + are-the-types-wrong
```

### Lint

```bash
npm run lint
npm run lint:fix
```

### Format

```bash
npm run format
```

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

