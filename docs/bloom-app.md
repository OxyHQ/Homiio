# Homiio on Bloom

Homiio is moving from the Expo app (`packages/frontend`) to a Bloom app (`packages/native`) on the `bloom` branch. The Bloom app is
`.bloom` source that `bloom` compiles to the DOM for the web and to Kotlin/Compose for Android. Gemies, Inbosh, Mention and Allo
took the same path.

`main` keeps deploying production until the Bloom app matches the Expo app and `bloom` merges into it:

- the Expo web app is the Worker `homiio-frontend` on homiio.com;
- the Android app is `com.homiio.app`, up to 2.2.0;
- the backend is ECS behind api.homiio.com.

What is ported and what is not is in [the parity matrix](./bloom-parity.md).

## The shape

`packages/native` sits beside the Expo app until the cutover, as Gemies' `packages/native` does, so that two things hold:

- `main` (the backend and the Expo app) merges into `bloom` without conflicts;
- the original stays in the same tree for the port and its parity checks.

The folders follow Bloom's app shape (Bloom ADR 0012):

| Folder | What it holds |
| --- | --- |
| `bloom.json` | the app: `com.homiio.app` 3.0.0 (above the Expo app's 2.2.0), its icons and splash, `BuildConfig` (below), its dependencies |
| `pins/<Repo>.pin` | the commit of each repository the app reads by path: Bloom (BloomUI), oxy (OxyCore, OxyServices), Gemies (GemiesSDK), GoWay (GoWayMap) |
| `app/` | the screens, routes by file, at the same addresses as the Expo app |
| `components/` | the views by area (`shell`…), each folder a module |
| `lib/` | logic without views: the session, the API client, the illustrations |
| `state/` | the app's observable stores (`shell-kit`: the menu, the browse mode) |
| `locales/` | the Expo app's catalogs (`packages/frontend/locales`), the same keys and languages |
| `assets/`, `public/` | the pictures, and the files the web serves as they are (robots.txt, sitemap.xml, llms.txt, manifest.json, `.well-known/assetlinks.json`) |

### `BuildConfig`

| Key | Debug build | Release build |
| --- | --- | --- |
| `homiioApi` | `http://localhost:4130` (`bun run dev:backend`; a phone reaches it with `adb reverse tcp:4130 tcp:4130`) | `https://api.homiio.com` |
| `oxyApi` | `https://api.oxy.so` | `https://api.oxy.so` |
| `oxyClientId` | the development client id | the production one, which the Expo binary and its OTA named |

### Pins

Every build, check and deploy reads the commits in `packages/native/pins/` (`.github/scripts/sdk-pins.sh`), never a branch head.
Locally, lay the four repositories out beside the Homiio worktree at those commits:

```text
Homiio/.worktrees/bloom    this branch
Homiio/.worktrees/Bloom    OxyHQ/Bloom at pins/Bloom.pin
Homiio/.worktrees/oxy      OxyHQ/oxy at pins/oxy.pin
Homiio/.worktrees/Gemies   OxyHQ/Gemies at pins/Gemies.pin
Homiio/.worktrees/GoWay    OxyHQ/GoWay at pins/GoWay.pin
```

A pin moves through one pull request to `bloom`. Main's `bloom-pin.yml` opens it with oxy's `bloom-pin.yml` and `dep-pin.yml`.

## CI and deploys

| Workflow | When | What |
| --- | --- | --- |
| `bloom-app.yml` | every pull request to `bloom`, and every push to it | The Worker target guard, `bloom check` (web and Android), `bloom test`, the web release build and its Worker's answers (`deploy/web/site.test.mjs`), and the Android Kotlin compile (`bloom build android --check-only`). |
| `deploy-web-beta.yml` | every push to `bloom`, behind `vars.BLOOM_BETA_DEPLOY` | The same gate, then the Worker `homiio-web` on **beta.homiio.com** (`deploy/web/wrangler.toml`). |
| `deploy-web.yml` | CI green on `main`, behind `vars.BLOOM_WEB_DEPLOY` | Prepared and off. The Worker `homiio-web-production` on **homiio.com** (`deploy/web/wrangler.production.toml`). It only runs once `bloom` is in `main`. |
| `android-release.yml` | from `main` only: at most once a day when the app changed, plus a dispatch for an urgent release | Prepared. Oxy's reusable release builds `bloom-native`, tags `android-native-v*`, and starts at 3.0.0. The first release is dispatched by hand at the cutover. |

`.github/scripts/check-web-worker-targets.mjs` enforces three things, and its test is `test-check-web-worker-targets.mjs`:

- the beta never names `homiio-frontend` or homiio.com;
- production deploys only from `main` behind its switch;
- no other workflow names either config.

The beta reaches the API and Oxy with two temporary allowances, both removed at the cutover:

- `https://beta.homiio.com` is in the API's CORS list (`packages/backend/config/appOrigins.ts`);
- the same host is in Homiio's Oxy application (`webOrigins` and `redirectUris` in oxy's `seedOxyApplicationsSpecs.ts`).

## Phases

1. **F0, the base.** The app's shape, the session (`OxyAccount` on Homiio's client id), the API client (`HomiioApi`), the locales, CI, the beta and the prepared production and Android release.
2. **F1, the shell.** BloomUI's `AppShell`, framed with the reveal drawer, and its parts:
   - the sidebar: browse modes, destinations gated by role, Sign in and the legal rows, the account card, Ask Alia;
   - the compact bottom bar;
   - the right rail and its widgets;
   - the tree (recently viewed, saved folders);
   - Sindi.
3. **F2, discovery.** Home, Explore (the list, the map, filters, saved searches), the property detail and its sub-pages.
4. **F3, listing.** Creating a listing (the wizard, the map picker, photos), drafts, the person's own listings, viewing windows.
5. **F4, the person.** Saved (folders, notes, alerts, watches), Inbox, Profile and its edit, Subscriptions, Settings.
6. **F5, tenancy.** Applications, landlord applications, contracts, My home (the ledger, maintenance), reservations, stays, exchanges, the host calendar and reservations, viewings.
7. **F6, community.** Evictions (the cases, the map, the team chat on Allo), reviews (explore, write), addresses, agencies, roommates, tips, insights, the agent programme, donations.
8. **F7, platforms.** The Glance widget on Android, the web's document origin (the home page's head and words, `noindex` on private pages), parity on the Pixel.
9. **F8, the cutover.** It happens only when the matrix is complete, and with the coordinator's OK on the exact plan.
   - Homiio deletes a branch when its pull request merges, and `bloom` is unprotected. So the `bloom` → `main` pull request merges only when no open pull request targets `bloom`: each one is merged or closed first. The merge then deletes `bloom`, which is intended, because the migration ends there. Repository settings stay as they are; changing them needs the coordinator's OK first.
   - The steps, each its own pull request:
     1. Set `vars.BLOOM_WEB_DEPLOY`, after the merge.
     2. Remove `deploy-frontends.yml`, `publish-update.yml` and `packages/frontend`.
     3. Remove the beta's CORS origin and its Oxy origins.
     4. Dispatch the first Android release (3.0.0) by hand.

## What Bloom lacked, and where it went

| Need | Where |
| --- | --- |
| Homiio's mark as a glyph | Bloom `.homiio` (`runtime/icons/oxy/homiio.svg`) |
| Glyphs for Stays, My home, Health privacy and Terms | Bloom `.bed`, `.homeHeart`, `.heartPulse`, `.contract` (Material) |
| A map (`@goway.to/maps`: MapLibre with GoWay's style) | Bloom stdlib `Map` on MapLibre (lazy maplibre-gl on the web, the MapLibre Android SDK). GoWay's style, mark and credit go in a `.bloom` package in the GoWay repository. |
| Scheduled local notifications (Inbox's "Scheduled", the settings' test notifications) | Bloom stdlib `Notifications` |
| Sindi in the ask sheet: another gemie, host tools, tool renderers, client context | GemiesSDK (Gemies `bloom`, `packages/sdk/bloom`) |
