# AGENTS.md

Shared browser-side library for the gtfs.zone frontends (editor, rt-viewer,
rt-manager, feed-list). It ships raw TypeScript under `src/` with no build step
and is consumed as a git dependency pinned by tag; it has no deployment.

## Commands

```bash
pnpm run check          # typecheck + lint + check:exports
pnpm run check:exports  # flag exports no consumer imports
```

## Architecture

Five peers by domain, not the apps' `modules/utils/types` split: `src/ui/`
(chrome with no GTFS), `src/gtfs/` (the transit domain, including its
rendering), `src/map/` (everything importing maplibre-gl), `src/marks/` (how
things look), `src/util/` (pure).
The public surface, the app shell and the four edits a consumer needs are in
[README.md](README.md).

- **No barrel `index.ts` files.** Every module is its own entry point
  (`gtfs-zone-web-common/ui/navbar-actions`). Barrels would defeat
  `check:exports`, which stands in for knip's export check here.
- **A module arrives by moving out of an app, not by being copied.** Once here
  it is edited here, never in parallel in a consumer.
- **Nothing app-specific belongs here.** If it only makes sense for one app, it
  stays in that app.
- **Peer dependencies stay peers.** A second copy of maplibre is a broken map.
  `gtfs-realtime-bindings` is an optional peer. `gtfs/rt-poller.ts` is its one
  value import; everything else imports it as a type, so only an app that
  imports the poller pulls protobufjs into its bundle.
- `src/tools.json` is the one list of tool hosts and URLs (`ui/tools.ts`
  validates it). The tool switcher and the About links read it; a new tool
  goes there with a `tool.*` string in every catalog. `status` is `"stable"`
  (default) or `"beta"`; a tool that is not public yet is left out.
- `src/gtfs/station/` draws one station from its GTFS rows, as layers in 3D or
  as a graph. The host owns rows, focus and shapes; no drawing may import an
  app's state, routing or fetching, or take a published station id for granted.
  Rows can be half finished in any way and must not throw
  (`tests/station-half-finished.test.ts`). All but `diagram-view.ts`,
  `diagram-gestures.ts` and `diagram-pen.ts` is plain data in and strings or data
  out, without a DOM.
  Its rules are in [README.md](README.md#station-diagram).
- `src/gtfs/station/station-catalog.ts` is the client of the dataset that
  gtfs-zone-stations publishes. It stays free of DOM and imports only types, so
  that any tool can take it. The files' contract is `schema/` in that repo: a
  change to it needs a change here
  ([README.md](README.md#published-stations)). The same holds for `osm-cells.ts`
  beside it, which loads OSM shapes for the station of any feed: nothing on that way
  may need the dataset, and a cell that does not load is never "nothing there"
  ([README.md](README.md#osm-shapes)).
- `src/marks/` is the one source of colours, sizes, glyphs and icons of stops,
  pathways and lines, for the map, lists, keys and the station diagram
  ([README.md](README.md#marks)). No other module draws its own copy or has a hex
  of its own for them. A feed's colour gets its casing from `casingFor`, any
  other coloured line goes through `onGround`; `tests/marks-contrast.test.ts`
  holds the contrast.
- Stops and stations look the same on every map. `gtfs/stop-markers.ts` makes
  the feature properties, `map/stop-marker-style.ts` makes plain layer specs from
  `marks/`, `map/stop-marker-layers.ts` puts them on a map
  ([README.md](README.md#stop-markers)). No app sets a paint value of its own. A
  ramp that reads a feature or its state needs whole zooms as its stops, since
  MapLibre samples it only there (`tests/stop-marker-style.test.ts`). A map has
  one missing image resolver: register with `map/missing-images.ts`.
- Pathways look the same on the map and in the station diagram: solid lines in
  the colour of their category, the mode named by the icon alone
  (`map/pathway-style.ts`). On the map (`map/station-internals.ts`) one
  connection between two places is a straight line, two are a bowed line each
  (`map/pathway-fan.ts`), symmetric and in the order of their ids, and from
  three on they share one line with their number, without an icon if their modes
  differ. Every line has its icon, however short it is or crowded the station,
  the rarer kinds on top (`pathwayIconRank`). A way published once per direction is one connection, except for
  escalators and moving sidewalks (`gtfs/pathway-connections.ts`, the one rule for
  this). A pathway that ends where it starts is in an icon below the marker of its
  place, one per mode with the number of its connections. Every row is in one line or one such icon
  (`pathway_ids`), and every stop has its marker, in a number from two at one
  place on, so a click can always reach both. An icon never stands for a stop
  (`tests/station-reach.test.ts`). Stops are one place only where
  the feed gives them equal coordinates, with no distance threshold (`placesOf`);
  in the layers each level has places of its own. A stop without coordinates is
  never one place with another: `gtfs/unplaced-stops.ts` puts it between the
  stops its pathways join it to, the same in every view. An arrow beside the icon
  says that all of a line is walked one way. Its line, icon and arrow are one
  thing to the pointer and light up together in every view.
- The map and the station diagram follow the same rules through the same
  functions: `joinPlaces` (`gtfs/station/places.ts`), `buildStopCoordResolver`,
  `stopLabel` and `touchedBy`
  (`gtfs/station/touching.ts`: what an open stop or pathway does not touch
  fades). Change the function, never one view.
- The views of an open station are shared too: the switch and the drawings
  (`gtfs/station/station-pane.ts`), what a click means (`map/station-click.ts`,
  `gtfs/station/station-choice.ts`) and the rows of a page
  ([README.md](README.md#station-views)). An app adds what only it has through
  their options.
- The feed catalog is not source here: `gtfs/feed-catalog.ts` fetches it from
  `https://data.gtfs.zone`, published by feed-catalog.

## UI conventions

These apply here and in every consumer:

- No `cursor-help` (the question-mark pointer), on tooltip triggers or anywhere.
- The browser's own tooltip never shows: a `title` is drawn by the shared
  tooltip (`util/tooltip-position`, started by `initFieldTooltipPortal()`).
  It draws in one permanent host in `body`, so opening one does not restyle
  an open modal.
  No daisyUI `tooltip` / `data-tip`. A disabled control gets no pointer
  events, so its `title` goes on a wrapper.
- An on/off setting is a daisyUI `toggle`, never a `checkbox`. The hidden
  inputs behind `swap` icon buttons are the only checkboxes.
- Rows picked from a list are highlighted with `SELECTED_ROW_CLASS` from
  `gtfs-zone-web-common/ui/selectable-row`, not a per-row checkbox. A list
  that picks many rows for one action (a Check instance list,
  `ui/instance-list`) dims rows that cannot be picked, with the reason as
  their tooltip. Its fix runs from one apply button; with several actions,
  a radio `join` above that button picks the one action for the whole
  selection.
- A fix runs once per selected row, and its apply button says so (the
  action's `apply`): verb, count, then what one instance is, usually
  "rows" ("Delete 3 rows", "Trim 3 rows"; "Simplify 3 shapes" where an
  instance is a shape). A merge says where each copy goes: "Merge 2
  copies, each into its original". The confirm repeats that text as its
  title, and its body says what happens to each row ("Each of the 2 copies
  merges into the row it duplicates"). The radio choice shows the bare
  verb (`label`). Every language follows the same pattern.
- A keyboard shortcut (`ui/keyboard-shortcuts`) does nothing while a modal is
  open, so the browser's own keys work there. A command a modal must keep says
  so with `allowInModal`, which gets the topmost modal's element. A focused
  select blocks a command too, but for one with `allowInSelect` (undo, redo).
- Realtime data that is arriving is marked with `liveDot()` from
  `gtfs-zone-web-common/ui/live-dot`, not a hand-made green dot or badge.
- A navbar count is set through `setNavbarBadge` (`ui/navbar-actions`), or
  `setIssueNavbarBadge` (`ui/issue-list`) for a Check count: compact text,
  full count in the tooltip, never a raw `textContent`.
- Navbar labels are opt-in: give an action a `shortLabel` (one or two words,
  `ui/navbar-actions`) and it shows under the icon from `md` up. Give one to
  every icon, link, toggle and locale action or to none. The row then wraps
  instead of running into the brand, and ends in a chevron that hides the
  labels; the choice is kept in `localStorage` (`navbar-labels`).
- Enter in a modal runs its primary action (`showModal`: the first
  `btn-primary`, else Close where that is the only action); a destructive
  action runs on Enter only through an explicit `enterAction`. A control
  that owns Enter (an inline editor, a picker, a popover) calls
  `preventDefault` on it so the modal leaves it alone. A primary button in
  the modal body carries `data-modal-primary`.
- Disable, don't hide, conditional action buttons: render the control
  `disabled`, with a `title` saying why.
- A row or column naming a GTFS or GTFS-RT field is labelled through
  `gtfs/field` (`fieldRow`, `fieldControl`, `fieldHeader`, `renderRawFields`),
  never a raw field name or a hand-written string. `prop()` is for derived
  values only. An absent value is `notReported()`.
- File and column names render through `gtfsName` / `fileNameLink`
  (`gtfs/field`) or backticks, never as bare text. In a catalog string,
  backticks mark the name (`` `stops.txt` ``, `` `{file}` ``); render it
  with `t.html()` (`tHtml`) where it lands in HTML, `t()` where it must be
  plain text. `catalogNameProblems` checks every locale names the same.
  Components that show host copy take it as HTML for this (`labelHtml`,
  `whyHtml`, `titleHtml`, a `{ html }` progress status); instance text
  takes `{ name }` parts, or `{ html }` parts for a whole `tHtml` message.

## Conventions

- **Commits**: Conventional Commits, enforced by the `commit-msg` hook. Setup and
  release are in [CONTRIBUTING.md](CONTRIBUTING.md).
- **Releasing**: push the tag as well as the commit (`--follow-tags`).
  Consumers pin by tag from GitHub, so an unpushed tag breaks `pnpm install`
  for every app that repins. A repinned app's dev server needs a restart.
- **Plans**: write plans to `CURRENT_PLAN.md` at the repo root as a
  checklist (`- [ ]`), ticked off as work lands. It is neither tracked nor
  gitignored: never stage or commit it.
