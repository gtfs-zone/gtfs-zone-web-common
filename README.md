# gtfs-zone-web-common

[![CI](https://img.shields.io/github/actions/workflow/status/gtfs-zone/gtfs-zone-web-common/check.yml?branch=main&label=CI)](https://github.com/gtfs-zone/gtfs-zone-web-common/actions/workflows/check.yml?query=branch%3Amain) [![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue)](LICENSE.txt) [![Latest tag](https://img.shields.io/github/v/tag/gtfs-zone/gtfs-zone-web-common?sort=semver)](https://github.com/gtfs-zone/gtfs-zone-web-common/tags)

Shared browser-side modules for the gtfs.zone apps: **gtfs-zone-editor**
(edit.gtfs.zone), **gtfs-zone-rt-viewer** (viz.rt.gtfs.zone) and
**gtfs-zone-rt-manager** (manage.rt.gtfs.zone).

Ships raw `.ts` source under `src/`. There is no build step: each app's vite
compiles it as source. Consumed as a pinned git dependency:

```
pnpm add "gtfs-zone-web-common@github:gtfs-zone/gtfs-zone-web-common#vX.Y.Z"
```

`maplibre-gl`, `@leeoniya/ufuzzy`, `fflate` and `papaparse` are peer
dependencies. Every consumer carries all four, and a second copy of
maplibre is a broken map rather than a duplicate. `gtfs-realtime-bindings` is
an optional peer: `gtfs/rt-poller.ts` is its one value import and the rest
import its namespace as a type, so only the apps that poll GTFS-RT pull
protobufjs into a bundle or need it installed.

`gtfs-zone-vocab` (route type labels and families) is a peer too: pnpm blocks
git-hosted subdependencies, so each consumer pins it by tag itself:

```
pnpm add "gtfs-zone-vocab@github:gtfs-zone/gtfs-zone-vocab#vX.Y.Z"
```

## Consumer wiring

Adding this library to an app takes five separate edits, and missing any one
of them fails in a different place:

1. `tsconfig.json` paths, so `tsc` resolves the imports. The vocab entry is
   needed because `"moduleResolution": "Node"` ignores its `exports` map:
   `"gtfs-zone-web-common/*": ["node_modules/gtfs-zone-web-common/src/*"]`,
   `"gtfs-zone-vocab/*": ["node_modules/gtfs-zone-vocab/ts/*"]`
2. `vite.config.js` alias, so the bundler resolves the same specifier, plus
   `optimizeDeps.exclude: ['gtfs-zone-web-common']` because the package ships raw `.ts`
   and must be transformed as source. The alias takes the real path: through
   the `node_modules` symlink Vite adds a `?v=` query to the app's imports but
   not to this library's relative ones, and the page loads two copies of each
   module. `server.fs.allow` and `resolve.dedupe` let a local link (below)
   serve and share the app's peers:
   ```js
   const webCommonDir = realpathSync(resolve(__dirname, 'node_modules/gtfs-zone-web-common'))
   const webCommonPeers = Object.keys(
     JSON.parse(readFileSync(resolve(webCommonDir, 'package.json'), 'utf-8')).peerDependencies
   )
   // server
   fs: { allow: [searchForWorkspaceRoot(__dirname), webCommonDir] }
   // resolve
   alias: { 'gtfs-zone-web-common': resolve(webCommonDir, 'src') },
   dedupe: webCommonPeers
   ```
3. The Tailwind `@source` line in the app's CSS, so classes used only inside
   this library are not purged:
   `@source "../../node_modules/gtfs-zone-web-common/src/**/*.ts";`
4. The shell stylesheet `@import`, directly after `@import 'tailwindcss'`
   (postcss rejects an `@import` placed after any other statement), so the
   grid, the mobile drawer and the map controls are styled:
   `@import '../../node_modules/gtfs-zone-web-common/src/ui/app-shell.css';`
5. A direct `gtfs-zone-vocab` dependency pinned by tag (see above). Vite
   resolves it through its `exports` map with no alias.

### Local link

`bin/common-link.sh` swaps the consumer's `node_modules/gtfs-zone-web-common`
for a symlink to a sibling checkout, so edits here show up in the app before
a tag. `pnpm install` does not undo the swap, so the script saves the
pnpm-installed link and restores it. Each consumer wires it as:

```json
"prebuild": "sh node_modules/gtfs-zone-web-common/bin/common-link.sh check && ...",
"common:local": "sh node_modules/gtfs-zone-web-common/bin/common-link.sh local",
"common:tag": "sh node_modules/gtfs-zone-web-common/bin/common-link.sh tag"
```

plus a `pre-push` hook running `common-link.sh check`, so neither a build nor
a push goes out while the link is local. `common:local` takes another
checkout as an argument (`pnpm common:local ../gtfs-zone-web-common-spec`).
Restart the dev server after each switch.

## Configuration

Read from the consumer's Vite env at its build time:

| variable          | default                   | what it does                                                                                |
| ----------------- | ------------------------- | ------------------------------------------------------------------------------------------- |
| `VITE_CORS_PROXY` | `https://cors.gtfs.zone/` | prefix put in front of a feed URL fetched through the CORS proxy (`gtfs/feed-selection.ts`) |

## Localization

`i18n/index.ts` holds a typed `t()` with no dependency. `defineCatalog(en, { fr, de })`
takes an English catalog declared `as const` and returns a translator that only
accepts its keys; a `Translation<typeof en>` for another locale may leave keys
out, and those fall back to English. Strings use `{var}` placeholders, and a
plural is a `name_one` / `name_other` pair called as `t('name', { count })`; a
translation adds any other CLDR category its language needs (`name_few`).
The translations object names the catalog's own locales, which need not be
`LOCALES`: `defineCatalog(en, { fr, ja, pl }, () => pageLocale)` pins a page's
locale for server-side rendering.

`getLocale()` reads the `locale` cookie (on `Domain=.gtfs.zone`, so it carries
across the apps), then localStorage (localhost), then the browser's languages,
then `en`, and sets `<html lang>`. `setLocale()` stores the choice. The
`locale` navbar action renders a menu of the other locales; picking one stores
it and reloads. `githubAction(repo)` from `ui/navbar-actions` is the navbar link to
the app's repo under the gtfs-zone org. `i18n/fmt.ts` formats dates and numbers in the active locale.

Each app keeps its own catalogs; this package's own strings are in
`i18n/catalog.en.ts`, `i18n/catalog.fr.ts` and `i18n/catalog.de.ts`. GTFS field names, file names and
enum values are never translated.

## What it is

A browser-side library for GTFS and GTFS-RT frontends: the UI chrome (navbar,
modals, notifications, theme, search), the GTFS domain modules (route ordering,
route diagrams, colors, feed loading) and the MapLibre layer specs. Nothing in
here is specific to one of the three apps; anything that is belongs in the app.

Modules arrive by moving out of an app, not by being copied from it: once a
module lives here it is edited here.

`CURRENT_PLAN.md` holds the roadmap, including what is still hand-copied
between the apps and the layout this package is moving to.

## Checks

`pnpm run check` runs all six, and a pre-commit hook runs them on every
commit (setup in [CONTRIBUTING.md](CONTRIBUTING.md)).

| script          | what it does                                                           |
| --------------- | ---------------------------------------------------------------------- |
| `typecheck`     | `tsc --noEmit` over `src/` and `scripts/`                              |
| `lint`          | `eslint src/ scripts/ tests/ vitest.config.js --max-warnings 0`        |
| `knip`          | reports unused files and dependencies                                  |
| `check:exports` | reports exports no consumer imports                                    |
| `test`          | unit tests under `tests/`, on Vitest (`src/testing/vitest-preset.js`)  |
| `check-spec`    | diffs `src/gtfs/spec/` against the reference snapshots                 |
| `check-rt-spec` | diffs `src/gtfs/rt-spec/` against the GTFS-realtime reference snapshot |

`format` runs prettier over the same directories.

knip only checks files and dependencies here. Its unused-export check is
vacuous for a library with no barrel files: every module is its own entry
point, so nothing ever looks unused. `check:exports` covers exports instead: it
resolves the sibling checkouts (`src/`, `scripts/` and `tests/`, and
`web/src/` for gtfs-zone-stations), collects every `gtfs-zone-web-common/...`
import across them and diffs that against what `src/` exports. An export only
another module here imports is reported as `internal` rather than unused. A
sibling that is not checked out is skipped, and the run exits 0 when all three
are absent. Unused exports warn; `--strict` makes them fatal.

## Layout

Five peers, organised by domain rather than by the `modules/utils/types` split
the apps use:

```
src/ui/     chrome that knows nothing about GTFS
src/gtfs/   the transit domain, including its own rendering
src/map/    everything that imports maplibre-gl
src/marks/  how stops, pathways and lines look, for the map and the page
src/util/   pure, domain-free
src/testing/  Playwright and Vitest presets and helpers (plain JS, see Test kit)
fixtures/   feeds and basemap the test kit serves, pinned in SHA256SUMS
```

No barrel `index.ts` files: every module is its own entry point, imported as
`gtfs-zone-web-common/ui/navbar-actions` and resolved through each consumer's tsconfig
path and vite alias.

## Test kit

`src/testing/` is what the apps' specs build on. It is plain ESM JavaScript
with JSDoc types, checked here by `tsc` (`checkJs`): Playwright and Node do not
transpile TypeScript under `node_modules`, where a consumer's copy lives. It is
imported through the `exports` entry, which also matches the consumer's
tsconfig path, with the `.js` extension:
`gtfs-zone-web-common/testing/helpers.js`. A consumer's e2e tsconfig needs
`allowJs: true` to pick up the JSDoc types. `@playwright/test`,
`@argos-ci/playwright`, `pmtiles` and `vitest` are optional peers: an app that
runs the kit installs them itself. The kit loads `@playwright/test` and
`@argos-ci/playwright` from the working directory (`consumer-peers.js`), so a
`common:local` checkout does not bring a second copy.

| module                 | what it gives                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playwright-preset.js` | `playwrightPreset({ port, testDir, webServerCommand, overrides })`: light and dark projects, 1600x1000 at scale 1, `en-US`, `America/New_York`, reduced motion, `pnpm run build` then `vite preview` as the web server, the Argos reporter (uploads only when `CI` is set)                                                                                                 |
| `helpers.js`           | `fixturePath` (checks the file against `SHA256SUMS`), `FEEDS`, `mbtaDemoManifest`, `preparePage` (theme of the project, seen help pages, `freezeClock` at `FIXTURE_NOW`, `useFixtureBasemap`), `loadFeedFile` (the shared load modal), `waitForMapIdle(page, 'path.to.map')`, `screenshot` (`argosScreenshot` with animations off, the mouse parked, `VOLATILE_UI` hidden) |
| `vitest-preset.js`     | `vitestPreset(overrides)`: node environment, `tests/**/*.test.ts` and `src/**/*.test.ts`, this package inlined so Vite transforms its TypeScript; merge it over the app's Vite config for the aliases                                                                                                                                                                      |

Fixtures, all pinned by sha256 in `fixtures/SHA256SUMS` (`tests/fixtures.test.ts`
checks every file and that the list is complete):

- `feeds/mbta-demo.zip`: typical patterns of the MBTA feed, a few trips per
  pattern on one weekday, Saturday and Sunday of a reference week, plus the
  Charles/MGH station with every pathway; `feeds/mbta-demo.manifest.json`
  holds the IDs and dates specs deep-link to. `pnpm fixtures:feeds` rebuilds
  it from the cached MBTA download (`--refresh` on the builder downloads a new
  one, which changes the output).
- `feeds/synthetic-demo.zip`: generated, so the same on every run: one
  frequent bus line and an on-demand route over two zones.
- `basemap/`: OpenFreeMap vector tiles to z10 around the MBTA feed, its
  positron (light) and dark styles, the ones the Auto basemap shows, and the
  glyphs and sprites they use.
  `useFixtureBasemap` serves it on `https://basemap.fixture.test` through
  `page.route` and sets the global `getBasemapStyle` honours, so every basemap
  in an app that builds its map from `initialMapStyle` or `BasemapControl`
  becomes the fixture. MapLibre overzooms past z10. `pnpm fixtures:basemap`
  rebuilds it; it needs the `pmtiles` CLI (go-pmtiles) on `PATH`.
- `parity/`: per feed, the route data of each route group and what
  timetable-sites' Python makes of it (timetables over a window, day types over
  the whole service, rail strips, route colors), for `tests/site-parity.test.ts`.
  `pnpm fixtures:parity` rebuilds it from the timetable-sites checkout next to
  this one (its test feeds and `synthetic-demo.zip`) with `uv`. Larger feeds:
  run `scripts/parity/site_parity.py` into a directory outside the repo and
  set `SITE_PARITY_DIR` to it (`SITE_PARITY_REPORT=1` prints every difference
  by kind); the differences by design are listed in the test.

Rebuilding a fixture rewrites `SHA256SUMS`; commit both.

## Timetables

For timetable-sites, which writes a feed's whole service as site data and
builds timetables in the browser. Nothing here reads the clock: `today` is
always passed in (`todayIn(timezone, new Date())` gives a feed's).

- `gtfs/service-rule.ts`: a service's dates as site data encodes them
  (`ServiceRule`), the services running on a date, first and last dates.
- `gtfs/day-types.ts`: `dayTypes` groups a window's dates by the trips running
  on them (regular weekdays and exceptions); `horizonStart` and
  `routeWindows` give the window from today; `textSpan` and `typicalDay` are
  the date-free page text's rule (day types over the whole service, counts from
  the trip set on most of a day type's dates), kept in one place.
- `gtfs/timetable.ts`: `routeDataSource` reads a route file, then
  `windowTimetables` (from today) or `serviceDayTypes` with `routeTimetables`
  give tables per direction, branch and day type, rows in `route-sequence`'s
  stop order; `routeGraph(table.sequence)` draws the strip. Text is the
  caller's.

## App shell

The layout every app shares, in four parts that go together:

- `ui/app-shell.ts` mounts the markup: navbar, map with its search card and
  auto-zoom toggle, the resizable right panel with `#panel-content`, and an
  optional mobile dock. Its element ids are what `search-controller`,
  `bottom-sheet`, `panel-resizer` and `navbar-actions` bind to.
- `renderNavbarActions(container, actions)` fills the navbar. Actions with a
  `shortLabel` show it under their icon, and the row gets a chevron that hides
  and shows the labels (kept in `localStorage`). An app that sets none has the
  plain icon row.
- The navbar brand (logo and host) is the tool switcher, a daisyUI
  `dropdown-hover` (hover on desktop, tap or focus on touch and keyboard). It
  lists every tool in `src/tools.json`, read through `ui/tools.ts`, with the
  current one marked and a "Beta" badge on tools whose `status` is `"beta"`
  (default `"stable"`), the data index (https://gtfs.zone/data/), then a
  version section: the release tracks and kept
  versions in the deploy's `/versions.json`
  (`{ "versions": [{ "version", "url", "track"? }] }`, `track` being
  `"stable"` or `"beta"`), with the entry whose URL path is the build's
  `BASE_URL` marked as the running one. The section stays hidden when that
  file is missing, as on the dev server.
- `ui/app-shell.css` styles it: the map/panel grid, the <=767px bottom-sheet
  drawer and the map controls. Imported from the app's stylesheet.
- `ui/page-state-manager.ts` owns the current page state, its history and the
  URL hash, generic over the app's page-state union. The app supplies the hash
  codec and the validator.
- `ui/focus-controller.ts` (`setFocus`, `onFocusChange` / `onStateChange`) and
  `ui/panel-host.ts` (the `data-nav` dispatch, the breadcrumb header, and the
  scroll and `<details>` restore) sit on top of it. The app supplies the pages.

### Rows-only scrolling

The modal body (`showModal`) and `#panel-content` are `.scroll-host`s. A page
that marks one element `.scroll-rows` (a list, a table wrapper) scrolls only
that element: the host stops scrolling and every element between the host and
the region becomes a flex column, so what sits above and below the rows stays
in place. Mark one region per page; a page with none scrolls as a whole. A
page with several lists caps each one with `renderScrollbox` (`ui/scrollbox`)
instead.
`renderScrollableTable` and the month grid of `ui/calendar-modal` are regions
already, and `ui/lazy-list` observes a region as its scroll root.

## Feed store

`gtfs/store/` loads a GTFS zip in a worker and keeps it there, columnar:

- `csv-stream.ts` streams the zip (fflate) into chunked CSV parsing
  (PapaParse). It never holds a whole file as text, and it pipes a nested
  archive (`a.zip#inner.zip`) straight into a second unzip.
- `feed-store.ts` holds every table as typed-array columns over an interned
  string pool. stop_times is folded into trip patterns and shapes into runs,
  and every value reads back exactly as it was in the file. An edit overlay
  sits on top: row-level edits for ordinary tables, per-trip stop_times and
  per-shape points. Reads return copies.
- `store-worker-core.ts` / `store-client.ts`: one worker per loaded feed.
  `FeedStoreClient.load` spawns it, `release()` terminates it (the only thing
  that frees the memory), and `call()` runs a store method or a view query
  (`feed-queries.ts`) in it, one call at a time. Tables named in `mirror` are
  also kept on the main thread for synchronous reads; every reply carries the
  mirror changes its call made (`mirrorchange`, or `mirrorreset` after the
  store was replaced). `store.worker.ts` is the plain worker; an app worker
  calls `serveStore` with its own methods and passes its factory to `load`.
- `FeedStore.patternReader()` (`pattern-reader.ts`) reads stop_times at the
  pattern level without building rows: trip to pattern, pattern to trips, a
  content key and hash per pattern that match across stores, and each trip's
  encoded times (`encodedTimes`) as `Int32Array` views. For comparing two stores.
- `FeedStore.fold()` builds a new, unedited store from the merged view (base
  plus edits), so it can be saved as a new base.
- `base-file.ts` / `opfs-base.ts`: an unedited store's base as one binary
  file (header, meta JSON, aligned typed arrays) in the OPFS `feed-bases`
  directory. `call('saveBase', name)` writes a new file and
  `FeedStoreClient.load({ base: name })` restores it without parsing. Files
  are never overwritten; list, delete, sweep and clear work on any thread.

`util/zip-index.ts` (`readZipIndex`) reads a zip's central directory (name,
CRC32 and sizes per entry, zip64 included) from a `Uint8Array` or a `Blob`
without inflating anything; a `Blob` is read by tail slices only.

`gtfs/scheduled.ts` (`GTFSScheduled`) is the realtime apps' view of a store:
it mirrors stops, routes, agency, calendar and feed_info, plus per-feed
aggregates (trips per route and per stop, routes per stop, route geometry).
Trips and stop_times are fetched on demand (`loadTrips`, `loadRoute`), unless
the `mirror` level keeps every trip (`trips`) or everything (`all`, small feeds
only) on the main thread.

## Station diagram

`gtfs/station/` draws the inside of one station from its rows of `stops.txt`,
`levels.txt` and `pathways.txt`: as layers, a plate per `level_index` that can be
turned, or as a graph. `DiagramView` is the pane:

```ts
const view = new DiagramView(element, {
  onSelect: (focus, targets) => {}, // what was clicked, and the rows it means
  onSelectLevel: (level_id) => {}, // optional: levels are buttons with it only
  onHover: (focus, targets) => {}, // optional: the same for what is pointed at
  hasTips: true, // false for a host whose map has no tooltips
  top: 0, // pixels at the top that the host's own controls cover
});
view.show({ kind, rows, key, focus, ring, badges, overlay, shapes, notice });
view.setHovered(focus); // what is pointed at elsewhere; null ends it
view.placeAt({ x, y }, levelRow); // { lon, lat } on that level, or null
```

The app's stylesheet imports `src/gtfs/station/diagram-view.css`, after the shell's.
The element needs a size and `position: absolute`: the pane sets its `bottom`,
and `hidden` and `flex` on it.

- `kind` is `'layers'`, `'graph'`, or null while the pane is hidden.
- `rows` is `StationRows`: the station's row, its stops, levels and pathways as
  text by column. Rows are compared by object, so an edit is a new `StationRows`.
  A dangling pathway, a loop, an id that is there twice, a missing level or a
  coordinate that is no place on earth is left out, counted or estimated, and
  never throws.
- `focus` is a `StationFocus`: the station, or a node, pathway, level or shape by
  its id. A click changes nothing in the pane; the host answers `onSelect` with
  another `show`.
- `targets` are the rows that the same click on the map means: one, or several of
  a line, a number or a place. The focus is null for a number and for a mark of
  the overlay; without targets either the click was on empty space.
- `ring` is the colours of the station's lines and `badges` the lines beside its
  name, both of its `StopMarker`.
- `overlay` (`diagram-overlay.ts`) is what the host marks over the layers, as its
  own layers do on the map: stops, lines, icons and numbers in a colour with a sign, each
  with the rows that a click on it means. It says nothing of why. `extra` has
  places that the rows do not, such as those of removed stops. The graph shows
  none of it.
- While `key` stays the same (the station's `stop_id` unless given; two feeds can
  share one), other rows leave the camera, the zoom, the opened boxes and the
  origin of the plan's metres as they are. A focus that is out of sight still
  moves the view to it. Another key starts anew.
- `shapes` is what OpenStreetMap has there, or nothing ([OSM shapes](#osm-shapes)).
  The pane shows the credit.

How it is made, for whoever changes it:

- The layers show the same objects as the map, so nodes, pathways, icons, names
  and their selected, hovered and faded states come from `marks/` too, in the
  sizes the map has at zoom 18 (`diagram-svg.ts`). The rules are shared code, so
  that neither view can have its own: `joinPlaces` in `places.ts` (what is one
  line, and what is an icon or a number at a place), `touchedBy` in `touching.ts` (what stays at full strength
  while something is open) and `stopLabel` in `gtfs/stop-markers` (what a stop is
  called, and which have a name). The graph names every node, so there a node
  without a label falls back to `stopName`.
- `station-graph.ts` relates the rows: neighbours, directions, ways off a level.
  A pathway published once per direction is one connection with two rows.
  `spotlight.ts` picks what a focus lights, `station-labels.ts` has the words.
- `diagram-layout.ts` places the nodes in metres around an origin, a row per
  `level_index`, and groups what walkways join, which is our own construct. Both
  drawings read it. A level without a node has no plate. Every node has the
  position of the map (`gtfs/stop-coords`), and those without coordinates are
  laid out around the located ones by stress majorization, so that distance
  follows the number of pathways, and the ways to a lone exit are spread over the
  distance to it (`gtfs/unplaced-stops`).
  `layersLayout` adds the station itself, on its level or else on the highest
  plate.
- `diagram-lines.ts` joins the nodes of each level to places, by the rule of the
  map: only stops that the feed gives equal coordinates share a place. A pathway
  that starts and ends at one place has no line, so its icon is there, one per
  mode with the number of its connections, below the marker. An icon never stands for a
  stop: each keeps its marker, with a number from two on that lists them.
- The layers are a parallel projection of metres (`diagram-camera.ts`), stacked
  by `diagram-stack.ts`. The reader is always above, so drawing the plates from
  the lowest up is right from any side; what stands between two plates is cut at
  each plate it passes and sorted by nearness. Icons, then the markers of stops,
  then their numbers are over all plates, in the order of the map, so that no icon
  of any level covers a stop.
- The layers are painted on one canvas, at rest as in motion (`diagram-pen.ts`,
  `diagram-marks.ts`), since a turn moves every mark and elements for them are
  many times slower. `layersScene` makes the pieces, bottom first, each with how it
  is painted, what it holds and the `Thing` it stands for, so a drag builds no new
  drawing; labels are placed again when it ends. `pieceAt` in `diagram-hit.ts`
  finds what is at a point. The svg over the canvas takes the pointer and has a
  `rect` for each node, number, icon in its place and level name, for the keyboard and readers only: there is
  no element for a pathway with a line or a shape. The graph is SVG.
- A pathway is one `Thing` (`diagram-thing.ts`): its line, its icon or number and
  its arrow light up together, whichever is pointed at, here and on the map.
- The cursor is the pointer only on what a click opens, by the same `Thing` as the
  click and `onHover`, and that of the map elsewhere. It is found again when the
  drawing moves under a pointer that rests.
- `diagram-place.ts` is the way back, from a point of the pane and a level to a
  position.
- `diagram-pivot.ts` picks what the layers turn around, once for each drag, and
  that spot stays fixed on the screen: what is under the pointer, else the part
  of a plate in sight nearest the pane's middle; for the compass and keys the
  focus, else the station's middle, if in sight. Only buttons and keys move an
  untouched view to keep all of the station in it, never a drag.
- `diagram-zoom.ts` zooms as MapLibre does the map: its numbers are MapLibre's
  own, so check them against `scroll_zoom.ts` there after an update. With
  `prefers-reduced-motion` each zoom is there in one frame.
- `diagram-gestures.ts` alone listens to drags, wheel and keys, and tells a
  `Steered` what to do. `diagram-look.ts` says where a drawing starts and what
  stays in place when it is made anew.
- `diagram-flights.ts` draws stairs that are mapped as a line. Steps are square
  to the way and turn only around a bend, up to the line that halves its angle, so
  that each is level and ends on the outline. The width is a symbol: a bend
  without room for it makes all of the stairs narrower. No landing is drawn,
  since none is published.
- `station-shapes.ts` reduces an OSM element to a kind, levels and an outline.
  `osmLevels` is what OSM says, for text only; compare `levels` with
  `level_index`. `plate-shapes.ts` says which plate a shape is on: equal numbers
  only. A building or an entrance that OSM gives no floor and does not call
  underground is where OSM's floor 0 lands (`isAtStreet`); on the map it stays
  without a level. Stairs are a flight between two plates only when OSM names two levels
  that both have a plate and `incline` says which end is up; else they lie flat.
  Stairs that are mapped as a surface never say where their ends are, so a shaft
  joins their outlines on all plates from the highest to the lowest.
- `floor-match.ts` finds the feed's level for each OSM floor: where most of its
  platforms have a stop, else moved like the nearest floor that was compared, with
  the street, 0, staying, and never in another order. A reader's choices go over
  that. The rule comes from ADR 0006 of gtfs-zone-stations.
- `shape-relations.ts` says which stops lie within a shape, which shapes touch and
  which of several is meant by a click: the smallest. The feed's nodes and
  pathways win over all of them. A stop is within an OSM object; never say that
  the two are the same.
- In the graph every node is named or counted. A box names the focus and what
  connects to it and counts the rest in "+N more"; a click on a box lists all of
  it.
- Never cut the end of a name, which often tells it from the next one:
  `diagram-text.ts` wraps. In the layers the focus is always named; any other name
  that has no room is left out until the reader zooms in, as on the map. The name
  of a level stays in the pane, at its left edge if need be.

## Station views

An app that opens a station has the same views of it: the map, the layers and the
graph, with one open object. The app owns that object, the rows and the URL.

```ts
const pane = new StationPane(document.getElementById('map')!, {
  mapOnly: ['auto-zoom-mount'], // ids of what hides with the map
  onPick: (kind) => {}, // the switch: 'map', 'layers' or 'graph'
  onOpen: (targets) => {}, // the rows that were clicked
  onEmpty: () => {}, // one click on empty space, not the first of two
  onHover: (targets) => {}, // the rest is optional
  onLevel: (level_id) => {}, // for an app with pages of levels
  onShape: (shape_id) => {}, // for one with pages of OSM shapes
  isDismissal: () => false, // true for a press that only closes an editor
});
pane.show({ station_id, kind, rows, key, focus, ring, shapes, notice });
```

- `gtfs/station/station-pane.ts` hosts the switch and the `DiagramView`, whose
  content (above) it passes on. `pane.bar` has room for more buttons. `show`
  returns whether it uncovered the map.
- `gtfs/station/station-views.ts` has the pure part: `viewInParams` and
  `withViewParam` for `view=` in the hash, absent for the map.
- `map/station-click.ts`: `stationClickAt(map, point, stops.clickLayer)` gives the
  rows that a click on the map means, as `onOpen` does for a drawing: a stop on
  its marker with any others on the very same spot, else the nearest line, all rows
  of an icon in its place or a shared line, or the stops of a number. A host with layers of its own over the station's passes them as an overlay.
- `gtfs/station/station-choice.ts`: `chooseTarget(targets, lookup)` lets the reader
  pick one of several, and answers at once for one.
- On the map, `StationInternalsLayers` marks and fades by `setFocusedPathway`,
  `setFocusedStop` and `setHoveredPathway`; `setSpotlight` is for a focus that is
  neither, such as a level. Its `onTouched` goes to `StopMarkerLayers.setSpotlight`.
- `gtfs/station/hover-rows.ts` marks in the views what is pointed at in the rows of
  a page, and the other way round.
- `gtfs/station/pathway-direction.ts` is how a pathway's page shows its direction:
  an arrow between its ends, the words, and a switch between the two rows of one
  published once per direction.
- `gtfs/stop-mark.ts` has the icon of a stop in a list and the size of its mark.

## GTFS spec

`gtfs/spec/` is the GTFS Schedule reference as data, plus the Google overlay:

- `gtfs-spec.ts`: `baseGtfsSpec` (the reference, verbatim) and `gtfsSpec`
  (with `extensions/google.ts` applied). `files/*.ts` hold one file each.
- `types.ts`: each file's `primaryKey` (fields, `*` or `none`, as the
  reference states it) and per-field type, presence, enums and foreign keys.
- `primary-keys.ts`: `GTFS_PRIMARY_KEYS`, the row key per table derived from
  `primaryKey`, with `getGTFSPrimaryKey` / `getNaturalKeyField`.
- `adapter.ts` derives lookups and Zod schemas from a spec; `field-types.ts`
  holds the field type validators, with their messages in their own small
  catalog (`messages.ts`) so a worker building schemas bundles nothing else.

`pnpm check-spec` diffs the spec against `reference/gtfs-reference.md` and
`reference/google-reference.md` and fails on drift, primary keys included;
[reference/README.md](reference/README.md) covers refreshing the snapshots.
`zod` is a peer dependency for the schemas.

## GTFS-realtime spec

`gtfs/rt-spec/` is the GTFS-realtime reference as data: every message and
enum, one area per `files/*.ts`. `index.ts` exports `gtfsRtSpec` and the
lookups `rtMessage`, `rtField`, `rtEnum` and `rtEnumValues`. Enums are
top-level and referenced by name from a field's `enumName`; the two
`ScheduleRelationship` enums are qualified by their message
(`TripDescriptor.ScheduleRelationship`, `StopTimeUpdate.ScheduleRelationship`).
A field's `gtfsField` names the schedule column it refers to or mirrors.

`pnpm check-rt-spec` diffs it against `reference/gtfs-realtime-reference.md`
in both directions: every reference message and enum must be declared, and
everything declared must match.

## Field labels

`gtfs/field.ts` labels a spec field wherever an app shows one. A `FieldRef`
names it: `gtfsField('stops.txt', 'stop_name')` or
`gtfsRtField('Position', 'odometer')`. The label text is a plain-language
name from `gtfs/spec/labels.{en,fr,de}.ts` (a test keeps them complete
against both specs), linked to the reference and carrying a portal tooltip
with the verbatim definition and translated lines for the field's name, type
and presence.

- `fieldRow` / `optionalFieldRow`: read-only, label beside the value.
  `prop()` in `entity-render.ts` stays for derived values that are not spec
  fields.
- `fieldControl`: editable, label stacked above the control.
- `fieldHeader`: a `<th>`. `fieldLabel` alone for anything else.
- `fieldLabelText`, `fieldSpecUrl`, `fieldTooltip` for the parts.
- `renderRawFields(file, row)` / `renderFieldTable(entries)`: a record's
  fields as sent, each with its label and raw name.

An absent value is `notReported()` from `entity-render.ts`, never a local
dimmed span.

A ref the spec lacks renders its raw name in italics with a "non-spec" badge
and no link. The app calls `initFieldTooltipPortal()` once at boot.

## Published data

The load modal's feed catalog is fetched at runtime from `https://data.gtfs.zone`
(`gtfs/data-origin.ts`), published daily by feed-catalog: `search.json`, a
compact cut of `feeds.json` listed in `manifest.json` with its hash, one entry
per transit system from Transitland, the Mobility Database and rt.gtfs.zone,
with the last reachability check of each of its roles. `gtfs/feed-catalog.ts`
loads it (falling back to `feeds.json` when the manifest does not list it),
`gtfs/feed-search.ts` searches it and `gtfs/feed-badges.ts` renders a feed's
state and role chips. The modal lists the feeds the host app can use by default
(a schedule that answered; in the visualiser, plus a realtime role that did),
newest schedule first, with a "show all" toggle. Nothing is baked into a
consumer's `public/`.

## Published stations

`gtfs/station/station-catalog.ts` reads the station dataset that
gtfs-zone-stations publishes at `https://stations-data.gtfs.zone`:

```ts
const catalog = new StationCatalog('https://stations-data.gtfs.zone/');
const index = await catalog.loadIndex();
const [nearest] = stationsNear(index, 46.949, 7.44, 300); // metres, nearest first
const bundle = await catalog.loadBundle(nearest); // stops, levels, pathways
```

`stationsNear` includes the radius itself and leaves out stations without a
position. A missing file or another `schemaVersion` throws. `license` of a bundle
is its source's: credit it.

## OSM shapes

What OpenStreetMap has at a station (platforms, stairs, rooms, buildings), for the
station of any feed. gtfs-zone-stations cuts OSM into static files, one per cell of
a grid and region, and knows of no feed (its ADR 0008); only the browser brings the
two together:

```ts
const cells = new OsmCells('https://stations-data.gtfs.zone/'); // one per page
const graph = buildGraph(rows);
const file = await cells.load(shapePlaces(graph), signal); // rejects on a failure
const shapes = shapesAtStation(graph, file.features); // again when a stop moves
const floors = guessFloors(graph, shapes.shapes);
const moved = moveShapes(shapes, withChoices(floors, new Map(), new Set()));

const layers = new OsmShapeLayers(map, { before: () => stops.bottomLayer });
layers.addLayers(); // once the style is loaded, and after every basemap change
layers.setShapes(moved); // null hides them, and remove() takes the layers off
pane.show({ ...content, shapes: moved });
```

- `gtfs/station/osm-cells.ts` loads the cells within 30 m of the places, from every
  region that lists them, and gives each element once. A file is loaded once per
  `OsmCells`. When one does not load, the whole call rejects and the next call asks
  for it again. Aborting rejects the call, but not a file that another station waits
  for too.
- **No features means one of two things**: OSM has nothing near transit there, or no
  covered region holds the place. The files do not tell them apart, so say neither.
- `attribution` and `license` of what `load` gives are for the page. The map and the
  pane show `OSM_CREDIT`, the same text as a link, by themselves.
- `gtfs/station/osm-shapes.ts` keeps what comes within 30 m of a stop that has a
  position, or of the station's own point if none has, in metres at that latitude.
  Buildings follow the same rule. A shape is kept whole.
- Floors are read from `level` and `repeat_on` as the OSM wiki defines them, a value
  that is unclear in any part giving none (`osm-levels.ts`), and `floor-match.ts`
  finds the feed's level for each.
- A platform (`railway=platform` or `public_transport=platform`) whose `ref`, split at
  `;`, has the exact `stop_id` of a platform or boarding area of the station is on the
  level of that stop (`stopLevels`). It goes before a `level` tag of its own and before
  a reader's choice of a floor, since it is no guess; the tag still counts in the
  matching of the floors. Stops on different levels put the platform on each of them. A
  stop without a usable `level_index` says nothing.
- `map/osm-shape-layers.ts` draws them, under the layer that `before` names, and marks
  and fades by `setFocus(level, shape)` and `setHovered(id)`. Search `SHAPE_HIT_LAYERS`
  under a pointer and give what is found to `shapeAt`, after the station's own rows,
  which win.

## Load modal

`showLoadModal(options)` from `ui/load-modal` is every app's way into a feed,
in two pages:

- The list: app rows (`options.sections`, each under its `heading`, which
  `headingHref` makes a link), a "Custom feed" row, pinned
  catalog rows (`options.pinned`, catalog feed id to a note line), the stored
  feeds (`options.library`), then the catalog. A stored feed opens in one
  click; its Refetch button, a catalog row and the custom row open the
  details page. A stored feed whose source URL is a catalog schedule takes
  that catalog row's look (and the row is not listed twice), badged "open" or
  "last opened" with its download date (`StoredFeedOffer.savedAt`). A stored
  row has a Delete button only when the library gives `onDelete`.
  `options.appFeedsOnly` leaves only the app rows and the stored feeds: no
  custom row, no catalog (it is not fetched), no Refetch, and no Load button
  unless `options.details` or `options.linkedWith` is given. The search then
  sits above the rows and the modal is as tall as they need.
- The details page: the schedule and realtime URL fields, proxy toggles and
  zip upload, filled from the pick, with Back and Load. A pick with a
  catalog id links "All data for this feed". `options.details`
  adds an app block (html, `mount`, `read`) per pick; its value comes back as
  the result's `details`, and Load stays disabled while `read` returns an
  error. Load needs a schedule unless `options.allowRealtimeOnly` is set,
  which also accepts realtime endpoints alone (`isComplete` and
  `describeMissing` take the same option).

`util/data-links` builds the links to the data pages on gtfs.zone:
`DATA_INDEX_URL`, `datasetUrl(id)` and `feedDataUrl(feedId)`. Link a feed only
when its catalog id is known.

`ui/calendar-input` gives a details block its dates: `attachCalendarInput` pops
the month grid from a text input, `mountCalendar(container, options)` renders
it open in place and returns `{ value(), update(changes) }`.

## Marks

`src/marks/` is the one source of how a stop, a pathway and a line look, on the
map, in lists and keys and in the station diagram. It imports neither MapLibre
nor the DOM.

- A mark is, from outside in: a pale edge, an ink outline, a flat inside, an ink
  glyph. A place is round. A pathway is a rounded square on its line, or on its
  place where it has none, and wider with a number of several. A generic node is a plain dot, a boarding area
  is half filled, and a stop without a location of its own has a dashed outline.
- A line is a core in a casing of a pixel a side, both at full opacity. A dashed
  line has no casing, and a colour that holds by itself.
- No state is told by colour alone: added, changed and removed have a sign.
- Colours follow the ground of the basemap (`MapGround`), not the page theme.

Every mark holds on every ground: 3:1 against each area of both vector basemaps,
4.5:1 for text (WCAG 2.2). `tests/marks-contrast.test.ts` checks it against
`fixtures/basemap-grounds.json`, which `pnpm fixtures:grounds` reads from the
styles in `fixtures/basemap/`. What is faded on purpose (`FADED`) is exempt.

| module                | what it gives                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `marks/tokens`        | colours by ground, sizes by role and zoom, widths, `FADED`, `HIT_PX`                                                                   |
| `marks/contrast`      | `casingFor(color, ground)` for a line, `onGround(color, ground)` for a colour without a casing, `textOn(fill)`                         |
| `marks/glyphs`        | the glyph paths, and the mark of a `location_type` and a `pathway_mode`                                                                |
| `marks/shapes`        | a mark as shapes on a 24 unit grid                                                                                                     |
| `marks/svg`           | `stopIcon(location_type, { located, ring })`, `pathwayIcon(mode, count)`, `signIcon(state)`, `objectIcon(kind)`: icons with equal room |
| `marks/canvas`        | `paintShapes(context, shapes)`                                                                                                         |
| `map/basemap-control` | `mapGround(map)`, and `mapAccent(map)`, the theme's colour where it holds on the basemap                                               |

On a map with a `StopMarkerLayers`, `stopImageId` and `signImageId` from
`map/stop-marker-style` name the pictures of single marks, in any state.
`pathwayKeyRows()` from `gtfs/map-key` gives the key rows of the pathways. A route
feature carries `routeCasings(color)`, and `routeCasingColor(ground)` from
`map/layer-specs` picks the one to draw.

## Stop markers

One look for stops and stations on every map. An app gives data and states, and
sets no size, colour, zoom or paint value.

- `gtfs/stop-markers` turns stops and their lines into feature properties:
  `stopMarkers({ ids, types, parents }, lines, linesAt)` returns one
  `StopMarker` per row (`kind`, `ring`, `badges`), a station with the lines of
  everything inside it. `stopLine(route)` makes a line from a route with
  resolved colours, `routesAtStops(store)` in `gtfs/store/feed-queries` gives
  `linesAt`. Without lines the same shapes come in neutral, and so does the
  badge of a line without a colour, which the ring leaves out. A station whose
  lines have different colours is an interchange; `StopMarkerKeys` is the one
  place that decides it. Beside any other line, buses give the ring no colour,
  and their badges come last. `stopNames(columns, names, platformCodes)` calls
  a platform in a station by its `platform_code`, and leaves out names that repeat
  the station's.
- A feature carries `stop_id` (the source's `promoteId`), `name`, the marker's
  properties, and `unlocated: true` where the position is another stop's.
  Tiles made on demand pass them through `stopTileProperties(properties, z,
maxzoom)`, which leaves names and badges out of the zooms that do not draw
  them.
- `StopMarkerLayers` from `map/stop-marker-layers` draws a source:

```ts
const stops = new StopMarkerLayers(map, { source: 'stops', sourceLayer });
stops.addTo(beforeId); // again after every basemap change
stops.setStopCount(n); // a small feed shows its stops at any zoom
stops.setFocused(id); // a filled ring around it, and above the others
stops.setHovered(ids); // a thin ring, costs no tile layout
stops.setSpotlight(ids); // fades the others; null ends it
stops.setKept(ids); // drawn whatever the zoom and the spotlight
stops.setFilter(filter);
stops.refreshTheme(); // from the theme controller
stops.clearImages(); // when the feed or its route colours change
```

`stops.clickLayer` is the layer to hit test and `stops.bottomLayer` the one to
put other layers under. A second set on one map takes a `prefix`, and
`fade: 'insides'` or `'never'` if its stops should not wait for their zoom. The
colours follow the basemap (`mapGround` in `map/basemap-control`), not the page
theme. Names use the basemap's glyphs; a raster basemap has none, and MapLibre
draws them with local fonts. Names keep off the markers. Where there is no room
the name of a stop, a platform or an entrance is left out, while from zoom 16, and in an
open station, a station's name lies over the markers.

With several sets on a map, call `addMarkers` on each and then `addLabels` on
each in place of `addTo`, so that no marker of one covers a name of another.
Images drawn on demand register a prefix with `drawMissingImages` from
`map/missing-images`, as a map has one resolver.
`RtMapController` does all of this itself.

## Realtime map marks

`RtMapController` draws three marks beyond the vehicles themselves:

- Route badge: the route's short name in a pill of the route colour against
  each vehicle, from zoom 15. No wiring.
- Delay ring: the vehicle's outer ring in the `formatDelay` colours, in a thin
  outline.
  `setVehicleDelaySource(fn)` gives each vehicle's delay in seconds (the
  viewer passes `RtIndex.delayForVehicle`); without it the ring stays dark.
- Stop alerts: a square marker over each drawn stop an active alert names,
  coloured by the worst severity there, from zoom 11. The app calls
  `showStopAlerts(records)` on every alerts poll. A click selects the stop.
  While stops are spotlit, markers off them dim.

`focusAlert(alert)` frames and spotlights what an alert names: its stops, a
route-only selector's route, a trip's stops (else its route). An alert naming
only agencies or route types keeps the view. `realtimeKeyRows()` from
`gtfs/map-key` gives the map key rows for all three marks.

## Releasing

`gh workflow run release.yml` runs `cz bump` on `main`, which writes the version
into `package.json`, updates `CHANGELOG.md` and cuts the annotated `vX.Y.Z` tag,
then pushes the commit and the tag. Then repin each consumer. A shared change is
one commit here, one tag, and three consumer bumps.

Restart any dev server the repinned app has running. The `gtfs-zone-web-common` alias
resolves through a pnpm symlink to a path in the store, and a repin swaps that
symlink for a new one. Vite does not watch `node_modules`, so every app file
whose transform is still cached keeps importing the old store path: the browser
then loads two copies of a shared module, one per path, and each copy gets its
own module-level state. `util/module-state.ts` keeps that from corrupting
anything and logs `loaded twice` when it happens; the restart is still the fix.
