import { Connector, LocalStorageStrategy, ZohoOAuth } from 'oauth-connector';
import type { ZohoOauthConfig } from 'oauth-connector';

/**
 * Example: Using Local File Storage Strategy with Zoho OAuth
 */
async function example() {
  const persistenceConfig = new LocalStorageStrategy({
    filePath: './token.json',
    encryptionKey: process.env.TOKEN_ENCRYPTION_KEY, // never hard-code keys
  });

  const oauthConfig: ZohoOauthConfig = {
    clientId: process.env.ZOHO_CLIENT_ID!,
    clientSecret: process.env.ZOHO_CLIENT_SECRET!,
    dataCenter: 'us', // us | eu | in | au | jp | ca | sa | uk | ae | sg (or accountsDomain: 'accounts.zoho.com')
    refreshToken: process.env.ZOHO_REFRESH_TOKEN,
  };

  const serviceConfig = new ZohoOAuth(oauthConfig);

  const connector = new Connector(serviceConfig, persistenceConfig, {
    debug: true,
    backgroundSyncIntervalInSecs: 1800
  });

  // Set up callbacks
  connector.onFetchingAccessToken = () => {
    console.log('Fetching access token...');
  };

  connector.onTokenRefreshed = (token) => {
    console.log('Token refreshed:', {
      expiresAt: new Date(token.expiresAt).toISOString(),
      tokenType: token.tokenType,
    });
  };

  connector.onTokenError = (error) => {
    console.error('Token error:', error.message);
  };

  try {
    const token = await connector.getAccessToken();
    console.log('Got access token of length', token.length); // don't log tokens
  } catch (error) {
    console.error('Error:', error);
  } finally {
    connector.destroy();
  }
}

example().catch(console.error);
