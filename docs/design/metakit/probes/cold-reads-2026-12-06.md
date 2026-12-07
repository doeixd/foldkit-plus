# Cold reads of the MetaKit UI design pages (2026-12-06)

Cold-reader pass over the seven MetaKit UI design documents, read one at a time as a newcomer who knows TypeScript and has heard of Effect but knows nothing of this project, followed by small clarity edits that preserve all decisions, numbers, API names, and built/proposed boundaries.

## `docs/design/metakit-ui-DESIGN.md`

### What the cold read found

1. **Status block (line 3) front-loaded unexplained project abbreviations and names:** Foldkit, Effect UI, "decision register rows", `W7`, `W12`, and "gates" appeared without saying what they are; "the sketch" was used later without tying it back to `successor-SKETCH.md`.
2. **Detail pages intro (line 5) was out of sync with the body:** it listed "Four pages" while sections 3 and 4 link two more detail pages (streams and event sourcing), and later sections referred to "the second pass" without introducing the phrase.
3. **"The idea" (lines 22–36) used domain terms before defining them:** "records it sends out", "prover", and capitalized "Message" (point 4) appeared without explanation; the ten-statement roadmap omitted the interlude between sections 4 and 5 and sections 11–12.
4. **Section 1 (lines 43–78) introduced several undefined terms and internal pointers:** `Schema` (Effect's Schema), "typestate", "keyed list", "Foldkit Plus", "25 answering readers (plan, W1)", "W12 item 39(f)", "`#612`", and bare "(row 148)". Also, "in three typed ways" listed two mechanisms clearly while leaving the third (parent invoking child transitions) folded into a later sentence.
5. **Section 2 (lines 84–110) left key technical terms unglossed on first use:** "handle", "content hash", "footprints" with "must or may", and "the post of 2026-12-01" (no context).
6. **Section 3 (lines 119–142) named internal packages (`packages/successor`, `foldkit-durable`) and an unexplained external/project name ("Alchemy")** without framing.
7. **Section 4 and the async interlude (lines 154–293) had inconsistent code-block labels and internal jargon:** two proposed blocks used `**Proposed**` instead of the legend's `*proposed*`; "resume analysis", "the coordinator's phrase", bare `(row 143)`, and `#612`'s timestamped comment appeared without context.
8. **Sections 5–6 (lines 317–400) used undefined shorthand and created an apparent contradiction:** "the supported fragment", "`domains-plus` example", "plan rule 4", "plan rule 10", bare `item N` / `row N` in the transforms table, and "a counter measured at 33 kB" at line 400 right before section 7 reports a lowered counter step at 1,016 bytes.
9. **Section 7 (lines 409–485) left benchmark/runtime terms unglossed and had a table mismatch:** "the `load` use", the 20 kB / 200 ms bars, "binder", "cold path", "disposition", "`AGENTS.md`", and "the coordinator's concern"; line 477 said the effects page "fixes the table above in three places" including navigation, even though navigation is not a row in that table.
10. **Sections 8 and 10 (lines 508–558) assumed repository-specific vocabulary:** capitalized `Behavior`, `Keyed` with `reachEnd`, "conjunct" / "subterm", capitalized `Remote`, `(W9)`, `(W4 C5)`, and `Machine.affordances` verdicts (`pending` vs `disabled`).
11. **Section 12's heading (`## 12. Blocks`) did not say what question the section answers**, and "Block" was used before saying what it meant in issue `#612` and `packages/composition`.
12. **The proposed cart snippet (line 740) used identifiers (`LineState`, `Category`, `NewLine`, `LineId`, `Products`, `currency`) without noting they are assumed fixtures.**
13. **"The gates" and closing sections (lines 870–930) used "slice", "three cuts", `Kind: Block`, "step 6", and "envelope" without defining them**, and the intro to the gates table still said "three added" when seven (`G29`–`G35`) were listed.

### What changed

- Glosses added at first appearance for Foldkit, Effect UI, Foldkit Plus, decision register rows, workstreams `W7`/`W12`/`W1`/`W4`/`W9`, verification gates, `the sketch`, `the second pass`, emitted records, prover, `Message`, Effect `Schema`, typestate, keyed list, handle, content hash, footprints (`must`/`may`), resume analysis, the supported fragment, `load` benchmark, binder, cold path, disposition, `Behavior`, `Keyed`/`reachEnd`, conjunct/sub-expression, `pending` vs `disabled`, vertical slice/cuts, `Block` vs `Recorded` gate kinds, and `envelope`.
- Updated the Detail pages paragraph to include the streams and event sourcing pages; aligned the two `**Proposed**` code-block headers with the legend's `*proposed*`; explicitly numbered the three parent-child communication channels in section 1.
- Fixed the apparent contradiction at line 400 (clarifying 33 kB is the unlowered interpreted counter), the inaccurate "fixes the table above" phrasing for navigation at line 477, and the stale "three added" gate count at line 870.
- Renamed `## 12. Blocks` to `## 12. Why there is no Block abstraction`, framed the assumed identifiers in the proposed cart snippet, and replaced unexplained internal references ("the coordinator", bare `row N` / `item N` / `#433` / `#612` / "the post of 2026-12-01") with self-contained descriptions.

## `docs/design/metakit-ui-change-DESIGN.md`

### What the cold read found

1. **Status block (line 3) used bare internal codes:** `W12 items 3, 21, 24 and 43` and `W7's gates G1, G2, G12, G15 and G24` without explaining what W12, W7, gates, or decision rows are.
2. **First code example (lines 15–22) used `LineState` without saying what fields it holds** (`price`, `qty`, `fee`).
3. **Lines 26–36 used MetaKit-specific terms and bare codes before explaining them:** `Expr<unknown>`, `placement`, `lowered step`, `term`, `content hash`, bare `item 43(a)`, `row 140`, `row 55`, and `plan rule 22`.
4. **Lines 42–50 introduced "materialisations", "binding", "demand", "gate G3", and "first slice"** without glossing them for a reader opening this page directly.
5. **Change plan table (lines 54–63) used "footprints" before line 67 defined `Transition.footprint`**, and cited bare `row 109's store`.
6. **Lines 67–74 left `must or may` unglossed and jumped into the cart's six transitions and three derived values** before naming them.
7. **Lines 80–90 introduced "hole" (a dynamic slot in a static template) without defining it.**
8. **Lines 94–115 used bare `Remote`, `Item 21`, `Item 24`, and decision rows `91`, `46`, `92`, `154`** without saying what package or register they refer to.
9. **Lines 126–144 used `Machine.each` and "host state" without a brief gloss.**
10. **Closing tables and lists (lines 148–168) used bare `Item` numbers, `row 75`, `headless host`, `W7 step 3`, and `domains-plus`** without context.

### What changed

- Explained workstreams `W12`/`W7`, verification gates, and decision-register rows in the status block, and qualified every bare `row N` / `item N` / `plan rule 22` reference throughout the page.
- Framed `LineState` before the first example and named the cart's six transitions and three derived values before analysing their 18 pairs.
- Added concise first-use glosses for `Expr<unknown>`, placement, lowered step, content hash, materialisations, binding, demand, gate G3, vertical slice, footprint (`must`/`may`), hole, `foldkit-remote`, `Machine.each`, host state, headless host, and `domains-plus`.

## `docs/design/metakit-ui-effects-DESIGN.md`

### What the cold read found

1. **Status block (line 3) used bare internal codes:** `W12 items 46, 47 and 51`, `W7 steps 2c and 6`, and `gates G6, G7, G8, G14, G25 and G30` without explaining what W12, W7, gates, or decision rows are.
2. **Terms intro (line 11) missed several key design terms used immediately below:** `root`, `authority`, `Message`, `intent`, `admission`, `commit`, and `installation` appeared in lines 24–60 without explanation.
3. **Lines 31–70 used bare references and unglossed terms:** `(row 25)`, `the plan's report`, `content hash`, `item 51(c)`, and `item 51(d)`.
4. **The plain runner code block (lines 80–86) used `Member`, `Message`, and `Clock`** without a framing sentence noting what `Start` takes and returns.
5. **The `Flow.make` snippet (lines 97–108) used bare `item 47`, assumed identifiers (`OrderId`, `Reservation`, `Receipt`, `reserveUrl`, `chargeUrl`) without framing, and used "defunctionalizing"** without glossing it.
6. **Resume section (lines 118–154) used unglossed terms and bare codes:** `slice`, `kept values`, `view-local root`, `event plan`, `lowered step`, `holes`, `Foldkit`, `row 152`, and `W7 step 3`.
7. **History section (lines 158–186) referenced "Alchemy" without framing it as covered on the event sourcing page**, and used bare `row 153` and `item 46(d)`.
8. **"What MetaKit must provide" table (lines 201–210) used bare `Item` numbers** instead of naming `W12 item`.

### What changed

- Explained workstreams `W12`/`W7`, verification gates, and decision-register rows in the status block, and qualified every bare `row N` and `item N` reference throughout the page.
- Expanded the opening terms paragraph to gloss `root`, `authority`, `Message`, `intent`, `admission`, `commit`, and `installation` before their first use.
- Framed the `Start`/`Stop` interface and `Flow.make` snippet (noting assumed Schemas/URLs and glossing `defunctionalizing`), and added first-use glosses for `content hash`, `slice`, `kept values`, `view-local root`, `event plan`, `lowered step`, `holes`, and `Foldkit`.
- Clarified the pointer to Alchemy as detailed on the event sourcing page.

## `docs/design/metakit-ui-view-core-DESIGN.md`

### What the cold read found

1. **Status block (line 3) used bare internal codes and slightly contradicted the body:** `W7 step 2b`, `W12 item 49`, and `gates G11, G21, G28, G31, G32, G33` appeared without explaining W7, W12, gates, or decision rows; line 3 said "Nothing on this page is built" even though lines 90, 147, 205, and 209 cite four already-built MetaKit pieces.
2. **"The problem" (line 7) used "a transition" to mean a visual/CSS animation**, colliding with MetaKit's core term for a state-machine transition.
3. **Terms intro and node table (lines 9–25) used key terms before explaining them:** `Message`, `capability` (used at line 17 before defined at line 25), `keyed collection`, `window`, `view-local root`, and `content hash`.
4. **First view snippet (lines 29–44) used `Line`, `Ui`, and `Dom` without a brief framing sentence** saying what fields/transitions `Line` has and what `Ui`/`Dom` are.
5. **Gate G32 (line 71) said "It blocks cut B"** without explaining what "cut B" is.
6. **Lowering section (lines 80–108) used unglossed terms:** `footprints`, `semantic tree`, `lowered step`, `commit program`, and `the agreement test` (gate G3).
7. **View-local roots and windows (lines 112–155) used bare codes and unglossed terms:** `Row 148`, `Row 149`, `item 24`, `Gate G15`, `Expr`/`Menu` in the `MoreMenu` snippet, `envelope`, `overscan`, `demand`, `keyedTable.ts`, and `first slice`.
8. **Forms section (lines 195–206) used bare references (`W12 item 28's table`, `row 128`, `W7 step 4 for item 50`) and left `the pending list` unglossed.**
9. **"What MetaKit must provide" table (lines 215–225) used bare `Item` numbers** without saying `W12 item`.

### What changed

- Explained workstreams `W7`/`W12`, verification gates, and decision-register rows in the status block, reconciled line 3's status note with the four explicitly marked **built** MetaKit pieces, and qualified all bare `row N` / `item N` / `W7` references.
- Replaced the ambiguous "a transition" in "The problem" with "an animation".
- Expanded the terms paragraph and node table to gloss `Message`, `capability`, `keyed collection`, `window`, `view-local root`, and `content hash` at first appearance.
- Framed the `LineView` and `MoreMenu` snippets and added first-use glosses for `cut B`, `footprints`, `semantic tree`, `lowered step`, `commit program`, `agreement test (gate G3)`, `envelope`, `overscan`, `demand`, `first slice`, `gate G15`, and `pending list`.

## `docs/design/metakit-ui-devtools-DESIGN.md`

### What the cold read found

1. **Status block (line 3) used bare internal codes:** `W7 step 5`, `W12 item 50`, and `gate G29` without explaining W7, W12, or verification gates.
2. **No opening terms paragraph:** lines 9–41 used `footprint`, `plan`, `content hash`, `placement`, `Message`, `derived member`, `change plan`, `binding plan`, `event plan`, `hole`, `descriptions`, `opaque term`, `runner`, `journal`, `demand`, and `view-local root` without glossing them for a reader landing on this page directly.
3. **"The explanation" and "How the data reaches a tool" (lines 50–58) left jargon unglossed:** `subterm`, the three execution modes (`prepared`, `interpreted`, `emitted`), and `the budget fixtures`.
4. **"The first three tools" (lines 66–80) used `the slice's cart`, `pending` vs `disabled` in `Machine.affordances`, and `installation`** without glossing them.
5. **"What comes after" and closing sections (lines 96–127) used unglossed terms and bare codes:** `semantic tree`, `headless host`, `cut B`, bare `item 46`, bare `W9`, bare `Item` column numbers in "What MetaKit must provide", and `kept values`.

### What changed

- Explained workstreams `W7`/`W12` and verification gate `G29` in the status block, and qualified all bare `item N` and `W9` references.
- Added a concise "Terms used here" paragraph after "The problem" covering `Message`, `placement`, `derived member`, `change plan`, `hole`, `binding plan`, `event plan`, `demand`, `descriptions`, `runner`, `journal`, `view-local root`, and `opaque term`, and glossed `footprint` and `content hash` at first use.
- Glossed `sub-expression (subterm)`, `prepared`/`interpreted`/`emitted` runners, `installation`, `pending` vs `disabled`, `semantic tree`, `headless host`, `cut B`, `cart vertical slice`, and `kept values`.

## `docs/design/metakit-ui-streams-DESIGN.md`

### What the cold read found

1. **Status block (line 3) used bare internal codes and an unglossed term:** `W12 item 60`, `W7 gates G34 and G35`, and `resume envelope` appeared without explaining what W12, W7, verification gates, decision rows, or the envelope are.
2. **Terms intro (line 15) omitted several terms used soon after:** `root`, `authority`, `Message`, `content hash`, `footprint`, `closed set` (line 34), and `principal` (line 77).
3. **Dangling forward pointer (line 66):** "The frame is an event of the scripted world (below)" pointed forward to a definition of "scripted world" that does not exist on this page (it lives on the effects page).
4. **Code snippets (lines 36–48, 104–112, 265–285) used assumed identifiers without framing** (`Month`, `Row`, `RequestId`, `reportUrl`, `report`, `RowView`, `Ui`, `Token`, `answerUrl`, `answer`).
5. **Streamed server render section (lines 149–154) used unglossed terms:** `hole`, `binding plan`, `gate G6`, and `commit program`.
6. **Bare item, row, and package references throughout:** `item 51(e)`, `item 47(c)`, `item 42`, `item 47(e)`, `item 46(g)`, `item 60(e)`, `item 51`, `row 25`, `row 154`, `row 37`, `row 153`, `row 152`, bare `Remote`, `the slice's cart`, and bare `Item` column numbers in "What MetaKit must provide".
7. **Line 188 left `window` unglossed** on first mention.

### What changed

- Explained `envelope`, workstreams `W12`/`W7`, verification gates, and decision-register rows in the status block, and qualified every bare `item N`, `row N`, `W7`, and `Remote` (`foldkit-remote`) reference throughout the page.
- Expanded the opening terms paragraph to gloss `root`, `authority`, `Message`, `content hash`, and `footprint`, and glossed `closed set` and `principal` at first use.
- Replaced the dangling "scripted world (below)" pointer with an inline gloss explaining the effects page's deterministic test harness.
- Framed all three code snippets with their assumed Schemas, URLs, and placements, and glossed `hole`, `binding plan`, `gate G6`, `commit program`, `window`, and `cart vertical slice`.

## `docs/design/metakit-ui-event-sourcing-DESIGN.md`

### What the cold read found

1. **Status block (line 3) used bare `[W12] item 46`** without explaining what workstream W12 or decision rows are.
2. **Mapping table and surrounding text (lines 26–37) used bare package names, bare item numbers, and an unexplained internal role:** `Remote`, `Sync`, `items 45, 47`, `item 46`, `content hash`, and "The coordinator's summary" (repeated at line 86).
3. **Lines 45–86 left several MetaKit terms unglossed on first use:** `branch`, `intent`, `demand`, `opaque`, and bare decision rows `row 25`, `row 153`, `Row 39`.
4. **Heading at line 110 (`## What is new, against what items 46, 47 and 52 already held`) and its body** used bare `items`/`item` numbers, bare `Sync`, and bare `transitionObserve.ts`.
5. **"Who provides what" (line 125) had a cryptic parenthetical** (`the plan's §1 has it run no effect; row 137 is where #739 was read`).
6. **Heading at line 129 (`## Alchemy`) was a bare proper noun** rather than saying what question the section answers.
7. **Closing sections (lines 135–145) used bare `gate G14` and `domains-plus`** without context.

### What changed

- Explained workstream `W12` and decision-register rows in the status block, and qualified every bare `item N`, `row N`, `Remote` (`foldkit-remote`), `Sync` (`foldkit-sync`), and `gate G14` reference.
- Replaced "The coordinator's summary" with "An earlier summary" / "that earlier summary" while keeping both corrections verbatim.
- Added first-use glosses for `content hash`, `branch`, `intent`, `demand`, `opaque`, and `domains-plus`, and expanded the line 125 parenthetical (`MetaKit plan's §1`, `decision row 137`, `issue #739`).
- Updated headings at line 110 (`## What is new, against W12 items 46, 47 and 52`) and line 129 (`## How this fits with Alchemy`).

## `docs/guides/optimization.md`

### What the cold read found

1. **Project context and example apps were never introduced (lines 5, 115, 118, 248, 269, 304):** `Foldkit Plus`, `domains-plus`, `todo-app`, `widgets`, `foldkit-mixins`, `foldkit-remote`, and `foldkit-ssr` appeared without explaining how Foldkit Plus relates to MetaKit and MetaKit UI.
2. **Opening concepts left sub-terms unglossed (lines 13, 16):** "any records it emits" (emitted records), "analyzers", and "machine invariants" were used without definitions.
3. **Meta-commentary and inconsistent terminology before Kind 1 (lines 22–28):** line 22 opened with internal history about two earlier outlines ("these passes"); line 26 used "slots" where the rest of the guide uses "holes" (lines 168, 175, 251, 262); "row deltas" and "minimal server slice" appeared before being defined.
4. **Kind 1 used compiler and Effect jargon before defining it (lines 32, 57, 59, 79):** "operator descriptors", "Schema AST machinery", "cold interactive paths", "lowering", "portable Schema checks", "event plans", "arms", "runtime `Layer` swapping", and "`Effect.gen`" appeared unglossed.
5. **Kind 1 table lacked framing prose and packed opaque shorthand into cells (lines 61–77):** no lead-in explained how to read built, measured, and designed rows; "`10,291 B loaded`" did not explain what "loaded" meant between "with Schema" and "lowered"; "loadables", "placement", `Schema.Option`, `Schema.isMaxLength`, `Binder.start`, `KeyedTable` (used before Kind 3), `Marko 6`, and why `Expr.lit` shrank from `395.6 kB` to `15.8 kB` were unexplained; "`~25–30 kB est.`" on micro-runners did not clarify whether it was runner size or bytes saved.
6. **Kind 2 `pruneStatic` example omitted how `Path.from` and `Option` work (lines 85–109):** "fold", "page bindings", `Path.from(Page)` (symbolic path references, not runtime values), and why `pruned.resumePaths` is wrapped in `Option.some(...)` were unexplained.
7. **Kind 2 bullets assumed repository-specific vocabulary and raw internal names (lines 111–123):** "aggregate folds", `principal`, `queryReadiness`, "single-flight mutations", "posting"/"archiving", British "materialisations" plus capitalized `Elsewhere`, raw tuple `(descriptionHash, evaluatedParams, evaluatedPrincipalSlice)`, "the current 8-list cap", and capitalized "Worker limits" lacked plain-English glosses.
8. **Kind 3 profiling claim and `Rows.replaceTotal` example had friction points (lines 127, 146, 163):** "87 to 101%" looked like a typo without noting measurement variance; `row` inside `Arr.sum` was not noted as a symbolic path proxy; the positional arguments to `Rows.replaceTotal(CartTotal, 2500, ...)` (especially `2500`) were unframed.
9. **Kind 3 bullets mixed web-ambiguous terms and dense data-structure jargon (lines 168–178):** "persistent" in `KeyedTable` reads like disk storage to web developers unless glossed as immutable/structurally shared; "keyed row pins (`lines[Key(id, v)].qty`)", `Arr.keyed`, "350 to 480 ms linearly" (missing row count), "placed transition", "kept derived members", "O(1) empty-delta stop", undefined abbreviation "HAMTs", "`Membership` footprint place", "pending list", "deferred derivation", and "browser host state" were unexplained.
10. **Kind 4 `Expr.specialize` example left its `{}` argument and `Option.some([])` unframed (lines 184–203):** the empty `{}` runtime-values argument was unexplained, and why `Expr.reads(expr)` returned `Option.some([])` was left implicit.
11. **Kind 4 specialization table and prover bullets lacked framing and solver glosses (lines 208–219):** the table had no framing prose defining `Build facts + specialize`, `Expr.eval`, `prepare`, or `Break-even`; `Expr.residualize`, `Expr.judge`, "one-point constants", "Interval/Zone checks", "Z3", "closed subterms", "residual", and "`Unknown` verdict" were unglossed.
12. **Kind 5 design sketch and bullets left runtime/SSR terms unexplained (lines 223–253):** `.runs(...)` and assumed identifiers (`OrderId`, `Receipt`, `chargeUrl`) in the `Checkout` sketch were unframed; "continuation closure", `foldkit-ssr/binder` APIs, missing workload context on the 54.6 kB / 1.4–1.5 s measurements (1,000 rows at 4x CPU), "observed writes", "conservative fixed point", "journal entry", and "plain light DOM" were unexplained.
13. **End-to-end cart walkthrough blurred Built vs Designed status and had an unframed summary table (lines 255–274):** the five-step walkthrough described the future Stage 2 architecture without stating up front that it combines built Stage 1 pieces with designed Stage 2 ones; the summary table lacked framing prose, referenced "the five bundle savings below" without naming Stage 3, and cited "(budget suite)" without context.
14. **"How to write code" introduced unexplained project terms (lines 281–296):** `/graph/match`, `*.loadable.ts`, "view-local machines", "reader" vs "value module", and "agent adapters" appeared without plain-English explanations.
15. **Roadmap heading was vague and body was packed with undefined internal IDs (lines 298–307):** `## Where this is going` did not say what it answered; prose cited `W12 item 2/3/13/14/20/21/24/41/42/43/60`, `row 150/157/158`, `plan §4.4 rules 26–29`, `G1–G35` (`G1, G2, G6, G7, G12, G15, G19, G28, G30, G32`), and commit `9a74c82` without defining any of them; `## Sources` also lacked a framing sentence explaining those internal record labels.
16. **Long sentences exceeded the 40-word limit (`docs/agents/writing-docs.md` rule 8):** dense bullet items across Kinds 3, 4, 5, and the roadmap ran 41–68 words per sentence.
17. **Source verification against `packages/metakit/src` caught three precision mismatches in Built claims:**
    - `entryAt` and `rankOf` (line 173) are internal helpers in `packages/metakit/src/keyedTable.ts` and are not exported from `@doeixd/metakit/keyed` or `@doeixd/metakit/lowered`.
    - `receipt.leftAlone` (line 202) holds `LeftAlone` objects (`{ term, reason, detail, obligation }`) whose `.reason` values are `'missing-env'` and `'fact-unknown'` (`packages/metakit/src/ops/factSource.ts`), not a bare string array.
    - `Compile.source(step)` (line 57) returns a plain ES module source string (`packages/metakit/src/compileStep.ts`) rather than printing to stdout.
    (Checked Built APIs verified present: `Compile.transition`/`machine`/`expr`/`source`/`Unlowerable`, `@doeixd/metakit/lowered` helpers, `loadables()`/`@doeixd/metakit/loadables`, `pruneStatic`, `queryReadiness`, `Interpreter.prepare`, `Transition.footprint`, `Graph.footprints`/`readsOf`/`disjoint`/`analyze`, `Machine.stepObserved`, `Rows.sum`/`replaceTotal`, `applyObserved`, `Expr.specialize`/`residualize`/`judge`/`reads`/`eval`, `Abstract.facts`, and `Prove.transition`/`machine`.)

### What changed

- Introduced Foldkit Plus and its example apps (`domains-plus`, `todo-app`, `widgets`) cleanly in the opening; unified "slots"/"holes" to "holes"; moved the internal note on earlier outlines out of the way while keeping the `[Sources](#sources)` link.
- Added first-use plain-English glosses for every project, compiler, Effect, and data-structure term across Kinds 1–5 and "How to write code" (emitted records, machine invariants, operator descriptors, lowering, Schema AST, cold paths, portable Schema checks, event plans, placements, arms, loadables, `Schema.Option`, `Marko 6`, `Layer`, `Effect.gen`, `Path.from`, `Option.some`/`none`, aggregate folds, `principal`, single-flight mutations, materializations, 8-list cap, keyed row pins, `Arr.keyed`, persistent = immutable/structurally shared, commit programs, kept derived members, HAMTs, `Membership` footprint place, browser host state, one-point constants, Interval/Zone checks, Z3, closed subterms, residual, `Unknown` verdict, observed writes, journal entries, light DOM, view-local machines, value module vs reader).
- Framed every code example (`Compile.source`, `pruneStatic`, `Graph.disjoint`, `Rows.replaceTotal`, `Expr.specialize`, and the `Checkout` design sketch) and added lead-in prose for all three tables (Kind 1, Kind 4 specialization benchmark, and the cart summary table), clarifying "~25–30 kB est. saved", "10,291 B loadable (no Schema)", the 101% measurement variance, the 100,000-row baseline for 350–480 ms, and the 1,000-row 4x CPU workload for the 54.6 kB / 1.4–1.5 s binder prototype.
- Marked the five-step cart walkthrough explicitly as combining built Stage 1 pieces with designed Stage 2 view lowering; kept every **Built** / **Measured** / **Designed** / **Idea** status label, every numeric measurement/target, and every link intact.
- Renamed `## Where this is going` to `## What is built today, and what comes next`, replaced undefined internal codes (`W12 item N`, `row N`, `G1–G35`, `plan §4.4 rules 26–29`, `9a74c82`) in the body prose with plain-English descriptions, and added a framing sentence under `## Sources` explaining those internal record labels.
- Fixed the three source-verification catches (`Compile.source` returns a string; removed non-exported `entryAt`/`rankOf` from the public API bullet; described `receipt.leftAlone` accurately as entries with `'missing-env'` and `'fact-unknown'` reasons) and split all sentences over 40 words while keeping every table cell under 100 characters.


## `docs/guides/write-a-language.md`

### What the cold read found

1. **Opening 150 words front-loaded unexplained terms (lines 3–7):** "typed references", "value-carried readers", "staged builders", "pipeable combinators", "shared utility types", "algebraic laws", "lowers", and "predicates" appeared before being explained in plain words.
2. **First example exceeded 25 lines and omitted lead-in glosses (lines 11–52):** `Operation.define` fields (`id`, `args`, `returns`, `claims`), `Operation.implementations`, `Operation.implement`, and `monotone` directions were used before being explained, and the first block ran 36 lines after imports.
3. **Three sentences required re-reading (lines 54, 83, 166):**
   - Line 54 used "bound `evidence`" and `total: true` without explaining what the evidence token is bound to or why SQL lowering requires it.
   - Line 83 packed seven concepts (`Ord.gt`, `Expr.when`, `Function.dual`, `Kit.TermInput`, `Kit.StrictExpr`, environment intersection, strict null propagation) into one 39-word lead-in sentence.
   - Line 166 claimed consumers avoid importing the builder's reader module, then immediately showed `plan(...)` attaching an evaluator inline without clarifying that `evaluateField` is decoupled from `plan(...)` and that server-only readers attach on a separate slot.
4. **Inconsistent framing of `Tier.gte` and unglossed terms later in the guide (lines 77, 118, 123, 225, 269, 273):** `Tier.gte` looked like a runtime boolean at line 77 before taking a path at line 201; `Path.from`, `{ foreign }`, `NoInfer<Owner>`, `rowPrefix: Path.root()`, `piece`, `bound parameters`, `portable artifact`, `content fingerprint`, and `differential evaluation` lacked first-use plain-English glosses.
5. **Closing section headings and type dump (lines 308–321):** `## Curated utility types in @doeixd/metakit/kit` and `## Next` were noun labels rather than tasks/questions, and lines 312–316 listed 50+ type names without glossing what the main ones do.

### What changed

- Rewrote the opening 150 words in plain English ("mathematical properties", "translates boolean rules into parameterized SQL") and removed the unglossed feature list so each concept is introduced in its own section.
- Cut the first code example to `stackDiscounts` alone (under 25 lines after imports) and glossed `Schema.Int.check`, `Operation.define` fields, `Operation.implementations`, `Operation.implement`, `monotone`, `total: true`, and bound conformance `evidence` where first introduced.
- Split the dense pipeable-combinators section into two focused sections (`Group operations into a language and make them pipeable` and `Write a pipeable helper over built-in operators`), glossed `Path.from`, `{ foreign }`, `Tier.gte` (symbolic expression), `evaluateField` vs `plan(...)` decoupling, `NoInfer<Owner>`, `rowPrefix: Path.root()`, `piece`, parameterized placeholders, artifacts, fingerprints, and differential evaluation.
- Renamed the closing headings to `## Pick utility types for your own combinators` and `## Where to go next`, replacing the unglossed type dump with concise grouped glosses.
