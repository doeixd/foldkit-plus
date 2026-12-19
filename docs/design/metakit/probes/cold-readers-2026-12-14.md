# Cold-reader reviews — 2026-12-14

Cold-reader pass over the four owed documents (`docs/design/metakit/reviews.md` "Owed", W6 step 3, W8 step 8), following `docs/agents/writing-docs.md` ("Briefing the cold reader"). Each document was read cold from top to bottom without opening source files; a separate path-existence check confirmed all 22 relative file links and 3 heading anchors resolve on disk.

## Summary

| # | Document | Verdict | Key takeaway |
|---|---|---|---|
| 1 | `packages/metakit/docs/targets.md` | **Needs revision** | Strong opening and runnable first example, but mixes a user guide with an internal design-review memo (`I recommend…`, `Read at <sha>` citations, 17-item private-dependency audit) and uses several undefined terms (`front`, `door`, `queryReadiness`, `machine`) before explaining them. |
| 2 | `packages/metakit/docs/entries.md` | **Needs minor edits** | Clean, scannable entry map. Needs a one-line gloss for a few MetaKit terms (`reader`, `checker`, `lowering`, `pinning`, `Zone`), one misleading sentence on SQL `null` semantics fixed, `Phases` nested under `/machine`, and cross-references to `/sql` (`toValue`) and `/artifact` (`EvidenceStore`, `encodeLoadable`) aligned. |
| 3 | `docs/design/metakit-nix-DESIGN.md` | **Needs minor edits** | Clear, honest design note with sharp technical findings. Has stale error names (`Compile.Unlowerable`, `SqlUnsupportedError`, `Nix.Unlowerable` vs `LowerUnsupportedError`), a real range mismatch (`Port` 1–65535 vs `types.port` 0–65535), unlinked internal rule/item numbers, and missing imports in the two TypeScript sketches. |
| 4 | `docs/design/metakit-alchemy-DESIGN.md` | **Needs minor edits** | Well-structured, thorough design note. Has minor code-snippet gaps (`Restock` omitted, `Num.gte`/`Num.lte` vs `Ord.lte`, missing imports in `aggregate.ts`), unlinked internal refs (`root`, `row 137`, `W12 item …`, "the effects page"), a small contradiction on Shape B (L128 vs L346), and a few 60–110 word sentences. |

---

## 1. `packages/metakit/docs/targets.md` — **Needs revision**

### First 150 words check
- **What was clear:** A developer can immediately tell what problem this solves (keeping browser, SQL, and proof versions of one rule in sync without silently dropping unsupported parts) and what **target** and **lowering** mean.
- **What tripped me up:**
  - **L5** uses `Machine.update`, `Drizzle`, and "the JavaScript lowering" before explaining them (`lowering` is defined at **L7**; `machine` is not explained until **L73**; Drizzle is never introduced as a SQL query builder).
  - **L9** immediately injects repository internals (`> Read at 10dc81c87. Paths without a prefix start in packages/metakit/src...`), breaking `writing-docs.md` rule 13.

### Split audience / voice problem (main structural issue)
- The file is simultaneously a user-facing guide ("If you're adding a target…") and an internal RFC/audit memo:
  - Five bold "**… is a design choice for review.** I recommend…" blocks (**L59, L89, L99, L113, L136**). A reader cannot tell who "I" is or whether these are settled contracts or open proposals.
  - Nine `> Read at 10dc81c87. …` source-line footers (**L9, L61, L79, L91, L103, L115, L130, L142, L176**).
  - Section "## Which private dependencies need review?" (**L144–176**) is a 17-item internal source-line audit for maintainers, explicitly not for target authors.

### Undefined jargon, missing API shapes, and reader stumbles
- **L13 & L45** — `halve` takes `Schema.Int`, while `Row` has `n: Schema.Number`. **L13** says *"TypeScript accepts the number field `n` here, but the JavaScript target cannot translate this custom operation even for integers"*, which is confusing until **L45** explains that `Row` uses `Schema.Number` so SQL refuses it in the shared test.
- **L15** — *"over a row"*: "row" is not introduced (plain object / record).
- **L47–51** — Explains the fields of `LowerUnsupportedError` (`target`, `pass`, `parts`, `at`, `node`, `detail`, `fix`), but never shows how to construct it (`new LowerUnsupportedError({ ... })` vs factory).
- **L55** — Introduces `queryReadiness`, `lowerNode`, and *"with no front"* without imports or definitions (`front` is not defined until **L75**).
- **L57 & L75** — Uses *"The `Prove.*` doors"* without defining "door", and cites internal names `z3Backend.solve` and `z3Solve`.
- **L65 & L77** — Describes `Target.make`, `Pass.sync`, and `Pipeline.andThen` in prose without a code snippet showing their signatures or `run`'s arguments/return type (`Pass` import path is also unstated; reader must guess `@doeixd/metakit/pass`).
- **L70–71** — Two table cells exceed the 100-character rule (`writing-docs.md` rule 8): L70 cell 2 (105 chars) and L71 cell 2 (107 chars).
- **L73** — Mentions `Compile.machineClient` without explaining how it differs from `Compile.machine`.
- **L85–86** — Mentions `Compile.source` and *"the literal printer"* without explaining their inputs/outputs.
- **L97** — *"list writes"* is undefined.
- **L111** — 48-word sentence (over 40-word limit) containing undefined terms (*"definition's fingerprint"*, *"custom operations' lowering identities"*, *"Schema's fingerprint"*).
- **L119–128** — Mentions `evalNode`, `evaluateStep` (`onWrite`), `../src/conformanceShapes.ts` (an internal `src/` file, not a published export), `Law.runs`, and `Law.prints` (*"Bind the test to the pass by reference"*) with no example of how to call or bind them.
- **L140** — *"JavaScript already distinguishes expression failures (`refusal`) from step failures (`why`)"* — undefined field names.
- **L146** — *"MetaKit's rule 23"* — undefined and unlinked.

### First example follow-through (L19–43)
- **Good:** 5 imports, 23 lines, self-contained, prints exact expected output in comments.
- **Gap:** A reader trying to write their own target after reading the page still lacks a minimal compiling snippet for `Target.make` + `Pass.sync` + `new LowerUnsupportedError(...)`.

### Sentences I had to read twice
1. **L13:** *"TypeScript accepts the number field `n` here, but the JavaScript target cannot translate this custom operation even for integers."*
2. **L55:** *"Once all inputs outside the row are known, `queryReadiness` calls `lowerNode` directly (with no front) and reports SQL preparation failures under `unsupported`."*
3. **L111:** *"Stored SQL (`@doeixd/metakit/sql/stored`, which wraps `Sql.sqlTarget`'s statements) keys a statement by the definition's fingerprint, the dialect and serialized options, two version inputs — the compiler version and `Pipeline.identity` (each pass's name and version in order) — plus the custom operations' lowering identities and the Schema's fingerprint where present."*

### Links check
- All 6 relative links and both anchors (`inventory.md#answering-readers`, `write-a-language.md#rewrite-your-terms-once-for-every-target`) resolve.

### Concrete minimal fixes
1. **Separate the two documents:** Move the 5 "design choice for review" callouts, the `Read at <sha>` source citations, and "## Which private dependencies need review?" (**L144–176**) into a design/review note under `docs/design/metakit/`, leaving `packages/metakit/docs/targets.md` as a pure target-author guide.
2. **Fix first-screen ordering (L5–7):** Define **lowering** before mentioning "the JavaScript lowering", drop `Machine.update` from L5 (or gloss "a state machine"), and briefly gloss Drizzle ("the Drizzle ORM").
3. **Define or cut undefined terms:** Gloss **front** before L55 (or drop *"with no front"* from L55 and cover it in L75); replace *"doors"* with *"entry points"* (**L57, L75**); drop internal names `z3Backend.solve`, `z3Solve`, `lowerNode` from L55–57; link or gloss "rule 23" if kept.
4. **Simplify L13 / L45:** Either use `Schema.Int` in `Row` for the JS snippet (removing the confusing `Schema.Number` distraction) or state in L13 *"Row uses `Schema.Number` so the same snippet also shows why SQL refuses it."*
5. **Add one 10-line snippet at L77** showing `Pass.sync`, `Pipeline.andThen`, `Target.make`, and `LowerUnsupportedError` construction.
6. **Shorten L70–71 table cells** to ≤100 chars and split **L111** into two sentences.

---

## 2. `packages/metakit/docs/entries.md` — **Needs minor edits**

### First 150 words check
- **What was clear:** Immediately tells a developer what the page is (which `@doeixd/metakit/*` subpath holds which capability and where it runs: browser, server, build, dev/CI) and links the full generated export list.
- **What tripped me up:** **L3** says *"so a page loads only the **readers** it imports"* without defining **reader**. To a stranger, "reader" sounds like a stream/file reader rather than an interpreter, compiler, or prover over MetaKit definitions.

### Undefined jargon, inconsistencies, and reader stumbles
- **L3** — **"readers"** undefined.
- **L7** — `Verdict` is listed without a gloss; *"what each operator, fold and way of writing keeps (`opProperties`, `foldProperties`, `writeProperties`)"* is cryptic ("keeps" what? algebraic properties like commutativity or monotonicity?).
- **L10** — **"the checkers"** used twice before any checker (`Abstract`, `Prove`) is introduced (**L22, L36**).
- **L15–16** — `**Phases.**` (**L16**) is a top-level bullet in an entry list with no package entry name. A reader has to infer it belongs to `@doeixd/metakit/machine` (**L15**).
- **L17** — References `Artifact.encodeLoadable` 37 lines before `@doeixd/metakit/artifact` (**L54**), and **L54** never mentions `encodeLoadable`.
- **L19 vs L24** — Heading is *"## Read rules in the browser"*, yet **L24** (`@doeixd/metakit/graph`) is tagged `(build, server rendering and query planning)`.
- **L22** — *"the interval and zone checker (`Abstract`, with its `Interval` and `Zone` domains)"* — "Zone" (difference-bound constraints like `x - y <= c`) is opaque jargon to a typical TypeScript developer.
- **L24** — `queryReadiness`, `affectedBy`, `deadBindings`, `affectedTags` are listed without saying what they compute.
- **L28** — *"A predicate selects the rows `Expr.eval` holds true, null included."* This reads as if SQL selects rows where the predicate evaluates to `null`, rather than "including when fields are null (matching `Expr.eval`'s three-valued logic)".
- **L28 vs L29** — **L29** (`/sql/stored`) lists *"`toCheck`, `toWhere`, `toValue` and `toUpdate` of `/sql`"*, but **L28** (`/sql`) omits `Sql.toValue`. Also **L29 & L36** reference `Artifact.EvidenceStore`, which **L54** (`@doeixd/metakit/artifact`) never mentions.
- **L30** — **"lowering"** used for the first time without definition (reused at **L40, L44, L45**).
- **L31** — Mentions *"whether `evaluate` refuses"*, but **L11** (`/aggregates`) never mentions `evaluate`.
- **L32** — Mentions `LowerUnsupportedError` without naming its entry (`@doeixd/metakit/pass`), and `@doeixd/metakit/pass` itself is not listed anywhere on the page.
- **L36** — **"pinning"** (`Prove.machine (pinning, allowUnknown, replayed counterexamples)`) is undefined jargon.
- **L40** — `Expr.judge` and `checkResidualizeSoundness` ("residualize" / partial evaluation) are undefined; the second sentence is 45 words (over the 40-word limit).
- **L46** — *"builders whose value carries its reader, staged builders"* is dense internal phrasing.

### Sentences I had to read twice
1. **L28:** *"A predicate selects the rows `Expr.eval` holds true, null included."*
2. **L7:** *"It also holds the folds over a list (`Arr.any`, `Arr.sum`, …) and what each operator, fold and way of writing keeps (`opProperties`, `foldProperties`, `writeProperties`)."*
3. **L40:** *"`checkOpSoundness` checks each of the 51 operators across evaluation, partial evaluation, `Expr.judge` and the interval and zone checker, over null, absent keys, NaN, the ends of the safe integer range and text holding a NUL."*

### Links check
- All 9 relative links and 1 anchor (`semantics.md#5-content-hashes`) resolve.

### Concrete minimal fixes
1. **L3:** Gloss **reader** in one clause: *"the readers (evaluators, compilers, and provers) it imports"*.
2. **L10:** Replace *"the checkers"* with *"the static checker and solver"*.
3. **L16:** Indent `**Phases.**` as a sub-bullet under `@doeixd/metakit/machine` (or start it with *"Also in `@doeixd/metakit/machine`:"*).
4. **L19:** Rename heading to *"## Inspect, check and analyze rules"* (or move `@doeixd/metakit/graph` to a build/server section) so a build/SSR entry isn't under "in the browser".
5. **L28:** Rewrite to *"A predicate selects the exact rows `Expr.eval` evaluates to `true`, matching its `null` handling."* Also add `Sql.toValue` to **L28** so it matches **L29**.
6. **L32:** Add `(from @doeixd/metakit/pass)` after `LowerUnsupportedError`, or add a one-line bullet for `@doeixd/metakit/pass` under "Write your own language".
7. **L54:** Mention `EvidenceStore` and `encodeLoadable` under `@doeixd/metakit/artifact` so the references at **L17, L29, L36** land somewhere.
8. **L22, L36, L40:** Add 3–5 word glosses for `Zone` (relational bounds like `a - b <= c`), `pinning`, and `Expr.judge`; split the 45-word sentence at **L40**.

---

## 3. `docs/design/metakit-nix-DESIGN.md` — **Needs minor edits**

### What was immediately clear
- The status banner (**L3**), the built/probed/proposed legend, the clean split between Direction 1 (Nix as a target) and Direction 2 (content-addressed caching in MetaKit), the "Three corrections" (**L23–29**), the refusal-as-value design (**L60–68**), and the honest "What was read, run and not" footer (**L312–316**).

### Stale claims, contradictions, and technical mismatches
- **Stale error types (L77, L132, L133, L138):** Cites `Compile.Unlowerable` (**L77, L133**), `SqlUnsupportedError` (**L132**), and proposes `Nix.Unlowerable` (**L138**). Current `packages/metakit/docs/targets.md` uses the unified `LowerUnsupportedError` from `@doeixd/metakit/pass`. Even for a shelved design note, a brief note or update prevents someone un-shelving it from inventing a duplicate error type.
- **Port range mismatch (L153 vs L172 & L192):** **L153** defines `Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }))`. **L172** lowers it to `lib.types.port`. **L192** then states `(and types.port for 0–65535)`. Port `0` is accepted by nixpkgs `lib.types.port` (`ints.u16`) but rejected by `minimum: 1` — the lowered NixOS module is strictly looser than the MetaKit Schema.
- **Unverifiable scratch evidence (L3, L33, L44, L56, L145, L190, L315):** All probed files live in the untracked folder `packages/metakit/.rnix/`. The note is upfront about this, which is good, though a future reader cannot inspect or re-run `.rnix/metakit.nix` or `.rnix/print.ts`.

### Missing imports / undefined identifiers in snippets
- **L35–42:** Uses `Schema`, `Expr`, `Bool` with no imports; **L44** references `env`, `Artifact.encodeExprBundle`, and `Language.safeIntK3` without showing `env`'s definition or imports.
- **L147–159:** Uses `Expression`, `Bool`, `Schema`, `Text`, `Expr`, `Arr` with no imports.

### Undefined jargon and unlinked internal references
- **L77, L138, L141, L214, L267, L272:** Cites plan rules (`rule 4`, `rule 6`, `rule 22`, `rule 23`, `rule 24`, `rule 26`, `rule 27`) without linking `docs/design/metakit-PLAN.md` (or the rules section).
- **L100:** *"A slot value"* is used 142 lines before "slot" is explained at **L242** (*"a slot filled by the host"*).
- **L140, L251, L268, L294, L295, L308:** **"Reffect"** is mentioned six times and never defined (a reader has to guess it is a Rust host/consumer).
- **L141:** *"draws row 78's shapes"* — completely opaque without a link or gloss.
- **L190:** *"in Tier 3"* (inside the quoted prover message) is unexplained.
- **L202, L219, L220, L240, L247, L271, L276, L277:** Unlinked internal references (`W12 item 38`, `Item 48's plan as data` / `Plan.of`, `Item 38(e)`, `plan §1`, `a good ninth build`, `W12 item 30`, `the ledger's style`, `§0 of the plan`, `a row of §9.3`).
- **L208:** `loadables()` appears without context until `vite.ts` is mentioned in passing at **L212**.
- **L236:** *"(this machine has none)"* refers to the author's local machine on 2026-12-05.

### Sentences I had to read twice
1. **L141:** *"It replays the profile's corpus (`safe-int-k3.corpus.json`, 7,296 calls) through `nix-instantiate --eval --strict`, all calls in one evaluation, and draws row 78's shapes for what lies outside the corpus."*
2. **L190:** *"It left **both** `Expose` and `ExposeSecurely` undecided ("the value of rows.patch is not bounded in Tier 3"), and a step of `Expose` leaves a state its own Schema refuses (probed, `.rnix/expose.ts`)."*
3. **L254:** 117-word paragraph-sentence estimating cost (*"**What it would cost**, roughly: ... About a month in all..."* — technically two sentences, the first is 99 words).

### Links check
- Both relative links (`./metakit/workstreams/W6.md`, `./metakit/workstreams/W11.md`) resolve.

### Concrete minimal fixes
1. **L153 / L172 / L192:** Fix the `Port` mismatch — either change **L153** to `minimum: 0` or change **L172** to `lib.types.ints.between 1 65535` (and note why `types.port` was not used).
2. **L77, L132–133, L138:** Update `Compile.Unlowerable` / `SqlUnsupportedError` / `Nix.Unlowerable` to `LowerUnsupportedError` (or add a one-line note that those names were unified after 2026-12-05).
3. **Add one-clause glosses on first use:** `Reffect` (**L140**), `slot` (**L100**), `loadables()` (**L208**, "the Vite plugin's `loadables()`"), and `row 78` (**L141**, "the conformance input shapes").
4. **Add links** to `metakit-PLAN.md` on the first rule/section citation, and replace *"(this machine has none)"* (**L236**) with *"Windows developers lack natively"*.
5. **Add minimal import lines** (or a note *"imports omitted"*) to the two TS blocks (**L35, L147**).

---

## 4. `docs/design/metakit-alchemy-DESIGN.md` — **Needs minor edits**

### What was immediately clear
- Status, scope, relation to `#739`, and why Domain already owns most of the infrastructure layer (**L11–19**).
- The `Stock` / `StockAggregate` probe (**L41–115**), especially the concrete type-checker discovery that `Machine.dispatch` unions emitted records while `Transition.step` narrows them per command.
- The "Two provers" comparison (**L167–175**), the `foldkit-remote-domain` absorption plan (**L177–189**), the waiting-state-vs-saga analysis (**L207–230**), `ResourcePlan` (**L255–293**), and the 14 core stress points (**L312–331**).

### Code-snippet gaps and potential inaccuracies
- **L49 vs L55 (`stock.ts`):** **L49** writes `Num.gte($.reserved, 0), Num.lte($.reserved, $.stock)`, while **L55** writes `Ord.lte(...)`. A reader notices `Num.gte`/`Num.lte` vs `Ord.lte` immediately (in `entries.md`, `Ord` holds ordering operators and `Num` holds arithmetic). Verify whether `Num.gte`/`Num.lte` actually exist or if L49 is a transcription slip from `.ralchemy/stock.ts`.
- **L68 (`stock.ts`):** `transitions: { Restock, Reserve, Release }` — the caption at **L39** explains `Release` is abridged, but `Restock` is never mentioned or defined.
- **L76–108 (`aggregate.ts`):** Includes explicit imports for `Domain`, `Result`/`Schema`, `Transition`, yet uses `Stock`, `StockMachine`, `RestockCmd`, and `ReleaseCmd` without importing or declaring them.
- **L260–272 (`plan.ts`):** Missing `Schema` import; bare identifiers `id`, `keyedBy`, `store`, `retention`, `every` are referenced (caption mentions some, not all, live in untracked `.ralchemy/plan.ts`).

### Undefined jargon, unlinked references, and minor contradictions
- **L17:** **"footprint"** is used as a MetaKit noun without defining it (glossed implicitly at **L149** and **L197**).
- **L16, L31, L136, L236, L297:** **"root"** (server root, browser root, rows root) is central to the entire design but is never defined in one sentence.
- **L23, L141, L325:** *"Row 137"*, *"row 25"* — unlinked decision-register rows.
- **L128 vs L346 (minor contradiction on Shape B):** **L128** says *"A transition that writes and emits nothing gets a record named by the author or is refused: the lowering does not invent business names."* **L346** says *"B is kept for a root whose author names no facts, refused by default."* Clarify whether Shape B is an opt-in fallback or rejected outright.
- **L146:** `ensures` is undefined.
- **L157 vs L308 (confidence mismatch):** **L157** says Domain's `Vault` *"may answer the event-sourcing page's open question of erasure; not read"* alongside `Rewrite` with `delete: true`; **L308** states flatly that `Rewrite` with `delete: true` solves it.
- **L209, L230, L297:** Refers to *"the MetaKit UI design"* and *"the effects page"* without links (`metakit-ui-DESIGN.md` is only named as plain text at **L369**; the effects page is never given a path).
- **L243:** Table cell *"Declared kept as: Elsewhere"* is vague (unlike `Events (Domain)` or `Rows`); say `Derived (D1 projection)`.
- **L303:** `foldkit-remote-domain`'s `pageReader` is undefined.
- **L319:** `guardExplain` is undefined.
- **L150, L156, L173–175, L189, L276, L279, L281, L297, L316–326, L360:** Plan rules (`rule 2`, `4`, `22`, `23`, `24`, `26`) and W12 items (`3`, `11`, `21`, `38`, `46(g)`, `52(c)`, `53(a)-(c)`) cited without links.

### Sentences I had to read twice
1. **L169** (112 words): *"Domain's verifier ... reads the TypeScript of `decide`, `evolve` and `keyOf` and reports each rule at one of six strengths: ..."*
2. **L182** (75 words): *"**`Lower.write`** (`lower/write.ts`) compiles a declared `foldkit-entity` `Write` ... **the event, the record and `apply` are supplied by the author**."*
3. **L277** (64 words): *"It is for review and for the safety checks only MetaKit can do: ..."*

### Links check
- All 6 relative links (`./metakit/workstreams/W6.md`, `./metakit-nix-DESIGN.md`, `./metakit-ui-event-sourcing-DESIGN.md`, plus the plain-text paths `docs/agents/traps-cloudflare-and-servers.md`, `packages/remote-domain/README.md`, `examples/writes-domain/README.md`) exist on disk.

### Concrete minimal fixes
1. **L49 & L39:** Verify `Num.gte`/`Num.lte` vs `Ord.gte`/`Ord.lte` at **L49**, and mention `Restock` alongside `Release` in the abridgement caption at **L39**.
2. **L76–79:** Add `import { Stock, StockMachine } from './stock'` (and a comment noting `RestockCmd`/`ReleaseCmd` are abridged).
3. **L16–17:** Add one-clause glosses for **root** (a top-level state owner with a key and authority) and **footprint** (the fields a transition reads and writes).
4. **L128 & L346:** Reconcile Shape B (either *"refused unless the caller opts into Shape B"* at L128, or *"Shape B is not emitted"* at L346).
5. **L243:** Replace *"Elsewhere"* with *"Derived (D1 projection)"*.
6. **L169, L182, L277:** Break the three 60–112 word sentences into shorter sentences or a bullet list; add markdown links for `metakit-ui-DESIGN.md` and the effects page where first cited.
