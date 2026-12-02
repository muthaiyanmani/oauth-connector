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
import type { ZohoOauthConfig } from 'oauth-connector';

const oauthConfig: ZohoOauthConfig = {
  clientId: 'your-client-id',
  clientSecret: 'your-client-secret',
  accountsDomain: 'accounts.zoho.com',
  refreshToken: 'initial-refresh-token'
};

const serviceConfig = new ZohoOAuth(oauthConfig);

// Create connector WITHOUT storage strategy (in-memory cache only)
const connector = new Connector(serviceConfig);

const token = await connector.getAccessToken();
console.log(token);
```

### Local File Strategy with Zoho

```typescript
import { Connector, LocalStorageStrategy, ZohoOAuth } from 'oauth-connector';
import type { ZohoOauthConfig } from 'oauth-connector';

const storageConfig = new LocalStorageStrategy({
  filePath: './tokens.json',
  encryptionKey: 'your-encryption-key',
});

const oauthConfig: ZohoOauthConfig = {
  clientId: 'your-client-id',
  clientSecret: 'your-client-secret',
  accountsDomain: 'accounts.zoho.com', // or dataCenter: 'us' | 'eu' | 'in' | 'au' | 'jp' | 'ca' | 'sa' | 'uk' | 'ae' | 'sg'
  refreshToken: 'initial-refresh-token'
};

const serviceConfig = new ZohoOAuth(oauthConfig);
const connector = new Connector(serviceConfig, storageConfig);

const token = await connector.getAccessToken();
console.log(token);
```

### Remote Strategy

```typescript
import { Connector, RemoteStorageStrategy, ZohoOAuth } from 'oauth-connector';
import type { ZohoOauthConfig, TokenData } from 'oauth-connector';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';

const s3Client = new S3Client({ region: 'us-east-1' });
const bucketName = 'my-token-bucket';

const storageConfig = new RemoteStorageStrategy({
  onUpload: async (tokenData: TokenData) => {
    await s3Client.send(new PutObjectCommand({
      Bucket: bucketName,
      Key: 'tokens.json',
      Body: JSON.stringify(tokenData),
    }));
  },
  onDownload: async (): Promise<TokenData | null> => {
   try{
      const response = await s3Client.send(new GetObjectCommand({
        Bucket: bucketName,
        Key: 'tokens.json',
      }));
      const data = await response.Body.transformToString();
      return JSON.parse(data);
   } catch{
      return null;
   }
  },
  encryptionKey: 'your-encryption-key',
});

const oauthConfig: ZohoOauthConfig = {
  clientId: 'your-client-id',
  clientSecret: 'your-client-secret',
  accountsDomain: 'accounts.zoho.com',
  refreshToken: 'initial-refresh-token',
};

const serviceConfig = new ZohoOAuth(oauthConfig);
const connector = new Connector(serviceConfig, storageConfig, {});
```

### Catalyst Cache Strategy
> Note: This will work only on Catalyst Function/Appsail.
```typescript
import { Connector, CatalystCacheStorageStrategy, ZohoOAuth } from 'oauth-connector';
import type { ZohoOauthConfig } from 'oauth-connector';
import { IncomingMessage } from 'http';
import express from 'express';

const app = express();

app.post('/api/oauth', async (req: express.Request, res: express.Response) => {
  const storageConfig = new CatalystCacheStorageStrategy({
    httpReq: req as IncomingMessage,
    key: 'oauth-token',
    expiryInHours: 1, // Optional: 1-48, default 1
    encryptionKey: 'your-encryption-key', // Optional
  });

  const oauthConfig: ZohoOauthConfig = {
    clientId: 'your-client-id',
    clientSecret: 'your-client-secret',
    accountsDomain: 'accounts.zoho.com',
    refreshToken: 'initial-refresh-token',
  };

  const serviceConfig = new ZohoOAuth(oauthConfig);
  const connector = new Connector(serviceConfig, storageConfig);

  const token = await connector.getAccessToken();
  res.json({ token });
});
```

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
const { code, accountsServer } = ZohoOAuth.parseCallback(req.url);
const tokens = await connector.exchangeCodeForTokens(code!, REDIRECT_URI, { accountsServer });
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
| `TIMEOUT` / `ABORTED` / `NETWORK_ERROR` | Transport problems |
| `INVALID_CONFIG` | Bad configuration (e.g. unknown Zoho domain) |

Full list: [docs/errors.md](./docs/errors.md).

## API Reference

Full reference: [docs/api-reference.md](./docs/api-reference.md). Upgrading from 0.0.x: [docs/migration.md](./docs/migration.md).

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
  instanceId?: string;              // Unique ID for multi-instance support
  backgroundSyncIntervalInSecs?: number;  // Seconds between background syncs (if provided, sync is enabled)
  graceExpiryTimeInSecs?: number;   // Seconds - refresh token when expiresAt - graceExpiryTimeInSecs is reached (default: 0, 60 recommended)
  debug?: boolean;                  // Enable debug logging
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

```typescript
connector.onFetchingAccessToken = () => {
  console.log('Fetching token...');
};

// Fires once per real refresh (foreground, manual or background)
connector.onTokenRefreshed = (token: TokenData) => {
  console.log('Token refreshed, expires at', new Date(token.expiresAt));
};

// Fires on failures, including background sync failures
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

