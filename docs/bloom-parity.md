# Parity: the Expo app and the Bloom app

This matrix compares every route, shell part and platform feature of the Expo app (`packages/frontend`) with the Bloom app
(`packages/native`). The cutover waits until every row is **done** or **n/a**, with the reason stated ([bloom-app.md](./bloom-app.md), F8).

Rules for the port:

- Port from the Expo code, never from screenshots.
- Add no new screens.
- Keep the same addresses and words: the locales keep their keys.
- An oddity of the original is fixed at its root, not copied. The [oddities](#oddities-of-the-original) list says how each one is handled.

**Status values:**

- **done:** ported, with its tests, and checked on the web and on Android.
- **partial:** ported with a named gap.
- **todo:** not ported yet.
- **n/a:** not carried over, with the reason given.

**Phases:** F1 shell, F2 discovery, F3 listing, F4 the person, F5 tenancy, F6 community, F7 platforms.

## Shell and platform

| Item | Expo source | Bloom | Phase | Status |
| --- | --- | --- | --- | --- |
| Oxy session: cold boot, sign in, sign out, account switch | `app/_layout.tsx` (`OxyProvider`), `utils/api.ts` (`bindApiToOxy`) | `lib/session/Session.bloom`, `app/_layout.bloom` | F0 | partial: the owner tests sign-in on the Pixel |
| Linked API client: bearer, 5 s deadline, `requireAuth` refused before sending, error with status and message | `utils/api.ts` | `lib/homiio-api/HomiioApi.bloom` | F0 | done |
| Multipart with several files (`upload-multiple`, applications) | `utils/api.ts` (FormData) | `HomiioApi.uploadFiles` (Bloom `HTTPClient.uploadFiles`, #2220) | F3 | done (tested, #921) |
| Reads dropped when the account changes or signs out | `hooks/useFollowSignedInAccount.ts` | `app/_layout.bloom` (`QueryCache.invalidate`) | F0 | done |
| Retry only on no answer, 408, 425, 429 or 5xx | `app/_layout.tsx` (`isRetriable`) | `HomiioApi.isRetriable` | F0 | partial: queries still need to use it |
| Account colour, else yellow; light/dark/system | `useAccountColor`, `BloomProvider` | `Session.colorPreset`, `.colorPreset` | F0 | done |
| Language: the account's, else the device's; 12 catalogs | `useFollowOxyLanguage`, `locales/*` | `locales/*` (same keys) | F0 | partial: following Oxy's language still to do |
| AppShell: framed, docked from `lg`, reveal drawer, gutter 8 | `AppFrame` | `components/shell/HomiioShell.bloom` | F1 | done (the root toolbars' menu button is Bloom's, `menuButton`, #2223) |
| Sidebar logo and wordmark | `SideBar` (`LogoIcon`) | `.homiio` glyph | F1 | done (Bloom #2195) |
| Browse modes Long-term, Vacation, Buy, Exchange (⌥⌃1…4), kept between launches | `RentalModeContext`, `SideBar` | `state/shell-kit/RentalMode.bloom`, `HomiioSidebar` | F1 | partial: the search query must follow the offering (F2) |
| Destinations, gated by mode, role and session | `SideBar` `items` | `HomiioSidebar`, `ShellRoles` | F1 | done (tested) |
| Sign in row, and the legal rows on the web | `SideBar` `secondaryItems` | `LegalRows.web.bloom` | F1 | done |
| Account card: Profile, Settings, Account | `SideBar` `team` | `SidebarTeam` | F1 | done (Bloom draws the card at the sidebar's top) |
| Ask Alia (sidebar action, bottom bar action) | `@gemies/sdk` `ask('alia')` | GemiesSDK `AskAlia` | F1 | done |
| Sindi row and the Sindi sheet: 5 host tools, tool renderers, client context, upsell | `AskAgentProvider`, `hooks/useSindi*`, `components/sindi/*` | GemiesSDK (pending) | F1 | partial: on `bloom` (#947, #954): row, sheet, 5 host tools, renderers, client context; the upsell waits for billing (on hold) |
| Tree: Recently viewed (10, Today/Yesterday/Earlier), Saved folders (5) | `SideBar` `tree` | `TreeSection` | F1 | todo: after Home (core) |
| Bottom bar: Home, Saved, Inbox, Profile, with the Ask Alia FAB | `HomiioBottomBar.tsx` | `HomiioBottomBar.bloom` | F1 | done (tested) |
| Right rail (350 from `lg`) for home, properties, property detail, profile, create | `RightBar.tsx`, `widgets/routeRail.ts`, `WidgetManager.tsx` | — | F2 | todo: after Home (core) |
| Widgets: RecentlyViewed, FeaturedProperties, Mission, NeighbourSupport, PropertyAlert, SavedSearches, NeighborhoodRating, PropertyBooking, PropertyPreview | `components/widgets/*` | — | F2 | todo: after Home (core) |
| Connection status toasts | `@oxy.so/bloom/connection-status` | Bloom's | F1 | todo: check it is on |
| Terms notice banner | `TermsNoticeBanner` | OxyServices | F1 | todo |
| Error boundary: copy error id or report | `components/ErrorBoundary.tsx` | Bloom `errorBoundary` | F1 | todo |
| Location scope ladder: session choice, device fix without prompting, IP approximation, never a global feed by failure | `hooks/useLocationScope.ts`, `locationScopeLadder.ts` | — | F2 | todo |
| Currency: display choice, rates (frankfurter), listing prices never converted | `store/currencyStore.ts`, `utils/exchangeRates.ts`, `utils/currency.ts` | — | F4 | todo |
| Local notifications, badge, and the open-on-tap deep link | `utils/notifications.ts`, `NotificationContext` | Bloom `Notifications` (scheduling pending) | F4 | todo: Bloom gap |
| Push token | none in the original | — | — | n/a: the Expo app registers none |
| Android home-screen widget (listings, Glance) | `modules/homiio-widgets` | Bloom `app.widgets` | F7 | todo |
| Maps: GoWay style, mark and credit; opening view, device fix without prompting, place pin | `@goway.to/maps`, `components/map/*` | `components/maps` (`HomiioMap`, `PlaceMap`) on GoWay's `GoWayMap` and Bloom `MapView` | F2 | partial: on `bloom` (#923, GoWay pinned in #920); the address picker and the screens' maps follow |
| App Links (`com.homiio.app`, autoVerify homiio.com) | `worker/appAssociation.js`, `app.config.js` | `public/.well-known/assetlinks.json` | F0 | done (tested) |
| robots.txt, llms.txt, manifest.json, sitemap.xml | `public/*`, `worker/index.js` | `public/*` | F0 | done (tested) |
| Home page head, JSON-LD and readable body for crawlers; `noindex` on private paths | `worker/document.js`, `worker/pages.js` | Bloom document origin (`web.documents`), served by the API | F7 | todo: new public backend endpoint, ask first |
| Splash, adaptive icon, scheme `homiio` | `app.config.js` | `bloom.json` | F0 | done |
| OTA updates | `publish-update.yml` | — | F8 | n/a: Bloom ships through the store and the web; removed at the cutover |

## Routes

| Route | Expo | Bloom | Phase | Status |
| --- | --- | --- | --- | --- |
| `/` Home: hero, search composer and modes, area notice, discovery board, server sections, cached snapshot, Continue browsing, Saved, two CTAs, About and Footer | `(tabs)/index.tsx` | `app/index.bloom` | F2 | todo: placeholder on `bloom`; in progress (core) |
| `/explore` results, map, filters, sort, save search, Search this area, unresolved-place states | `explore/index.tsx`, `search/*` | — | F2 | partial: on `bloom` (#953, #965); Filters dialog and the price histogram's bars wait for StayFilters (Bloom #2358); web and Android (Kotlin) checked; owner device test pending |
| `/explore/:query` → `/explore?query=` | `explore/[query].tsx` | — | F2 | done: on `bloom` (#953) |
| `/search`, `/search/:query` → `/explore` | `search/*.tsx` | — | F2 | todo: next (core), redirects to /explore |
| `/properties` list with filters, sort, Recent, create FAB | `properties/index.tsx` | — | F2 | todo: next (core) |
| `/properties/:id` detail: gallery, header, booking card, sections, map, reviews, similar, landlord, Sindi, action bar, booking bar | `properties/[id]/index.tsx`, `property/*` | — | F2 | todo: Homiio branch `bloom-detail` ready; waits for BloomUI listing page (Bloom #2279) |
| `/properties/:id/apply` | `[id]/apply.tsx` | — | F2 | todo: with the detail (`bloom-detail`), uploadFiles on `bloom` |
| `/properties/:id/book-viewing` | `[id]/book-viewing.tsx` | — | F2 | todo: with the detail (`bloom-detail`) |
| `/properties/:id/report` | `[id]/report.tsx` | — | F2 | todo: with the detail (`bloom-detail`) |
| `/properties/:id/viewing-availability` (owner) | `[id]/viewing-availability.tsx` | app/properties/[id]/viewing-availability.bloom | F3 | partial: on `bloom` (#921), web and Android checked; owner device test pending |
| `/properties/create` (`?id=` edit, `?ref=` referral) | `properties/create.tsx`, `property/create/*` | — | F3 | partial: on `bloom` (#960); StayFilters chips and switches, the amenity catalog and the preview pane wait for Bloom #2358/#2279; web and Android (Kotlin) checked; owner device test pending |
| `/properties/drafts` | `drafts.tsx` | app/properties/drafts.bloom | F3 | partial: on `bloom` (#921), web and Android checked; owner device test pending |
| `/properties/my` | `my.tsx` | — | F3 | partial: on `bloom` (#959); web and Android (Kotlin) checked; owner device test pending |
| `/properties/recently-viewed` | `recently-viewed.tsx` | — | F2 | partial: on `bloom` (#949); web and Android (Kotlin) checked; owner device test pending |
| `/properties/city/:id` | `city/[id].tsx` | — | F2 | todo: next (core) |
| `/properties/type/:type` | `type/[type].tsx` | — | F2 | todo: next (core) |
| `/inbox` notifications, search, unread filter, scheduled reminders, deep links | `(tabs)/inbox/index.tsx` | app/inbox.bloom | F4 | partial: on `bloom` (#903); Scheduled uses Bloom #2197; device test pending |
| `/notifications` → `/inbox` | `notifications.tsx` | app/notifications.bloom | F4 | done (#903) |
| `/profile` | `(tabs)/profile/index.tsx` | app/profile/index.bloom | F4 | partial: on `bloom` (#903); the Saved count waits for the saved store's PR |
| `/profile/edit` (5 tabs) | `(tabs)/profile/edit.tsx` | app/profile/edit.bloom | F4 | partial: on `bloom` (#903), phones on Bloom's PhoneNumberField; device test pending |
| `/profile/subscriptions` | `(tabs)/profile/subscriptions.tsx` | app/profile/subscriptions.bloom | F4 | partial: on `bloom` (#903); billing on hold (Homiio+ moves to Oxy's PlusScreen, branch `bloom-homiio-plus`) |
| `/saved` (searches, trips, folders, homes) | `(tabs)/saved/index.tsx`, `saved/*` | — | F4 | todo: in progress (person), needs ColorSwatchPicker, now in the pin (#964) |
| `/saved/:folderId`, `/saved/:folderId/edit` | `(tabs)/saved/[folderId]/*` | — | F4 | partial: /saved/:folderId/edit on `bloom` (#955), the colour row and /saved/:folderId in progress (person) |
| `/saved/notes` | `(tabs)/saved/notes.tsx` | — | F4 | partial: on `bloom` (#955); web and Android (Kotlin) checked; owner device test pending |
| `/saved/alerts`, `/saved/alerts/:alertId` | `(tabs)/saved/alerts/*` | — | F4 | partial: on `bloom` (#951); web and Android (Kotlin) checked; owner device test pending |
| `/saved/watches/:watchId` | `(tabs)/saved/watches/[watchId].tsx` | — | F4 | partial: on `bloom` (#951); web and Android (Kotlin) checked; owner device test pending |
| `/sindi/shared/:token` → the Gemies shared conversation | `(tabs)/sindi/shared/[token].tsx` | app/sindi/shared/[token].bloom | F1 | partial: on `bloom` (#903, #946 GemiesSDK link); web and Android (Kotlin) checked; owner device test pending |
| `/settings`, `/settings/currency`, `/settings/language`, `/settings/notifications` | `settings/*` | app/settings/* | F4 | partial: on `bloom` (#903, #946 haptics and currency names); web and Android (Kotlin) checked; owner device test pending |
| `/applications`, `/applications/:id` | `applications/*` | app/applications/* | F5 | partial: on `bloom`; web and Android (Kotlin) checked; owner device test pending |
| `/landlord/applications`, `/landlord/applications/:id` | `landlord/applications/*` | app/landlord/applications/* | F5 | partial: on `bloom`; web and Android (Kotlin) checked; owner device test pending |
| `/contracts`, `/contracts/:id`, `/contracts/new` | `contracts/*` | — | F5 | partial: on `bloom` (#938); web and Android (Kotlin) checked; owner device test pending |
| `/my-home` (lease, ledger, payments, maintenance, documents, upcoming bookings) | `my-home.tsx`, `tenancy/*` | — | F5 | partial: on `bloom` (#938, #939); web and Android (Kotlin) checked; owner device test pending |
| `/maintenance/new`, `/maintenance/:id` | `maintenance/*` | app/maintenance/* | F5 | partial: on `bloom` (#901, #938); web and Android (Kotlin) checked; owner device test pending |
| `/reservations/:id` | `reservations/[id].tsx` | — | F5 | partial: on `bloom` (#939); web and Android (Kotlin) checked; owner device test pending |
| `/stays` | `stays/index.tsx` | app/stays/index.bloom | F5 | partial: on `bloom`; web and Android (Kotlin) checked; owner device test pending |
| `/exchange/requests`, `/exchange/:id` | `exchange/*` | app/exchange/* | F5 | partial: on `bloom` (#901, #945 review form); web and Android (Kotlin) checked; owner device test pending |
| `/host/calendar`, `/host/reservations` | `host/*` | app/host/* | F5 | partial: on `bloom` (#901, #939); web and Android (Kotlin) checked; owner device test pending |
| `/viewings` | `viewings/index.tsx` | app/viewings/index.bloom | F5 | partial: on `bloom` (#901), localized; device test pending |
| `/evictions` (scope, filters, list, clustered map) | `evictions/index.tsx` | — | F6 | partial: on `bloom` (#962); web and Android (Kotlin) checked; owner device test pending |
| `/evictions/:id` (case, help, contacts, map, resources, timeline, collaborators, owner controls, comments, RSVP and Follow) | `evictions/[id].tsx`, `evictions/*` | — | F6 | partial: on `bloom` (#962); web and Android (Kotlin) checked; owner device test pending |
| Case team chat: everyone opens Allo's team address `allo.you/team/homiio/<caseId>`; adding and removing goes through the operations endpoint | Homiio #891 (merged) | — | F6 | todo: carry #891's behaviour as merged. The end-to-end path with a real owner's session is unverified: the owner tests it on the Pixel |
| `/evictions/new` (`?edit=`) | `evictions/new.tsx` | — | F6 | partial: on `bloom` (#962), address picker (#924); web and Android (Kotlin) checked; owner device test pending |
| `/reviews`, `/reviews/city/:cityId`, `/reviews/neighborhood/:neighborhoodId` | `reviews/*` | — | F6 | partial: on `bloom` (#963); web and Android (Kotlin) checked; owner device test pending |
| `/reviews/write` (8-step wizard) | `reviews/write.tsx`, `reviews/write/*` | — | F6 | partial: on `bloom` (#963); `.required` on the opinion waits for Bloom; web and Android (Kotlin) checked; owner device test pending |
| `/addresses/:id` | `addresses/[id].tsx` | — | F6 | partial: on `bloom` (#963); web and Android (Kotlin) checked; owner device test pending |
| `/agency/:slug` | `agency/[slug].tsx` | — | F6 | partial: on `bloom` (#963); web and Android (Kotlin) checked; owner device test pending |
| `/roommates`, `/roommates/:id`, `/roommates/preferences` | `roommates/*` | — | F6 | partial: on `bloom` (#943); web and Android (Kotlin) checked; owner device test pending |
| `/tips`, `/tips/:slug` (Newsroom API) | `tips/*` | app/tips/* | F6 | partial: on `bloom` (#925); web and Android (Kotlin) checked; owner device test pending |
| `/insights` | `insights/index.tsx` | — | F6 | partial: on `bloom` (#963); web and Android (Kotlin) checked; owner device test pending |
| `/agent` | `agent/index.tsx`, `agent/*` | app/agent.bloom | F6 | partial: on `bloom` (#925); web and Android (Kotlin) checked; owner device test pending |
| `/donate` | `donate.tsx` | app/donate.bloom | F6 | partial: on `bloom` (#925); billing on hold (Homiio+ moves to Oxy, Founder removed) |
| any other address: not found, Go back or Go home | `+not-found.tsx` | `app/+not-found.bloom` | F0 | done |

## Oddities of the original

The coordinator ruled: do not port bugs, fix them at the root.

| Oddity | How it is handled |
| --- | --- |
| Hard-coded English in `/viewings` and `/applications/:id` | Localized strings, with new keys in every catalog. |
| `/host/calendar` asks for a block reason and never sends it; blocking dates also returns 400, because the screen sends only `{availabilityWindows}` to `PUT /api/properties/:id`, which requires the whole listing | partial: on `bloom` (#901, #939); web and Android (Kotlin) checked; owner device test pending |
| `/settings`: Notifications, Auto-sync and Offline mode switches with no effect; Export data, Clear cache and the three Support rows only show toasts | partial: on `bloom` (#903, #946 haptics and currency names); web and Android (Kotlin) checked; owner device test pending |
| `/settings/notifications` preferences kept only on the device | Wired to the profile's `settings.notifications`, and the dispatch now respects them (Homiio #907). Categories with no backend field (message, payment, system, marketing, sound, badge) are not ported. |
| `/maintenance/:id` "Schedule" always picks now + 7 days | A date dialog: from today onwards, preset to today + 7, sent at local noon. The backend already takes any `scheduledFor`. |
| `/saved/:folderId` signed out shows a skeleton forever | partial: /saved/:folderId/edit on `bloom` (#955), the colour row and /saved/:folderId in progress (person) |
| PropertyCard's heart signed out does nothing | Opens the sign-in, as the other signed-in actions do. |
| The short title's " in" was hard-coded English | A localized key, `properties.titles.shortTitle`. |
| `search.summary.nearYou` was used but missing from every catalog | Added to every catalog. |
| Home showed the destinations board while the scope was still resolving | A skeleton until the scope is known. |
| Donation tiers said €10/€25 a month, the backend charged 9.99 and 10 | The owner's prices, €10 and €25 a month, in the backend (#904) and both catalogues (#913, #914). |
| `/api/addresses/:id` sat behind sign-in, so an address page was "not found" signed out | Public at building precision, as ADR 0001 §2.2 and 0003 §9 say (#905). |
| The ethical price always used the 1980 build-year band | Explicit bands in shared-types, for the app and the backend (#911). |
| Cancelling Founder never turned `founder_supporter` off | Cancellation, failed payment and scheduled cancellation turn it off (#915). |
| `Chip(...).hue` status badges drew no colour on any platform | `Badge(...).tint(Tone)` (#906). |
