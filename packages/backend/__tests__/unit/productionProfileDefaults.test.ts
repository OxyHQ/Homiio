/**
 * A task definition carries secrets and endpoints, nothing else.
 *
 * The listing worker used to run on 37 `LISTING_*` variables and both services
 * on a handful of origins and flags. Removing them from the task definitions
 * (`deployTaskEnvCleanup.test.ts`) is only safe if the code reaches the SAME
 * behaviour with none of them set, which is what this file pins: the production
 * profile (`NODE_ENV=production`, baked into both image targets) is the
 * production posture, and a checkout stays quiet.
 */

import {
  browserBlockAssetsFromEnv,
  browserHeadedFromEnv,
  httpUseProxyFromEnv,
  isProductionProfile,
  proxyGeoCountryFromEnv,
  proxyPerMarketGeoFromEnv,
  proxyStickyFromEnv,
} from '@homiio/listing-providers';

const originalEnv = { ...process.env };

/** Variables the profile must work without; they are cleared, not defaulted. */
const PROFILE_VARIABLES = [
  'PORT',
  'FRONTEND_URL',
  'OXY_API_URL',
  'LOG_FILE',
  'VERCEL',
  'TELEGRAM_BOT_TOKEN',
  'LISTING_DISCOVER_ON_BOOT',
  'LISTING_DISCOVER_INTERVAL_HOURS',
  'LISTING_HTTP_USE_PROXY',
  'LISTING_PROXY_STICKY',
  'LISTING_PROXY_GEO',
  'LISTING_PROXY_PER_MARKET_GEO',
  'LISTING_BROWSER_ENABLED',
  'LISTING_BROWSER_TIMEOUT_MS',
  'LISTING_BROWSER_HEADED',
  'LISTING_BROWSER_BLOCK_ASSETS',
];

function useProfile(nodeEnv: string, extra: Record<string, string> = {}): void {
  process.env = { ...originalEnv };
  for (const name of PROFILE_VARIABLES) delete process.env[name];
  process.env.NODE_ENV = nodeEnv;
  Object.assign(process.env, extra);
}

afterEach(() => {
  process.env = { ...originalEnv };
  jest.resetModules();
});

function loadConfig(): typeof import('../../config').default {
  let loaded: typeof import('../../config').default | undefined;
  jest.isolateModules(() => {
    // biome-ignore lint/style/noCommonJs: isolateModules needs a synchronous load of a fresh config
    loaded = require('../../config').default;
  });
  if (!loaded) throw new Error('config did not load');
  return loaded;
}

describe('the production profile of the API needs no environment', () => {
  it('derives the port, the web origin, the Oxy origin and the checkout redirects', () => {
    useProfile('production');
    const config = loadConfig();
    expect(config.port).toBe(4000);
    expect(config.web.baseUrl).toBe('https://homiio.com');
    expect(config.oxy.baseURL).toBe('https://api.oxy.so');
    expect(config.stripe?.successUrl).toBe(
      'https://homiio.com/payments/success?session_id={CHECKOUT_SESSION_ID}',
    );
    expect(config.stripe?.cancelUrl).toBe('https://homiio.com/payments/cancelled');
    expect(config.logging.file).toBe('/tmp/homiio-app.log');
  });

  it('keeps a checkout on its own port and origin', () => {
    useProfile('development');
    const config = loadConfig();
    expect(config.port).toBe(4130);
    expect(config.web.baseUrl).toBe('http://localhost:8130');
    expect(config.logging.file).toBe('./logs/app.log');
  });

  it('lets FRONTEND_URL redirect the checkout flow without a second variable', () => {
    useProfile('production', { FRONTEND_URL: 'https://staging.example.test' });
    const config = loadConfig();
    expect(config.web.baseUrl).toBe('https://staging.example.test');
    expect(config.stripe?.cancelUrl).toBe('https://staging.example.test/payments/cancelled');
  });

  it('is enabled for Telegram exactly when the bot token is provisioned', () => {
    useProfile('production');
    expect(loadConfig().telegram.enabled).toBe(false);
    useProfile('production', { TELEGRAM_BOT_TOKEN: 'token' });
    expect(loadConfig().telegram.enabled).toBe(true);
  });
});

describe('the production profile of the listing worker needs no LISTING_* variable', () => {
  it('discovers on boot and every 6 hours in production only', () => {
    useProfile('production');
    const production = loadConfig().listingWorker;
    expect(production.discoverOnBoot).toBe(true);
    expect(production.discoverIntervalHours).toBe(6);

    useProfile('development');
    const checkout = loadConfig().listingWorker;
    expect(checkout.discoverOnBoot).toBe(false);
    expect(checkout.discoverIntervalHours).toBe(0);
  });

  it('still obeys an explicit value, which is how the image smoke keeps off the internet', () => {
    useProfile('production', {
      LISTING_DISCOVER_ON_BOOT: 'false',
      LISTING_DISCOVER_INTERVAL_HOURS: '0',
    });
    const worker = loadConfig().listingWorker;
    expect(worker.discoverOnBoot).toBe(false);
    expect(worker.discoverIntervalHours).toBe(0);
  });

  it('runs the proxy posture revision 350 pinned, in production', () => {
    useProfile('production');
    expect(isProductionProfile()).toBe(true);
    expect(httpUseProxyFromEnv()).toBe(true);
    expect(proxyStickyFromEnv()).toBe(true);
    expect(proxyPerMarketGeoFromEnv()).toBe(true);
    expect(proxyGeoCountryFromEnv()).toBe('es');
    // Already the defaults, which is why those task variables were redundant.
    expect(browserHeadedFromEnv()).toBe(false);
    expect(browserBlockAssetsFromEnv()).toBe(true);
  });

  it('keeps a checkout off the proxy and the portals', () => {
    useProfile('development');
    expect(isProductionProfile()).toBe(false);
    expect(httpUseProxyFromEnv()).toBe(false);
    expect(proxyStickyFromEnv()).toBe(false);
    expect(proxyPerMarketGeoFromEnv()).toBe(false);
    expect(proxyGeoCountryFromEnv()).toBeUndefined();
  });

  it('lets any of them be switched off explicitly, even in production', () => {
    useProfile('production', {
      LISTING_HTTP_USE_PROXY: 'false',
      LISTING_PROXY_STICKY: 'false',
      LISTING_PROXY_PER_MARKET_GEO: 'false',
      LISTING_PROXY_GEO: 'de',
    });
    expect(httpUseProxyFromEnv()).toBe(false);
    expect(proxyStickyFromEnv()).toBe(false);
    expect(proxyPerMarketGeoFromEnv()).toBe(false);
    expect(proxyGeoCountryFromEnv()).toBe('de');
  });
});
