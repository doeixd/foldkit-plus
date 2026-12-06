# MetaKit UI design revision log, 2026-12-06

Revision pass by Gemini 4 Neon answering [the independent design review of 2026-12-06](./design-review-metakit-ui-2026-12-06.md) (11 Highs, 6 Mediums, 3 Lows), writing maintainer-decided rows [157](../decisions/157.md)–[162](../decisions/162.md) into all eight MetaKit UI design pages, and recording eleven new design decisions ([rows 163–173](../decisions/README.md)) under the maintainer's standing instruction. No source or test file was modified.

## Per-finding resolution

### High findings

| ID | Status | Where fixed / limit | Rows |
|---|---|---|---|
| **H1** | Fixed | Replaced flat child transition merging with **hierarchical structural routing** (`{ _tag, input }` for own arms, `{ _tag: 'State/field', message }` for single children, `{ _tag: 'State/field', key, message }` for `Machine.each` children; `/` forbidden in state/field/transition names). Eliminates sibling/multi-stream/multi-Flow collisions and nested `Machine.each` key collisions. Updated `metakit-ui-DESIGN.md` (§1, Cart, It breaks), `metakit-ui-streams-DESIGN.md` (`Live.make`), `metakit-ui-effects-DESIGN.md` (`Flow.make`). | [163](../decisions/163.md) (amends 145) |
| **H2** | Fixed | Separated **collection membership** (parent owns initial rows, `insert`/`append`/`remove`/`move`) from **row fields** (row machine owns `patch`/field writes); split **enter** (`.from(...).to(...)`) from **stay** (`.in(...).stay(...)`) and added `.cases({ ... })` + `.choose(...)` so `Cart.AddLine` and `Cart.Remove` express cleanly without wiping `checkout`; tightened `oneWriter` on `Machine.lift` to forbid replacing `place.at` whole except resetting to `child.start`. Updated `metakit-ui-DESIGN.md` (§1, Cart, It breaks). | [163](../decisions/163.md) (amends 145) |
| **H3** | Fixed | Enforced three transition origins (`'client' \| 'answer' \| 'internal'`): `Machine.messages` excludes `.answers(...)` and forbids `supplied` (**built** 2026-12-06 in `machineMessages.ts`), `Machine.answers` is runner-only (**built**), view controls refuse `'answer'`/`'internal'` at compile time, and `Machine.dispatchClient` takes `supplied` separately. Split developer `Transition.explain` (devtools only, redacting `Schema.Redacted`) from wire-safe `Transition.refusal` (`PublicRefusal`, **built** 2026-12-06 in `guardExplain.ts`). Updated `DESIGN.md` (§4, §9, §10), `view-core-DESIGN.md` (Forms), `devtools-DESIGN.md` (The explanation), `effects-DESIGN.md`, `streams-DESIGN.md`. | [164](../decisions/164.md) (amends 146) |
| **H4** | Fixed | Computed server stream shareability from `union(footprint(params), footprint(rowPolicies), footprint(fieldPolicies))` restricted to `principal`/`session` roots: global sharing only when empty, equivalence-class sharing per `(descriptionHash, evaluatedParams, evaluatedPrincipalSlice)` for coarse attributes (tenant/role), never shared on opaque policy or unique user id. Opaque `shared: 'public'` handlers exclude `Principal`/`Session` from Effect `R` at compile time. Added **Law 9 (mid-stream revocation)** binding every active tap to `SessionValidity` (tested by `Revoke` in scripted schedules). Updated `streams-DESIGN.md`, `DESIGN.md` (G35). | [165](../decisions/165.md) |
| **H5** | Fixed | Recorded 2026-12-06 built fixes (`Schema.Option` lowering in `Compile` per row 157, zero-Effect `@doeixd/metakit/loadables` hash index with compiled steps, zero-Effect `@doeixd/metakit/lowered/observed`) and specified remaining Cut B `Compile` work: keyed/valued write deltas (`observe: 'delta'`), per-arm lowering for placed/`Machine.each` arms (`Compile.arm`), and inlineable expression lowering (`sum`/`min`/`max`/`reduce`, filtered folds, formatting). Updated `DESIGN.md` (§6, §7), `view-core-DESIGN.md`, `change-DESIGN.md`, `effects-DESIGN.md`, `streams-DESIGN.md`, `event-sourcing-DESIGN.md`. | [157](../decisions/157.md) (amends 150) |
| **H6** | Fixed | Unified with H1/H2 into a **dependency-ordered machine builder**: `Machine.states(...)` -> `.deriveIn(s => s.<State>, ...)` (per-state derivations, indexes torn down on exit) -> `.derive(...)` -> `.transitions(...)` -> `.runs(...)`. Guards, writes, `runs`, and views all read every stored and derived member through `state`; `Machine.each(Lines, Line)` exposes `Line`'s derived members on fold row handles (`Arr.sum(state.lines, line => line.total)`). Updated `DESIGN.md` (§2, Cart), `change-DESIGN.md`. | [163](../decisions/163.md) |
| **H7** | Fixed | Wrote row 159 (reopening and amending row 154) into `change-DESIGN.md` and `streams-DESIGN.md`: removed false O(log n)/persistence claims for `foldkit-remote/maintained/`; only algebraic classification and delta rules (over MetaKit `Expr`s) move into MetaKit; all kept indexes (sort, min/max, filter, group, join) are built new as persistent O(log n) structures on `keyedTable.ts`'s 32-way order-statistic B-tree (keyed by `(sortKey, rowKey)`). | [159](../decisions/159.md) (amends 154) |
| **H8** | Fixed | Established `metakit-ui-view-core-DESIGN.md` as the single canonical view spec and aligned `views-DESIGN.md`, `DESIGN.md`, and `streams-DESIGN.md`: `View<Roots, R>` with nominal root tokens, root-tagged `PathNode`, six canonical node kinds (restoring `Refine`), separated `.state` vs `.children` on placements, two type-distinct `Ui.each` overloads, canonical `Ui.form(intent, (f, form) => ...)` with `form.submit`/`form.pending`/`form.errors`/`form.fill`, and `Dom.mount(app, view, target)`. | [166](../decisions/166.md) (amends 149) |
| **H9** | Fixed | Wrote row 160 into `streams-DESIGN.md` and `DESIGN.md` (G34): dropped Declarative Shadow DOM completely; no-script streaming sends regions in document order in plain light DOM and buffers out-of-order regions on the server, preserving Slot CSS, `<form>` ownership, `Ui.ref()` ARIA, and identical light-DOM trees. | [160](../decisions/160.md) |
| **H10** | Fixed | Resolved all five cross-page contradictions: (1) split `Journal.replay` (applies writes, no transitions loaded) from `Journal.verify` (re-runs commands by hash, refuses mismatches) across `event-sourcing`, `effects`, `devtools`, `DESIGN`; (2) required `Schema.Option(Schema.Redacted(T))` on secret fields in journaled state so replay installs `Option.none()` and stays Schema-valid; (3) added `key` parameter to `Timer.after('300 millis', { key: query })` so debounce restarts; (4) replaced `Live.states` with `Live.make` returning a complete composable `Machine`; (5) unified `Async<T, E>` (`Waiting \| Behind \| Current \| Failed`, used by `Cart.suggestions`) and aligned `Live.make`'s waiting state to `Waiting`. | [167](../decisions/167.md), [168](../decisions/168.md) (amends 153), [169](../decisions/169.md) |
| **H11** | Fixed | Specified all four Cut A/C foundations with typed examples: (1) multi-root composition `App.make({ roots })` with cross-root `needs` and snapshot-per-microtask rendering (`DESIGN.md` §1, `view-core-DESIGN.md`); (2) optimistic demand split by `effectKind` (`'read'` reads visible model, `'write'` reads confirmed model; row 162 in `DESIGN.md` §4 and `effects-DESIGN.md`); (3) parent–child protocol W12 item 45(a)–(c) (`needs`, strictly upward atomic `onEmit`, strictly downward non-re-entrant `runChild`; `DESIGN.md` §1); (4) Schema-typed `Route.tree` + `Root.url` + `Route.view` nested layouts + `Ui.link` + GET `Ui.form` + declarative `status` and `Route.redirect` (`DESIGN.md` §1). | [162](../decisions/162.md), [170](../decisions/170.md), [171](../decisions/171.md), [172](../decisions/172.md) |

### Medium findings

| ID | Status | Where fixed / limit | Rows |
|---|---|---|---|
| **M1** | Fixed + limit recorded | Honestly documented the tight G28 Marko 6 margin (`view-core-DESIGN.md`); forbade shipping two keyed-list runtimes on one page (single adaptive `KeyedTable` or whole-page bounded array only); added lazy cold-resume index build option and explicit cold-resume latency breakdown (`JSON.parse` + index build + 20-chunk `applyObserved` + hole walk at 4× slowdown) to G7 (`effects-DESIGN.md`, `view-core-DESIGN.md`). | [173](../decisions/173.md) |
| **M2** | Fixed | Specified AEAD-encrypted context-bound signed hidden fields `(principalOrSessionId, routePath, buildHash, issuedAt, expiresAt, nonce)` excluding `Schema.Redacted` (`DESIGN.md` §9); footprint-derived SSR `Cache-Control: private, no-store` (`DESIGN.md` §9, `streams-DESIGN.md`); and explicit `targetOrigin` + `event.origin`/`event.source` verification + `Schema.Redacted` scrubbing on the devtools `postMessage` bridge (`devtools-DESIGN.md`). | [173](../decisions/173.md) |
| **M3** | Fixed | Wrote row 158 into `DESIGN.md` §7, `effects-DESIGN.md`, and `streams-DESIGN.md`: plain Effect-free runner scoped strictly to tree-shaken micro-runners for `Http.request`, `Timer`, and framework reads/intents; streams, sockets, and `Signal.of` run on Effect in a post-first-press chunk. | [158](../decisions/158.md) (amends 150) |
| **M4** | Fixed | Wrote row 161 into `views-DESIGN.md`, `view-core-DESIGN.md`, and `DESIGN.md`: capability-scoped event tokens `on(Capability.events.<name>, ...)` (short keys only as sugar on closed `Ui.*` tags with disjoint event names); renamed `Scrollable.axis` to `Scrollable.direction` with definition-time prop-collision refusal; sharpened G32 to require the real 20-capability `Ui`, `h`, nested `Machine.states`, and multi-module fixtures. | [161](../decisions/161.md) (amends 149), [166](../decisions/166.md) |
| **M5** | Fixed | Specified all six edge cases: (1) `Ui.boundary({ onRefusal })` + safe hole fallback + `BindingRefused` event (`view-core-DESIGN.md`, `devtools-DESIGN.md`); (2) explicit EOF/handoff sentinel with automatic truncated-SSR recovery (`streams-DESIGN.md`); (3) `Fresh.id()` as host-supplied input (`supplied`), seeded in scripted world and hidden input without script (`effects-DESIGN.md`, `view-core-DESIGN.md`, `streams-DESIGN.md`); (4) mutating-HTTP explicit `id` check on `runs` and `Flow.make` (`effects-DESIGN.md`, `DESIGN.md`); (5) unified `Root.storage` adapter replacing `Storage.watch` and specifying IndexedDB async load + quota error handling (`effects-DESIGN.md`, `DESIGN.md`); (6) `Ui.local(Menu, { needs }, ...)` plus no-SSR `runs` and immediate unmount on exit animation (`view-core-DESIGN.md`). | [173](../decisions/173.md) |
| **M6** | Fixed | (1) Kept collection operators propagate typed `RowDelta`s (`Added \| Removed \| Updated \| Moved`) with empty delta as an O(1) equality stop (`change-DESIGN.md`); (2) added `compactEvery: n` periodic compaction for unbounded live feeds (`streams-DESIGN.md`, `event-sourcing-DESIGN.md`); (3) `Live.make`'s `Retry` branches via `.choose` to `Waiting` at start and `Streaming` mid-stream (`streams-DESIGN.md`). | [159](../decisions/159.md), [169](../decisions/169.md) |

### Low findings

| ID | Status | Where fixed |
|---|---|---|
| **L1** | Fixed | Updated `Machine.diagram`/`reachability`/`phaseTable` status to **built** through placements (`DESIGN.md` §10, `devtools-DESIGN.md`); noted `Interpreter.prepare` hybrid fallback on `Rows` folds and Effect SHA-256 (`DESIGN.md` §6); aligned all `Machine.states` examples (`DESIGN.md`, `change-DESIGN.md`). |
| **L2** | Fixed | Aligned all examples across `DESIGN.md`, `view-core-DESIGN.md`, `views-DESIGN.md`, `streams-DESIGN.md`, and `effects-DESIGN.md` (`Ui.each`, `Ui.form` with `form.pending`/`form.fill`, `Num.format(v, fmt)`, `on(Capability.events.x, ...)`). |
| **L3** | Fixed | Removed duplicated drifted effect table from `DESIGN.md` §7 and linked to the single canonical table on `metakit-ui-effects-DESIGN.md`. |

---

## Built-code impact of H1 / H2 / H6 (row 163)

Fixing H1, H2, and H6 cleanly with one architecture (hierarchical transition routing, dependency-ordered builder with `.deriveIn`, `enter`/`stay`/`.in`/`.cases`/`.choose`, membership vs row-field ownership, strict `oneWriter`) reshapes existing `packages/metakit/src` code roughly as follows (~1,800–2,100 lines total including updated tests):

- `packages/metakit/src/machineMakeStates.ts` & `machineMakeStateTypes.ts` (~700–900 lines): replace flat child transition merging with hierarchical `children` + `State/field` routing; add `.deriveIn`/`.derive`/`.transitions`/`.runs` pipeline; split `enter`/`stay`/`.in`/`.cases`/`.choose`; allow parent membership writes on `EachPlace`.
- `packages/metakit/src/machineMake.ts` (~120 lines): tighten `oneWriter` so `Machine.lift` rejects overwriting `place.at` whole unless resetting to `child.start`; store `children` beside `transitions`.
- `packages/metakit/src/machineEach.ts`, `machineEachInput.ts`, `machineEachSubstitute.ts` (~300–400 lines): structural `{ key, message }` routing (also closing `Machine.each` review H5/H6 key collisions and L3 structured-key error), expose row derived members on fold handles, admit multi-state row machines sharing the key field.
- `packages/metakit/src/machineMessages.ts`, `machineRun.ts`, `machinePhaseGraph.ts` (~200 lines): recursive nested tagged-union wire Schemas and dispatch along placement paths; update phase diagrams for hierarchical child paths.
- `packages/metakit/src/footprint.ts` (~150 lines): add `Membership` place segment (for G1's row-count clause) and hierarchical / derived-member footprints.
- Existing `Machine.states` / `Machine.each` / `Machine.messages` tests (~300 lines): update for hierarchical routing and `in`/`cases`/`choose`.

---

## Decision rows recorded in this revision

Maintainer-decided rows written into the design pages: **[157](../decisions/157.md)**, **[158](../decisions/158.md)**, **[159](../decisions/159.md)**, **[160](../decisions/160.md)**, **[161](../decisions/161.md)**, **[162](../decisions/162.md)**.

New designer-decided rows (recorded 2026-12-06):
- **[163](../decisions/163.md)** (amends 145): Hierarchical child transition routing, dependency-ordered builder (`.deriveIn`/`.derive`/`.transitions`/`.runs`), explicit `enter`/`stay`/`.in`/`.cases`/`.choose`, parent membership vs child row-field ownership, strict `oneWriter` on `Machine.lift`.
- **[164](../decisions/164.md)** (amends 146): Three transition origins (`client`/`answer`/`internal`), `Machine.messages` vs `Machine.answers`, `supplied` forbidden on wire, wire-safe `Transition.refusal` separate from developer `Transition.explain`.
- **[165](../decisions/165.md)**: Authorization equivalence-class server stream sharing (parameter + row-policy + field-policy footprints), compile-time `Principal` exclusion for public opaque handlers, mandatory mid-stream revocation (Law 9).
- **[166](../decisions/166.md)** (amends 149): Canonical `View<Roots, R>`, root-tagged `PathNode`, six node kinds (restoring `Refine`), separated `.state` vs `.children`, unified `Ui.each`/`Ui.form`/`mount`, disjoint capability prop names.
- **[167](../decisions/167.md)**: Split `Journal.replay` (applies writes, no transitions needed) from `Journal.verify` (re-runs commands by hash, refuses mismatches).
- **[168](../decisions/168.md)** (amends 153): Schema-valid redaction (`Schema.Option(Schema.Redacted(T))` required on journaled state secrets; secret inputs stay `Schema.Redacted(T)`).
- **[169](../decisions/169.md)**: Unified `Async<T, E>` (`Waiting \| Behind \| Current \| Failed`) for derived/server reads (`Cart.suggestions`); `Live.make` returning a composable `Machine` (`Idle \| Waiting \| Streaming \| Ready \| Failed`) with cursor-aware `Retry`.
- **[170](../decisions/170.md)**: Multi-root composition `App.make`, cross-root reads via `needs`, snapshot-per-microtask rendering.
- **[171](../decisions/171.md)**: Parent–child protocol W12 item 45(a)–(c) (`needs`, strictly upward atomic `onEmit`, strictly downward non-re-entrant `runChild`).
- **[172](../decisions/172.md)**: Schema-typed `Route.tree`, `Root.url`, nested layouts (`Route.view`), `Ui.link`, GET `Ui.form`, derived demand, declarative `status` and `Route.redirect`.
- **[173](../decisions/173.md)**: Adaptive/lazy cold-resume `KeyedTable` (M1), AEAD context-bound hidden fields + footprint-derived SSR `Cache-Control` + origin-checked redacted devtools bridge (M2), and six runtime edge cases (`Ui.boundary`, EOF stream sentinel, `Fresh.id()`, mutating-HTTP `id` check, `Root.storage`, `Ui.local` `needs`/SSR/exit lifecycle) (M5).

Amended older rows (dated amendment line added under `## Decision`): **145**, **146**, **149**, **150**, **153** (154 was already amended by 159).

---

## Code work created (W12 items to schedule or sharpen)

For the coordinator to fold into W12 item files before W7 step 2 starts:

1. **Sharpen W12 item 44 + 43 + 45 (`Hierarchical Machine.states, builder pipeline, enter/stay/cases/choose, membership ownership, strict oneWriter` — row 163)**
   - *What:* Rewrite `Machine.states` to keep hierarchical `children` and structural `State/field` + `{ key, message }` routing; implement `.needs`, `.deriveIn`, `.derive`, `.transitions`, `.runs` pipeline; add `.in`, `.cases`, `.choose`, `enter`/`stay`; allow parent membership writes on `EachPlace` while forbidding row-field writes; tighten `oneWriter` on `Machine.lift` to reject non-start whole-child replacement; expose row derived members on `Machine.each` folds.
   - *Files:* `packages/metakit/src/machineMakeStates.ts`, `machineMakeStateTypes.ts`, `machineMake.ts`, `machineEach.ts`, `machineEachInput.ts`, `machineEachSubstitute.ts`, `machineMessages.ts`, `machineRun.ts`, `machinePhaseGraph.ts`.
   - *Done when:* Two sibling `Live.make` or `Checkout` children place with zero collisions; `Cart` (`AddLine` enter/stay + `Remove` choose + `Open.total` over `line.total`) compiles and runs with zero casts; `Machine.lift` whole-child bypass throws at `Machine.make`; nested `Machine.each` (`id -> code -> id`) and child `input.id` pass with zero key collisions.

2. **Sharpen W12 item 45(a)–(c) (`Parent–child protocol: needs, atomic onEmit, non-re-entrant runChild` — row 171)**
   - *What:* Implement `.needs(...)` with expression substitution on placement, `onEmit` strictly upward atomic reactions, and `Transition.runChild(...)` strictly downward non-re-entrant atomic invocation, plus `.internal()` transition origin (row 164).
   - *Files:* `packages/metakit/src/machineMakeStates.ts`, `machineMake.ts`, `machineRun.ts`, `machineMessages.ts`, `transitionMake.ts`.
   - *Done when:* Missing/mistyped `needs` fails to compile; `onEmit` refusal rolls back the child step atomically; `runChild` conjoins child guard and writes atomically without re-triggering `onEmit`; `'internal'` transitions are excluded from both `Machine.messages` and `Machine.answers`.

3. **Sharpen W12 item 52 (`Client-only dispatchClient, App.make multi-root composition, Root.storage, root-tagged PathNode` — rows 164, 166, 170, 173)**
   - *What:* Add `Machine.dispatchClient(machine, state, msg, supplied)` requiring `ClientMessageOf` and separate `supplied`; add optional `RootRef` tag on `PathNode` so multi-root expressions carry distinct roots through footprints and `Compile`; design/build `App.make` multi-root composition and `Root.storage` contract.
   - *Files:* `packages/metakit/src/node.ts`, `path.ts`, `footprint.ts`, `machineRun.ts`, `machineMessages.ts`, and `packages/metakit-ui` root runtime.
   - *Done when:* Passing an `'answer'` or `'internal'` message or omitting `supplied` fails to compile in `dispatchClient`; multi-root expressions reading two roots produce disjoint `(root, place)` footprints and lower without parameter collisions.

4. **Sharpen W12 item 13 (`Compile`: keyed/valued write deltas, per-arm lowering, inlineable binding lowering — H5)**
   - *What:* Add `observe: 'delta'` mode to `Compile.transition`/`Compile.machine` emitting keyed/valued writes (`keyed-field`, `keyed-insert`, `keyed-remove`, `path` with before/after values); add `Compile.arm(machine, placementPath)` for per-Message chunks of placed/`Machine.each` arms; add inlineable expression lowering covering `sum`, `min`, `max`, `reduce`, folds over filtered lists, and formatting ops; evaluate single adaptive `KeyedTable` vs whole-page bounded array (M1).
   - *Files:* `packages/metakit/src/compile.ts`, `compileLower.ts`, `compileNode.ts`, `compileStep.ts`, `lowered.ts`, `keyedTable.ts`.
   - *Done when:* Lowered `Cart.Open/lines/Add` lowers as a single standalone chunk emitting keyed/valued deltas matching `Machine.stepObserved`, and `Cart` total/line-total bindings lower inline with zero Effect imports.

5. **Sharpen W12 item 3 (`Membership` place segment in `footprint.ts` — H2/G1)**
   - *What:* Add a `Membership` place segment to `footprint.ts` so `Arr.count(lines)` reads `['lines', Membership]` and is disjoint from `['lines', Key, 'qty']`.
   - *Files:* `packages/metakit/src/footprint.ts`, `place.ts`, `graph.ts`.
   - *Done when:* `Graph.disjoint` answers `true` for `Add` (`qty` write) against `Arr.count(lines)`, meeting G1's membership clause.

6. **Sharpen W12 item 24 (`Persistent O(log n) kept collection indexes and RowDelta propagation` — row 159, M6)**
   - *What:* Move only algebraic classification and delta rules (over MetaKit `Expr`s) from `packages/remote/src/maintained/`; build persistent O(log n) order-statistic B-tree indexes for `sort`, `min`, `max` on `keyedTable.ts` (ordered by `(sortKey, rowKey)`), persistent `KeyedTable` for `filter`, and persistent HAMT-of-`KeyedTable` for `group`/`join`; propagate typed `RowDelta` arrays with empty delta as an O(1) equality stop.
   - *Files:* `packages/metakit/src/keyedTable.ts` (shared B-tree core), new `packages/metakit/src/maintained/` modules.
   - *Done when:* 100,000-row sort/min/max updates (including removing the current min) run in O(log n) with zero `Array.splice`, old snapshots remain intact for O(1) rollback, and `Arr.sum(Arr.filter(...))` chains via `RowDelta` matching the kernel's reference fold.

7. **Sharpen W12 item 46 (`Journal.replay` vs `Journal.verify`, Schema-valid redaction, `compactEvery` — rows 167, 168, M6)**
   - *What:* Implement `Journal.replay` (write-fold, no transitions needed) separate from `Journal.verify` (command hash re-run); refuse required `Schema.Redacted(T)` fields in journaled state Schemas at attach time and replay `Schema.Option(Schema.Redacted(T))` redacted places as `Option.none()`; add `compactEvery` periodic compaction to retention policy.
   - *Files:* new `packages/metakit/src/journal*.ts` (item 46).
   - *Done when:* Gate G14 passes with `Schema.is` verified on every replayed state holding redacted places, and an unbounded feed stays within retention bounds.

8. **Sharpen W12 item 47 + 51 (`effectKind` purity split, `Timer.after` `key`, mutating-HTTP `id` check, `Fresh.id()`, scoped tree-shaken plain micro-runners — rows 158, 162, 173)**
   - *What:* Carry `effectKind: 'read' | 'write'` on every effect descriptor so `Machine.demand` reads visible vs confirmed models; add `key` option to `Timer.after`/`Timer.every`; enforce explicit `id` state-field binding on mutating `Http` descriptions at `Machine.make`; define `Fresh.id()` as host-supplied input; build tree-shaken plain micro-runners for `Http.request`, `Timer`, and framework reads/intents only (streams/sockets/signals on Effect runner).
   - *Files:* new `packages/metakit/src/effects*.ts` (items 47, 51) and `packages/metakit-ui` runners.
   - *Done when:* Debounce restarts on `key` change; mutating `Http.post` without `id` throws at definition time; G25 and G30 pass on generated schedules with zero `effect` modules on the first-press path.

9. **Sharpen W12 item 60 (`Live.make`, equivalence-class stream sharing, Law 9 mid-stream revocation, document-order no-script streaming, EOF sentinel — rows 160, 165, 169, 173)**
   - *What:* Build `Live.make` returning a complete `Machine` (`Idle | Waiting | Streaming | Ready | Failed`, cursor-aware `Retry`, `'answer'` origins); compute server stream shareability over parameter + row-policy + field-policy footprints and exclude `Principal`/`Session` from `R` on public opaque handlers; implement Law 9 (`SessionValidity` tap revocation + `Revoke` schedule event); implement document-order light-DOM no-script streaming (buffering out-of-order regions, no DSD) and EOF sentinel truncation recovery.
   - *Files:* new `packages/metakit/src/live*.ts` (item 60) and `packages/metakit-ui` SSR streamer/swapper.
   - *Done when:* Gates G34 and G35 pass including `Revoke`, cross-tenant isolation, truncated SSR recovery, and identical light-DOM trees with and without script.

10. **New W12 / W7 Cut A–C item (`Route.tree`, `Root.url`, `Route.view`, SSR request security — rows 172, 173)**
    - *What:* Build Schema-typed `Route.tree` (bidirectional URL codec with round-trip laws, typed route constructors, `status`, `Route.redirect`), `Root.url`, `Route.view` nested layouts, `Ui.link`, GET `Ui.form`; build AEAD context-bound `'signed-hidden'` persistence and footprint-derived SSR `Cache-Control` in the Cut C server adapter.
    - *Files:* `packages/metakit-ui/src/route*.ts`, `packages/metakit-ui/src/server*.ts`.
    - *Done when:* Nested route navigation keeps ancestor layouts mounted; parse/print round-trips hold on generated routes; GET forms and POST-Redirect-GET work without script; replayed/wrong-principal/wrong-route hidden tokens are refused; principal-reading pages emit `Cache-Control: private, no-store`.

---

## Still open

1. **Second independent design review** on the revised pages is owed before W7 step 2 writes any MetaKit UI view code (per W7 step 1).
2. **Owed reading and pinned baselines** in W7 step 1 (`#612` whole, Effect UI at `9a74c82`, Marko 6 resumability commit, `packages/ssr`/`surface`/`sync`, `#643` pins).
3. **Unresolved non-Cut-A items** noted on the pages: internationalisation beyond formatting operations; a dedicated testing API (`Scene`/`Story`) over the headless host; empirical measurements for G7 (1,000-row cold-resume TBT at 4× slowdown), G28 (full first-press closure vs Marko 6), and G32 (20-capability real `Ui` + nested `Machine.states` across 400 modules).
