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

## Usage

Every example follows the same three steps:

1. Create an **auth** object that describes your OAuth app.
2. Create a **connector** from it, plus a storage strategy if you want tokens saved.
3. Call **`getAccessToken()`** before each API call. The connector caches the token and refreshes it when it expires.

No refresh token yet? **[Getting started](./docs/getting-started.md)** shows how to get one (Zoho Self Client or the full authorization-code flow).

### 1. OAuth (any OAuth 2.0 provider)

```typescript
import { Connector, OAuth } from 'oauth-connector';

const auth = new OAuth({
  clientId: process.env.CLIENT_ID!,
  clientSecret: process.env.CLIENT_SECRET!,
  authUrl: 'https://provider.example.com/oauth/authorize',
  refreshUrl: 'https://provider.example.com/oauth/token',
  refreshToken: process.env.REFRESH_TOKEN!,
});

const connector = new Connector(auth);

const token = await connector.getAccessToken();

await fetch('https://api.provider.example.com/me', {
  headers: { Authorization: `Bearer ${token}` },
});
```

### 2. OAuth with a storage strategy

Without storage, the access token lives in memory and is fetched again after a restart. Add a storage strategy to keep it.

**Local file**

```typescript
import { Connector, OAuth, LocalStorageStrategy } from 'oauth-connector';

const auth = new OAuth({ /* same as above */ });

const storage = new LocalStorageStrategy({
  filePath: './.tokens/token.json',                // add to .gitignore
  encryptionKey: process.env.TOKEN_ENCRYPTION_KEY, // optional, recommended
});

const connector = new Connector(auth, storage);
const token = await connector.getAccessToken();
```

**Remote (database, Redis, S3...)**

```typescript
import { Connector, OAuth, RemoteStorageStrategy } from 'oauth-connector';

const auth = new OAuth({ /* same as above */ });

const storage = new RemoteStorageStrategy({
  onUpload: async tokenData => db.tokens.save('my-app', tokenData),
  onDownload: async () => db.tokens.find('my-app'), // TokenData, or null if nothing saved
  onDelete: async () => db.tokens.remove('my-app'),
  encryptionKey: process.env.TOKEN_ENCRYPTION_KEY,
});

const connector = new Connector(auth, storage);
const token = await connector.getAccessToken();
```

### 3. Zoho

`ZohoOAuth` already knows Zoho's URLs. Just pick your data centre.

```typescript
import { Connector, ZohoOAuth } from 'oauth-connector';

const zohoAuth = new ZohoOAuth({
  clientId: process.env.ZOHO_CLIENT_ID!,
  clientSecret: process.env.ZOHO_CLIENT_SECRET!,
  dataCenter: 'us', // us | eu | in | au | jp | ca | sa | uk | ae | sg
  refreshToken: process.env.ZOHO_REFRESH_TOKEN!,
});

const zoho = new Connector(zohoAuth);

const token = await zoho.getAccessToken();

await fetch('https://www.zohoapis.com/crm/v8/Leads', {
  headers: { Authorization: `Zoho-oauthtoken ${token}` },
});
```

### 4. Zoho with a storage strategy

Same storage strategies as above.

```typescript
import { Connector, ZohoOAuth, LocalStorageStrategy, RemoteStorageStrategy } from 'oauth-connector';

const zohoAuth = new ZohoOAuth({ /* same as above */ });

// Local file
const zoho = new Connector(
  zohoAuth,
  new LocalStorageStrategy({ filePath: './.tokens/zoho.json' })
);

// or remote
const zohoRemote = new Connector(
  zohoAuth,
  new RemoteStorageStrategy({
    onUpload: async tokenData => db.tokens.save('zoho', tokenData),
    onDownload: async () => db.tokens.find('zoho'),
    onDelete: async () => db.tokens.remove('zoho'),
  })
);

const token = await zoho.getAccessToken();
```

### 5. Zoho Catalyst (save tokens in Catalyst Cache)

This works only inside Catalyst Functions and AppSail. The cache is accessed with the incoming request's credentials, so the connector is created inside the handler. Keep `zohoAuth` outside it.

```typescript
import { Connector, ZohoOAuth, CatalystCacheStorageStrategy } from 'oauth-connector';

const zohoAuth = new ZohoOAuth({
  clientId: process.env.ZOHO_CLIENT_ID!,
  clientSecret: process.env.ZOHO_CLIENT_SECRET!,
  dataCenter: 'in',
  refreshToken: process.env.ZOHO_REFRESH_TOKEN!,
});

app.get('/leads', async (req, res) => {
  const storage = new CatalystCacheStorageStrategy({
    httpReq: req,
    key: 'zoho-token',
  });
  const zoho = new Connector(zohoAuth, storage);

  const token = await zoho.getAccessToken();
  const leads = await fetch('https://www.zohoapis.in/crm/v8/Leads', {
    headers: { Authorization: `Zoho-oauthtoken ${token}` },
  });
  res.json(await leads.json());
});
```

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

