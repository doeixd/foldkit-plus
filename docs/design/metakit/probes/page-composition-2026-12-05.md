# What the example pages' first-load bundles are made of (2026-12-05)

A measurement, not a change: no source and no ceiling moved. It answers where the 166 to 214 kB of Brotli JavaScript that four pages load at start goes, what the page needs of it, and which design moves would take bytes out.

## Method and its limits

- **Build.** Each page is built as `scripts/bundle-report.mjs` builds it for the bundle tests (`clientBudget`; the workspace packages' `dist`, `foldkit:view-identity` removed, build id pinned), with a source map. The start chunks are the ones the entry loads by static import: one chunk for todo-app and domains-plus, 17 for widgets, and `index` + `entryShell` + `shell` for the site shell. Totals match the budgets' readings (179,291, 166,298, 213,954 and 196,673 bytes), so these are the same programs the ceilings hold.
- **Per package.** Each generated character is attributed to the module its source map names. A package's "Brotli~" is the Brotli size of that package's concatenated share, scaled so the packages add up to the page's real total (each share alone compresses worse than inside the whole, scale 0.89 to 0.97). It is an estimate; the totals are real. The shipped `bundle-report.mjs` splits by module share of the chunk instead and so differs by a few kB per package (effect on todo-app: 54.8 here, 58.5 there).
- **"Unmapped"** is bundler glue (the runtime helper, Vite's preload helper, chunk import lines, text between mapped segments): 2 to 13 kB, not attributable to a package.
- **Import chains** come from Rolldown's static module graph (dynamic imports are not edges), shortest from an entry. The site chains start at `entryShell.ts`. A chain says why a module is in the build, not that the page calls it: a module reached through a package's barrel is kept when anything in it is read, or when it has top-level calls.
- **MetaKit's `dist` was rebuilt** by the report ("its dist is older than its source"), so the readings include the working tree's edits to `packages/metakit/src` made by other agents at the time (`dist` is untracked, nothing was committed from it).
- Scripts (not committed): a build that keeps `graph.json`, and an attribution script that decodes the source maps. Reproduce the totals with `node scripts/bundle-report.mjs <example dir>`.

## Package split, per page

Minified kB and estimated Brotli kB. Package names are the folder names under `packages/` (`metakit` is `@doeixd/metakit`, `mixins` is `foldkit-mixins`, `remote` is `foldkit-remote`, and so on).

### domains-plus search page: 772.8 kB minified, 214.0 kB Brotli

| package | min | Brotli~ | share |
|---|---|---|---|
| effect | 186.8 | 49.9 | 23.3% |
| foldkit (upstream) | 155.5 | 41.5 | 19.4% |
| remote | 109.2 | 29.4 | 13.7% |
| metakit | 52.5 | 15.1 | 7.0% |
| (app) | 56.0 | 14.9 | 6.9% |
| mixins-ui | 33.6 | 10.0 | 4.7% |
| ssr | 27.5 | 8.6 | 4.0% |
| @foldkit/ui | 42.7 | 8.1 | 3.8% |
| mixins (all "other"; no style runtime) | 18.3 | 5.8 | 2.7% |
| bundle | 14.8 | 4.7 | 2.2% |
| surface | 12.9 | 4.3 | 2.0% |
| primitives | 10.3 | 3.3 | 1.6% |
| mirror | 8.4 | 3.3 | 1.5% |
| site | 9.4 | 3.1 | 1.4% |
| @floating-ui (dom, core, utils) | 17.3 | 6.3 | 2.9% |
| entity | 6.0 | 2.2 | 1.0% |
| media, metadata, platform-browser | 2.9 | 1.4 | 0.7% |
| (unmapped) | 8.4 | 2.1 | 1.0% |

Parts of the larger packages:

- **effect** (186.8 min, about 49.9 Brotli): Schema family 58.2 min (about 15.5 Brotli: `SchemaAST` 27.2, `Schema` 10.7, `internal/schema/*` 8.7, issue/parser/formatter the rest); Fiber runtime and Effect core 57.1 (about 15.2: `internal/effect` 33.4, `core`, `Layer`, `Context`, `Duration`); Stream, Channel, PubSub, Queue 21.6 (about 5.8); data (`HashMap`, `Equal`, `Array`, `Option`) 20.7 (about 5.5); other 29.2.
- **foldkit** (155.5 min): `html` 57.2 (the element and attribute constructors, `html/index.js` alone 45.4, plus `boundary`), `runtime` 34.2, `snabbdom` 14.9, `hydrate` 8.7, `dom` 8.1, `domReflection` 8.1, devtools 6.2.
- **metakit** (52.5 min, 58 modules): `ops/*` 11.1 (the evaluator), `operationDefine` 3.5, `transitionStep` 3.4, `path` 2.3, `checkOf` 2.2, `nodeText`/`nodeKey`/`nodeTree` 5.1, `pathSchema` 2.0, `transitionLift`/`Make`/`Opaque`/`variantWrite` 6.4, `valueCheck` 1.6, `schemaNumericChecks` 1.6, `machine*` 2.2, `writeHoldsOf` 1.4. No prover, SQL, solver or judge module is in the build.
- **remote** (109.2 min, 25 modules): `model` 27.1, `remote` 16.2, `domain` 13.1, `coalesce` 4.7, `resume` 4.0, `diagnostics` 3.4, `store` 3.4, `retain` 3.3, `selection` 2.8, `wire` 2.8, `client` 2.3, then 14 more under 2.1 each.
- **ssr** (27.5 min): `resumable` 6.6, `shared` 6.4, `client` 5.4, `keep` 3.7, `listen` 3.7.
- **@foldkit/ui** (42.7 min): `listbox/shared` 21.8, `dialog` 9.3, `anchor` 4.9, `animation` 3.2. **mixins-ui**: `windowList` 9.4, `listboxShared` 6.3, `sheet` 6.1.

Top 15 modules (min kB; Brotli kB is the module compressed alone):

| # | module | min | Brotli alone | brought in by |
|---|---|---|---|---|
| 1 | `foldkit/dist/html/index.js` | 45.4 | 12.2 | `entry.ts` > `ssr/client` > `ssr/shared` > `foldkit/html/public` |
| 2 | `effect/dist/internal/effect.js` | 33.4 | 11.5 | `entry.ts` > `ssr/client` > `effect` barrel > `Cache.js` |
| 3 | `effect/dist/SchemaAST.js` | 27.2 | 8.7 | `entry.ts` > `ssr/client` > `effect` barrel |
| 4 | `remote/model.js` | 27.1 | 8.5 | `entry.ts` > `remote/index` |
| 5 | `@foldkit/ui/dist/listbox/shared.js` | 21.8 | 4.5 | `app.ts` > `@foldkit/ui/listbox/public` |
| 6 | `remote/remote.js` | 16.2 | 6.3 | `entry.ts` > `remote/index` |
| 7 | `remote/domain.js` | 13.1 | 5.1 | `entry.ts` > `remote/index` |
| 8 | `effect/dist/Schema.js` | 10.7 | 3.7 | `entry.ts` > `ssr/client` > `effect` barrel |
| 9 | `src/client/view.ts` (app) | 10.3 | 3.9 | `entry.ts` |
| 10 | `site/index.mjs` | 9.4 | 3.5 | `app.ts` > `site.ts` |
| 11 | `src/client/app.ts` (app) | 9.4 | 3.1 | `entry.ts` |
| 12 | `mixins-ui/windowList.js` | 9.4 | 3.7 | `app.ts` > `mixins-ui/index` |
| 13 | `@foldkit/ui/dist/dialog/index.js` | 9.3 | 2.1 | `app.ts` > `@foldkit/ui/dialog/public` |
| 14 | `src/client/style.ts` (app) | 8.7 | 2.7 | `view.ts` |
| 15 | `foldkit/dist/hydrate.js` | 8.7 | 3.1 | `ssr/client` > `foldkit/runtime` > `renderer` |

### todo-app: 636.3 kB minified, 179.3 kB Brotli

| package | min | Brotli~ | share |
|---|---|---|---|
| effect | 207.6 | 54.8 | 30.6% |
| foldkit (upstream) | 149.5 | 40.8 | 22.7% |
| mixins | 78.9 | 22.1 | 12.3% |
| metakit | 59.7 | 17.3 | 9.7% |
| sync | 32.5 | 10.0 | 5.6% |
| (app) | 30.9 | 8.5 | 4.8% |
| agent | 22.2 | 7.1 | 3.9% |
| surface | 12.7 | 4.2 | 2.3% |
| mirror | 10.9 | 4.0 | 2.2% |
| bundle | 8.1 | 2.8 | 1.5% |
| mixins-ui | 7.4 | 2.2 | 1.2% |
| agent-webmcp | 3.6 | 1.5 | 0.8% |
| primitives, @foldkit/ui, metadata, mixins-surface | 3.8 | 1.8 | 1.0% |
| (unmapped) | 8.5 | 2.2 | 1.2% |

Parts:

- **effect** (207.6 min): Schema family 72.4 (about 19.1 Brotli; `SchemaAST` 26.7, `internal/schema/*` 25.0 of which `toJsonSchemaDocument` 12.2, `toRepresentation` 3.7, `toEquivalence` 2.8, `interpreter` 2.4); Fiber runtime and core 57.4 (about 15.2); Stream, Channel, PubSub, Queue 30.5 (about 8.1; `PubSub` alone 16.8); data 17.8; other 29.5 (`Optic` 4.6, `Metric` 2.6, `KeyValueStore` 1.8, `Base64` 2.2, `BigDecimal` 1.9, `Semaphore` 1.8).
- **mixins** (78.9 min): the shipped report splits it as style runtime 39.1 min (11.0 Brotli: `theme/knobs` 13.0, `theme/oklch` 6.4, `style` 5.9, `theme/gamut` 3.2, `inject` 2.5, `styleRules`, `styleValue`), style data 16.9 (4.8: `defaults` 5.4, `theme/tokens` 5.4, `iconMasks` 4.7 in part), other 22.8 (6.4: `resolver` 4.9, `slotView` 2.8).
- **metakit** (59.7 min, 60 modules): `ops/*` 16.9 (`kind` 3.8, `folds` 2.1, `foreignCall` 1.4, `core`, `eval`, `arr`, `rows`, `partialRows`), `footprint` 4.0, `transitionStep` 3.4, `path` 2.4, `transitionLists` 2.3, `checkOf` 2.2, `nodeText` 2.1, `pathSchema` 2.0, `transitionLift` 1.8, `variantWrite` 1.6, `nodeKey` 1.6, `transitionMake` 1.6, `valueCheck` 1.6, `schemaNumericChecks` 1.6. No prover, SQL, solver or judge module.
- **sync** (32.5 min): `sync` 12.8, `mount` 5.3, `make` 3.5, `transport` 2.8, `indexedDb` 2.7. **agent** 22.2 plus **agent-webmcp** 3.6.

Top 15 modules:

| # | module | min | Brotli alone | brought in by |
|---|---|---|---|---|
| 1 | `foldkit/dist/html/index.js` | 45.4 | 12.2 | `sheet.ts` > `mixins/index` > `mixins/slotView` > `foldkit/html/public` |
| 2 | `effect/dist/internal/effect.js` | 33.2 | 11.4 | `client.ts` > `effect` barrel > `Cache.js` |
| 3 | `effect/dist/SchemaAST.js` | 26.7 | 8.6 | `client.ts` > `effect` barrel |
| 4 | `agent/index.mjs` | 21.5 | 7.5 | `client.ts` > `agent-webmcp` |
| 5 | `effect/dist/PubSub.js` | 16.8 | 3.3 | `effect` barrel (also `Stream`, `Channel`, `SubscriptionRef`) |
| 6 | `mixins/theme/knobs.js` | 13.0 | 4.0 | `sheet.ts` > `mixins/theme` > `knobsMembers` |
| 7 | `sync/sync.js` | 12.8 | 4.3 | `client.ts` > `sync/index` |
| 8 | `effect/.../toJsonSchemaDocument.js` | 12.2 | 4.1 | `effect` barrel > `Schema.js` (JSON Schema for the agent's tools) |
| 9 | `mirror/index.mjs` | 10.9 | 4.4 | `client.ts` > `agent.ts` > `app.ts` |
| 10 | `effect/dist/Schema.js` | 10.0 | 3.5 | `effect` barrel |
| 11 | `foldkit/dist/hydrate.js` | 8.7 | 3.1 | `sync/mount` > `foldkit/runtime` > `renderer` |
| 12 | `effect/.../hashMap.js` | 8.4 | 2.6 | `effect` barrel > `HashMap.js` |
| 13 | `foldkit/dist/domReflection.js` | 8.1 | 2.8 | `foldkit/html/index` |
| 14 | `src/style.ts` (app) | 7.6 | 2.1 | `sheet.ts` |
| 15 | `foldkit/dist/html/boundary.js` | 7.0 | 2.4 | `foldkit/html/index` |

### widgets: 559.5 kB minified, 166.3 kB Brotli (17 chunks)

| package | min | Brotli~ | share |
|---|---|---|---|
| effect | 164.2 | 48.0 | 28.9% |
| foldkit (upstream) | 151.1 | 44.2 | 26.6% |
| mixins | 85.5 | 26.2 | 15.7% |
| metakit | 37.7 | 11.9 | 7.1% |
| mixins-ui | 22.3 | 7.5 | 4.5% |
| bundle | 16.2 | 5.6 | 3.4% |
| (app) | 19.3 | 5.1 | 3.1% |
| primitives | 11.8 | 4.3 | 2.6% |
| surface, @foldkit/ui | 0.8 | 0.5 | 0.3% |
| (unmapped) | 49.6 | 13.0 | 7.8% |

The large unmapped share is the start chunk and `widgets` chunk's glue; their segments carry no source for about 50 kB. Treat the package rows above as a lower bound by about that much, spread in the same proportions.

Parts:

- **effect** (164.2 min): Schema family 55.3 (about 16.1 Brotli); Fiber runtime and core 51.3 (about 15.0); Stream, Channel, PubSub, Queue 21.1; data 18.4; other 18.2. `internal/schema/*` is 9.9 min (no `toJsonSchemaDocument`).
- **mixins** (85.5 min): the shipped report gives style runtime 39.2 min (11.3 Brotli), style data 17.1 (5.0), other 29.3 (9.7).
- **metakit** (37.7 min, 39 modules): `ops/*` 4.2, `transitionStep` 3.4, `path` 2.3, `checkOf` 2.2, `nodeText` 2.1, `transitionLift` 1.9, `pathSchema` 1.9, `valueCheck` 1.6, `schemaNumericChecks` 1.6.
- **mixins-ui** (22.3 min): `windowList` 9.0, `recipes/design` 4.3, `recipes/button` 3.5, `toolbar` 2.6. **primitives**: `state/virtual` 5.7, `placing` 2.6, `roving-tabindex` 2.4.

Top 15 modules (the glue excluded):

| # | module | min | Brotli alone | brought in by |
|---|---|---|---|---|
| 1 | `foldkit/dist/html/index.js` | 45.4 | 12.2 | `entry.ts` > `mixins/index` > `slotView` > `foldkit/html/public` |
| 2 | `effect/dist/internal/effect.js` | 30.1 | 10.6 | `mixins/index` > `devOverlay` > `effect` barrel > `Cache.js` |
| 3 | `effect/dist/SchemaAST.js` | 26.5 | 8.5 | `mixins/index` > `devOverlay` > `effect` barrel |
| 4 | `mixins/theme/knobs.js` | 13.0 | 3.9 | `src/style.ts` > `mixins/app` > `appMembers` > `theme/themes` |
| 5 | `src/style.ts` (app) | 9.1 | 2.0 | `entry.ts` |
| 6 | `mixins-ui/windowList.js` | 9.0 | 3.5 | `widgets.ts` > `window-list/app.ts` > `mixins-ui/index` |
| 7 | `foldkit/dist/hydrate.js` | 8.7 | 3.1 | `foldkit/runtime` > `renderer` |
| 8 | `effect/.../hashMap.js` | 8.4 | 2.6 | `effect` barrel > `HashMap.js` |
| 9 | `foldkit/dist/domReflection.js` | 8.1 | 2.8 | `foldkit/html/index` (and `foldkit/index` > `test/scene`) |
| 10 | `effect/dist/Schema.js` | 8.0 | 2.7 | `effect` barrel |
| 11 | `effect/dist/PubSub.js` | 7.4 | 2.3 | `effect` barrel |
| 12 | `foldkit/dist/html/boundary.js` | 7.0 | 2.4 | `foldkit/html/index` |
| 13 | `mixins/theme/oklch.js` | 6.4 | 2.1 | `style.ts` > `mixins/app` > `theme/themes` |
| 14 | `foldkit/dist/snabbdom/init.js` | 6.1 | 2.3 | `slotView` > `foldkit/html/public` > `snabbdom` |
| 15 | `mixins/style.js` | 6.1 | 2.2 | `mixins/index` |

### site shell: 721.2 kB minified, 196.7 kB Brotli (`index` + `entryShell` + `shell`)

| package | min | Brotli~ | share |
|---|---|---|---|
| effect | 176.9 | 47.9 | 24.4% |
| foldkit (upstream) | 155.3 | 42.0 | 21.3% |
| (app) | 107.8 | 25.0 | 12.7% |
| mixins | 87.0 | 24.3 | 12.4% |
| metakit | 43.9 | 12.9 | 6.6% |
| mixins-ui | 41.3 | 11.0 | 5.6% |
| ssr | 23.2 | 7.5 | 3.8% |
| @foldkit/ui | 24.5 | 5.1 | 2.6% |
| bundle | 15.1 | 4.8 | 2.4% |
| @floating-ui (dom, core, utils) | 17.2 | 6.4 | 3.3% |
| primitives, surface, media, metadata, platform-browser | 13.7 | 5.2 | 2.6% |
| (unmapped) | 15.4 | 4.4 | 2.3% |

Parts:

- **effect** (176.9 min): Schema family 58.0 (about 15.7 Brotli); Fiber runtime and core 52.6 (about 14.3); Stream, Channel, PubSub, Queue 23.1; data 19.7; other 23.6.
- **(app)** (107.8 min): `style.ts` 31.9, `gallery/theme.ts` 11.0, `view/home.ts` 9.1, `catalog.ts` 8.4, `demos.ts` 6.8, `shell.ts` 6.5, the `phosphor` and `hugeicons` icon packs 6.1 and 5.4.
- **mixins** (87.0 min): `theme/knobs` 14.3 and the rest of the style runtime and data the todo and widgets pages carry.
- **metakit** (43.9 min, 48 modules): `ops/*` 10.3, `transitionStep` 3.4, `path` 2.3, `checkOf` 2.2, `nodeText` 2.1.

Top 15 modules:

| # | module | min | Brotli alone | brought in by |
|---|---|---|---|---|
| 1 | `foldkit/dist/html/index.js` | 45.9 | 12.2 | `entryShell.ts` > `mixins/index` > `slotView` > `foldkit/html/public` |
| 2 | `src/style.ts` (app) | 31.9 | 6.6 | `entryShell.ts` |
| 3 | `effect/dist/internal/effect.js` | 31.3 | 10.8 | `entryShell.ts` > `ssr/client` > `effect` barrel > `Cache.js` |
| 4 | `effect/dist/SchemaAST.js` | 27.7 | 8.7 | `ssr/client` > `effect` barrel |
| 5 | `mixins/theme/knobs.js` | 14.3 | 4.5 | `shell.ts` > `mixins/theme` > `knobsMembers` |
| 6 | `src/gallery/theme.ts` (app) | 11.0 | 3.5 | `style.ts` |
| 7 | `effect/dist/Schema.js` | 10.6 | 3.7 | `ssr/client` > `effect` barrel |
| 8 | `@foldkit/ui/dist/dialog/index.js` | 9.5 | 2.1 | `shell.ts` > `@foldkit/ui/dialog/public` |
| 9 | `src/view/home.ts` (app) | 9.1 | 3.2 | `shell.ts` > `shellLayout.ts` |
| 10 | `foldkit/dist/hydrate.js` | 8.7 | 3.1 | `ssr/client` > `foldkit/runtime` > `renderer` |
| 11 | `src/catalog.ts` (app) | 8.4 | 2.6 | `shell.ts` |
| 12 | `effect/.../hashMap.js` | 8.4 | 2.6 | `effect` barrel > `HashMap.js` |
| 13 | `foldkit/dist/domReflection.js` | 8.1 | 2.8 | `foldkit/html/index` |
| 14 | `effect/dist/PubSub.js` | 7.4 | 2.3 | `effect` barrel |
| 15 | `@floating-ui/dom` | 7.1 | 2.9 | `mixins-ui/anchor` > `@foldkit/ui/anchor` |

## What each page needs against what it ships

The pages' own claims (the bundle tests' `absent` lists) hold: no prover, SQL, solver, judge, test or verifier module of MetaKit is in any page, and `foldkit/dist/test/*` and `mixins/devOverlay` appear in the import graph (`foldkit/index` > `test/scene`, `mixins/index` > `devOverlay`) but contribute no bytes. What a reader would not expect, by size:

- **A style compiler in the browser (todo-app, widgets, site).** `foldkit-mixins`' style runtime (OKLCH math, gamut mapping, token derivation, the knobs, hashing, injection) is 39 kB minified, 11 kB Brotli, plus style data 17 kB (5 kB) on todo-app and widgets; the site shell carries the same and `theme/knobs` alone is 14 kB. domains-plus ships 0 kB of it: its sheet is built on the server and linked. So the page does not need the compiler to show a theme it already fixed.
- **The full Effect Schema machinery (all four).** `SchemaAST` is 26.5 to 27.7 kB minified on every page (8.5 Brotli) and the Schema family is 55 to 72 kB minified (about 15 to 19 Brotli). What a page does with Schema is decode a handful of wire and storage shapes and build Message types. JSON Schema generation (`toJsonSchemaDocument`, 12.2 kB) is in todo-app only because the agent adapter turns its tools' Schemas into JSON Schema, `toRepresentation`, `toEquivalence` and `interpreter` (9 kB together) ride along.
- **An agent adapter at start (todo-app).** `agent` 22.2 kB, `agent-webmcp` 3.6 kB, the JSON Schema generator 12.2 kB and the mirror 10.9 kB (reached through `agent.ts`): about 49 kB minified, 14 to 17 kB Brotli, loaded before the page is interactive though the agent is used by an assistant, not by the first paint.
- **Hydration and devtools on pages that do not hydrate (todo-app, widgets).** `foldkit/hydrate` 8.7 kB and `runtime/hydrationHandoff` 7.0 kB (about 4.5 kB Brotli together), `devTools/store` 3.6 kB, `crashUI` 3.4 kB: part of upstream's runtime, reached by `runtime/renderer`, kept on every page, SSR or not.
- **The whole element and attribute namespace (all four).** `foldkit/html/index.js` is 45 kB minified and 12.2 kB Brotli on every page, plus `boundary` 7.0 and `domReflection` 8.1. A page uses a few dozen elements. It is reached through `mixins/slotView` > `foldkit/html/public`; a namespace object keeps every member (AGENTS trap "A page keeps modules it does not use").
- **Effect's streaming and observability modules (all four).** `PubSub` 7.4 kB (16.8 on todo-app, where `SubscriptionRef` and sync reach more of it), `Channel`, `Queue`, `Metric` 2.6, `Optic` 4.6, `KeyValueStore` 1.8, `BigDecimal` 1.9: reached through the `effect` barrel from Stream and Schema, so a page that merely runs a Stream keeps them.
- **MetaKit's evaluator and recorder (all four).** 38 to 60 kB minified (12 to 17 Brotli): `ops/*` evaluator (4 to 17 kB), `footprint` (4 kB on todo-app), the transition step/lift/lists/opaque modules and `nodeText`/`nodeKey`/`nodeTree`. The page needs to run its `update`, not to interpret a definition; `ops/kind`, `foreignCall`, `partialRows` and `folds` are evaluation of a general expression.
- **Remote's unrelated parts (domains-plus).** 109 kB minified, 29 Brotli, 25 modules. The search page reads one query over JSON; `coalesce`, `resume`, `retain`, `diagnostics`, `ledger`, `capability`, `requirement`, `relation`, `liveEntry` and `persist` are about 22 kB minified between them. I did not check which of these the page's reads call; the chains show they are reached through `remote/index`, not by what the page uses.
- **Components the page may not show on first paint (domains-plus, site).** `@foldkit/ui` `listbox/shared` 21.8 kB and `dialog` 9.3 kB (domains-plus), `mixins-ui` `windowList` 9.4 kB, `@floating-ui` 17.3 kB: used on interaction, not at start.

## Where the bytes are

Share of the Brotli, by what the bytes are (rounded; the families overlap nothing):

| | domains-plus | todo-app | widgets | site shell |
|---|---|---|---|---|
| Effect (all of it) | 49.9 (23%) | 54.8 (31%) | 48.0 (29%) | 47.9 (24%) |
| of which Schema family | about 15.5 | about 19.1 | about 16.1 | about 15.7 |
| of which fiber runtime, core | about 15.2 | about 15.2 | about 15.0 | about 14.3 |
| of which Stream, Channel, PubSub, Queue | about 5.8 | about 8.1 | about 6.2 | about 6.3 |
| foldkit upstream (view, runtime, snabbdom) | 41.5 (19%) | 40.8 (23%) | 44.2 (27%) | 42.0 (21%) |
| MetaKit | 15.1 (7%) | 17.3 (10%) | 11.9 (7%) | 12.9 (7%) |
| style runtime and data (mixins, mixins-ui) | 10.0 | 22.1 + 2.2 | 26.2 + 7.5 | 24.3 + 11.0 |
| remote | 29.4 | 0 | 0 | 0 |
| sync, agent, mirror | 3.3 | 21.1 | 0 | 0 |
| the app's own code | 14.9 | 8.5 | 5.1 | 25.0 |

Two thirds of every page is the three layers under the application: Effect (about a quarter to a third), upstream Foldkit's view and runtime (a fifth to a quarter) and MetaKit plus the style system (about 15 to 25%). The application's own code is 3 to 13%. Nothing in the page's own source is what a ceiling pays for.

## The biggest opportunities

Brotli figures are estimates from the shares above and not from a build with the change; the first one is measured by another page.

1. **Build the sheet before the page (todo-app, widgets, site shell): about 11 to 16 kB Brotli each.** domains-plus already does it (style runtime 0.0 kB, the sheet written on the server and linked), and its client carries 5.8 kB of `mixins` where todo-app carries 22.1 and widgets 26.2. Moving the compile/hash/inject runtime and the OKLCH/knob/gamut code (todo-app: 39.1 kB min, 11.0 Brotli; widgets: 39.2, 11.3) behind a build step takes that out, and with it most of `theme/knobs` (13 to 14 kB min) and `theme/oklch`. Design move: one build-time `Style.stylesheet` for every example, the runtime kept only for a page that changes a theme (the site's theme creator, behind a lazy route). Cost: the pages that switch theme at runtime need the compiler lazily.
2. **Compile definitions so the page does not carry the interpreter (item 13), and carry a fact with its value (rule 27): about 6 to 10 kB Brotli per page on MetaKit alone, up to 12 more from Schema.** MetaKit is 12 to 17 kB Brotli per page, of which the evaluator (`ops/*`, `footprint`, `transitionStep`, `-Lift`, `-Lists`, `-Opaque`, `variantWrite`, `nodeText`, `nodeKey`, `nodeTree`) is most. A transition compiled at definition time into a plain function, with the facts its checks produce held beside the values they judge, leaves the page the compiled function and the checks it runs, and drops the interpreter for a general expression. The same move on the page's Schemas (decode-only compiled decoders for the wire and storage shapes, built where the definition is made) takes at most the part of the 15 to 19 kB Schema family that the compiled decoders no longer call: `SchemaAST` (8.5 to 8.7 Brotli) can go only if nothing in the page still builds a Schema at runtime, which today `pathSchema`, `checkOf`, Remote's wire and the entities all do. Realistic: 6 to 10 kB from MetaKit and 5 to 10 from Schema, the latter only after everything the page runs is compiled.
3. **Cut namespaces and split by what a page calls (rule 29): about 5 to 9 kB Brotli (domains-plus, todo-app, widgets), more on the site.** `foldkit/html/index.js` is 12.2 kB Brotli on every page because `mixins/slotView` reaches the whole element namespace (about 5 to 7 kB of that is elements no page uses), and `hydrate` plus `hydrationHandoff` (about 4.5 kB), devtools (1.8) and `crashUI` stay on pages that do not hydrate. In Remote, `model`, `remote` and `domain` are 56 kB minified (about 20 Brotli) and the 10 or so modules of coalescing, resuming, retaining, diagnostics and the ledger another 22 kB minified: put the exports the search page does not call in modules of their own so the page's start chunk loses them (the trap in `traps-bundling-and-builds.md` says Rolldown places whole modules, so the module boundary is the only way). Estimate for Remote: 5 to 10 kB Brotli, unconfirmed until someone checks which exports the page calls.
4. **Load what the first paint does not use: about 10 to 14 kB Brotli on todo-app, 3 to 7 elsewhere.** todo-app's agent adapter, WebMCP and the JSON Schema generator are about 49 kB minified (14 to 17 Brotli) in the start chunk, plus sync's `indexedDb` and `transport` when offline is not the first screen. Behind `Resource.lazy` (the pattern the traps file describes for the auth example) they leave the start chunk and take `toJsonSchemaDocument`, `toRepresentation` and `toEquivalence` with them (12 + 4 + 3 kB min). On the other pages the same rule moves `@foldkit/ui` listbox (21.8 kB min) and dialog (9.3), `windowList` (9.4) and floating-ui (17.3) until the interaction that needs them.
5. **Remove Effect from the page (row 150): about 25 to 30 kB Brotli, the largest single item, and the one that needs the successor's runtime.** The fiber runtime and core (about 15 kB Brotli on every page: `internal/effect` 30 to 33 kB min alone is 10.6 to 11.5 kB Brotli), Stream, Channel, PubSub, Queue (6 to 8 kB), and the data structures behind them (`HashMap` 2.6, `Equal`, `Array`, `Option`) are what the runtime pays for before any application code runs. A runtime that runs `update` and Commands without a fibre scheduler for the page's own work (compiled transitions, plain Promises or a small scheduler at the edge) and keeps Effect on the server and in tools makes the page's Effect cost the data types it chooses to keep. This is stage 2 of `docs/direction.md` (the successor runtime) and cannot be taken inside the current Foldkit; items 2 and 3 above are the ones that shrink bytes before it.

What the five do not touch: upstream Foldkit's runtime and `snabbdom` (about 20 kB Brotli; the successor's view layer replaces it), the application's own code (3 to 13%), and the real work of a page (domains-plus's 10 kB `view.ts`, the site's 32 kB `style.ts` that is data and could go to the build-time sheet in the first item).

## Things this probe could not settle

- Whether a module reached through the `effect` barrel is used or only kept: the graph shows imports, not calls. The Effect modules named here (`PubSub`, `Metric`, `Optic`) are imported by `Stream`, `Effect` and `Newtype` inside Effect itself, so they stay unless Stream and Effect stop being imported; Effect's `sideEffects` list names only the JIT enabler, so the barrel itself is not what keeps them.
- The 49.6 kB of unmapped bytes in widgets: the report's own table shows 15.4 kB Brotli of it too.
- The per-package Brotli numbers are shares of a whole, not what each package would cost alone.
