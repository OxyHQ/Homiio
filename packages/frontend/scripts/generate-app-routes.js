/**
 * Writes `worker/app-routes.generated.json`: the patterns of every address the app has a screen
 * for, so the Worker can answer anything else with a real 404. They come from Expo Router's own
 * route manifest over `app/` (the web export is a single page and writes none), so no route is
 * listed by hand. `bun run generate:routes` runs this; `__tests__/webSeo.test.ts` fails when the
 * committed file is behind `app/`.
 */
const { writeFileSync } = require('node:fs');
const path = require('node:path');

const OUTPUT = path.join(__dirname, '../worker/app-routes.generated.json');

function appRoutePatterns() {
  const { createRoutesManifest } = require('@expo/router-server/build/routes-manifest');
  const requireContext =
    require('expo-router/build/testing-library/require-context-ponyfill').default;
  const { EXPO_ROUTER_CTX_IGNORE } = require('expo-router/_ctx-shared');
  const config = require('../app.config.js')();

  const files = requireContext(path.join(__dirname, '../app'), true, EXPO_ROUTER_CTX_IGNORE)
    .keys()
    // Metro's default block list keeps tests out of the bundle; they are not screens.
    .filter((file) => !/__tests__\/|\.test\.[jt]sx?$/.test(file));
  const manifest = createRoutesManifest(files, config.expo.extra.router);

  // Not `notFoundRoutes`: `+not-found` matches everything, which is what must answer 404.
  return [...manifest.htmlRoutes, ...manifest.redirects, ...manifest.rewrites]
    .map((route) => route.namedRegex)
    .sort();
}

module.exports = { appRoutePatterns };

if (require.main === module) {
  writeFileSync(OUTPUT, `${JSON.stringify(appRoutePatterns(), null, 2)}\n`);
}
