# MetaKit Dogfood Plan (W11)

Part of [the MetaKit plan](./metakit-PLAN.md) ([W11](./metakit/workstreams/W11.md)). Records the 13 cold builds of W11 step 1 (the 11 core builds plus Build 12, the soundness crucible, and Build 13, the complex types, transformations & multi-feature stress lab), the published `@doeixd/metakit/*` entry points each must exercise (100% of all 68 published entries plus the `metakit` CLI), the contract-first workflow and reader-probing protocol, the current status of starter examples under `examples/metakit/src/`, and the cold-build friction log template and triage table.

---

## Protocol for Every Cold Build

1. **Cold-build constraint (W11 step 2).** A fresh agent that has not read `packages/metakit/src/` builds the example under `examples/metakit/` with tests, using only the published package README, guides (`docs/guides/`), and skill reference (`skills/foldkit-plus/references/metakit.md`). Every guess, source read, cast, repeated ceremony, unclear error (rule 6), or missing feature is logged immediately in the Friction Log below.
2. **Contract-first workflow (W12 item 64, W9 step 2).**
   - Stateful builds author transition contracts (`Transition.contract(...).requires(...).ensures(...).withHistory(...)`) and expected histories (`History.author`) **before** writing transition bodies (`.implement(...)`).
   - Function-contract builds author `Fn.params(...).where(...).returns(...).ensures(...)` (and authored accept/refuse examples per [row 264](./metakit/decisions/264.md) A / W12 item 64 (b)) before `.body(...)`.
   - Every build indexes its definitions with `@doeixd/metakit/tooling` and runs the `metakit` CLI (`metakit context`, `metakit obligations`, `metakit verify`, and `metakit diff` after a deliberate contract change) both before and after implementation. Unimplemented contracts must appear as open obligations (`MK005`) and be a type error to pass to `Transition.step`.
3. **Cross-reader correctness probing (W11 step 3).** For every build, run its rules and transitions through every reader it can reach and compare against the reference (`Expr.evalResult`, `Transition.step`):
   - **Reference:** `Expr.evalResult`, `Transition.step` / `Machine.step`
   - **SQL (both dialects):** `@doeixd/metakit/sql` executed on **PGlite** (PostgreSQL) and **`node:sqlite`** (SQLite) over generated inputs; any unsupported rule must refuse by name rather than silently miscompiling
   - **Abstract checker:** `@doeixd/metakit/abstract`
   - **Prover:** `@doeixd/metakit/prove` (Z3 via `@doeixd/metakit/tooling/verify` and `Prove.*`)
   - **Compiler:** `@doeixd/metakit/compile` (and `/lowered*` execution)
   - Any disagreement with the reference is a defect filed in plan §6 with a minimal reproducing probe.
4. **Done-when per build:** runnable example under `examples/metakit/` with unit and type tests, zero casts, zero internal imports, all readers probed, CLI checks recorded, and every friction log entry triaged.

---

## The 13 W11 Builds

### Build 1 — Shopping Cart (prices, discounts, stock, checkout)

- **Subject:** A shopping cart with line-item prices, tiered discounts, stock availability checks, subtotal/total aggregates, optimistic client updates, and checkout persistence.
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/expr`, `@doeixd/metakit/path`, `@doeixd/metakit/domain`, `@doeixd/metakit/num`, `@doeixd/metakit/ord`, `@doeixd/metakit/bool`, `@doeixd/metakit/eq`, `@doeixd/metakit/opt`, `@doeixd/metakit/arr`, `@doeixd/metakit/aggregates`, `@doeixd/metakit/aggregates/sql`, `@doeixd/metakit/machine`, `@doeixd/metakit/transition`, `@doeixd/metakit/history`, `@doeixd/metakit/journal`, `@doeixd/metakit/journal/visible`, `@doeixd/metakit/sql`, `@doeixd/metakit/sql/stored`, `@doeixd/metakit/drizzle`, `@doeixd/metakit/compile`, `@doeixd/metakit/compile/stored`, `@doeixd/metakit/lowered`, `@doeixd/metakit/lowered/observed`, `@doeixd/metakit/vite`, `@doeixd/metakit/loadables`, `@doeixd/metakit/prove`, `@doeixd/metakit/abstract`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`, `@doeixd/metakit/verdict`.
- **Contract-first workflow:** Author `AddItem`, `ApplyDiscount`, and `Checkout` with `Transition.contract` (`requires` stock/non-negative totals, `ensures` monotonic stock & total bounds) and `History.author` transcripts; verify unimplemented state via `metakit obligations`, then implement and run `metakit verify` + `metakit context`.
- **Readers to probe:** `Expr.evalResult`, `Transition.step`, `Sql` + `Aggregates.sql` + `SqlStored` + `Drizzle` on PGlite & `node:sqlite`, `Abstract`, `Prove` (non-negative total & stock conservation), `Compile` + `CompileStored` + `/lowered` + `/lowered/observed` + `/vite` loadables, and `/journal` + `/journal/visible` optimistic replay parity.
- **Existing example status:** `examples/metakit/src/cart/index.ts` (86 lines), `examples/metakit/src/cart/checkout.ts` (52 lines), `examples/metakit/test/cart.test.ts`. Currently imports only root, `/aggregates`, `/domain`, `/machine`.
- **Cold rebuild must exercise:** Full discount/stock rules, Drizzle schema bridge, `/sql/stored` and `/compile/stored` caching, `/journal` + `/journal/visible` optimistic updates, `/vite` + `/loadables` client lowering, contract-first histories, and PGlite/`node:sqlite` parity.

### Build 2 — Sign-Up & Checkout Forms (cross-field validation, `Fn` contracts, human refusals)

- **Subject:** Multi-step sign-up and checkout forms with cross-field validation (password confirmation, billing vs. shipping address, promo code format, allowed country sets, fixed-shape field expansion) returning refusals formatted for a person.
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/fn`, `@doeixd/metakit/domain`, `@doeixd/metakit/str`, `@doeixd/metakit/rec`, `@doeixd/metakit/sets`, `@doeixd/metakit/opt`, `@doeixd/metakit/bool`, `@doeixd/metakit/eq`, `@doeixd/metakit/ord`, `@doeixd/metakit/for`, `@doeixd/metakit/inspect`, `@doeixd/metakit/conformance`, `@doeixd/metakit/compile`, `@doeixd/metakit/lowered`, `@doeixd/metakit/sql`, `@doeixd/metakit/abstract`, `@doeixd/metakit/prove`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`, `@doeixd/metakit/verdict`.
- **Contract-first workflow:** Author form validators as `Fn.params(...).where(...).returns(...).ensures(...)` with authored accepted/refused examples (row 264 A / W12 item 64 (b)) before `.body(...)`; inspect via `metakit context` and `metakit obligations`, then implement and run `metakit verify`.
- **Readers to probe:** `Expr.evalResult`, `Fn` evaluation, `Conformance` running authored examples across reference, `Compile` (`/lowered`), and `Sql` (PGlite & `node:sqlite`), `Abstract`, `Prove`, and `Inspect` for human-facing refusal text.
- **Existing example status:** None dedicated (`examples/metakit/src/cart/checkout.ts` is a cart machine; `test/fnShowcase.test.ts` is a unit showcase).
- **Cold rebuild must exercise:** Cold form build from scratch covering cross-field `Fn` contracts, `/for` compile-time field expansion, `/rec` struct transforms, `/sets` membership, `/str` checks, human-readable refusal formatting, and `Conformance` parity.

### Build 3 — Role-Based Invoice Permissions (`#698` §12, row 81)

- **Subject:** The invoice of `#698` §12 ([row 81](./metakit/decisions/081.md)): role-based permission checks served both to a page and to a database query, with a rule, a `/policy` kept apart from the transition's guard, the transition that issues a draft invoice, change/impact analysis answering which queries a write may change (including one it provably does not, W12 item 21), and one rule the SQL target cannot lower, refused by name.
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/policy`, `@doeixd/metakit/machine`, `@doeixd/metakit/transition`, `@doeixd/metakit/history`, `@doeixd/metakit/relation`, `@doeixd/metakit/sets`, `@doeixd/metakit/bool`, `@doeixd/metakit/eq`, `@doeixd/metakit/ord`, `@doeixd/metakit/path`, `@doeixd/metakit/sql`, `@doeixd/metakit/sql/stored`, `@doeixd/metakit/graph`, `@doeixd/metakit/graph/match`, `@doeixd/metakit/graph/prune`, `@doeixd/metakit/graph/readiness`, `@doeixd/metakit/abstract`, `@doeixd/metakit/prove`, `@doeixd/metakit/compile`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`, `@doeixd/metakit/verdict`.
- **Contract-first workflow:** Author `IssueDraft` via `Transition.contract` + `History.author` keeping `/policy` authorization separate from the transition guard; run `metakit obligations`, `metakit verify`, `metakit context`, and `metakit diff` on a policy tightening/loosening change (`Prove.diffDirection`).
- **Readers to probe:** `Expr.evalResult`, `Transition.step`, `Policy` evaluation, `Sql` + `SqlStored` on PGlite & `node:sqlite` (verifying both lowered `WHERE` filters and named refusal of the non-SQL-lowerable rule), `Graph` + `/graph/match` + `/graph/prune` + `/graph/readiness` (proving one query is unaffected by `IssueDraft`), `Abstract`, `Prove`, `Compile`.
- **Existing example status:** `examples/metakit/src/permissions.ts` (169 lines; `test/permissions.test.ts`, `permissions.test-d.ts`, `permissionsLanguage.test.ts`). Exercises custom operations and relations, not the `#698` §12 invoice subject or `/policy`.
- **Cold rebuild must exercise:** The exact row 81 invoice domain with `/policy` kept apart from transition guards, both SQL dialects, named SQL refusal, `/graph/*` impact & pruning, and contract-first histories.

### Build 4 — Order / Ticket Workflow (states, allowed moves, migrations, pairs)

- **Subject:** An order or support-ticket lifecycle with explicit states, allowed moves, role policies, schema/machine evolution (v1 → v2 migration with rollback), and transition commutation analysis.
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/machine`, `@doeixd/metakit/transition`, `@doeixd/metakit/history`, `@doeixd/metakit/migration`, `@doeixd/metakit/pairs`, `@doeixd/metakit/policy`, `@doeixd/metakit/domain`, `@doeixd/metakit/prove`, `@doeixd/metakit/abstract`, `@doeixd/metakit/compile`, `@doeixd/metakit/sql`, `@doeixd/metakit/store`, `@doeixd/metakit/store/check`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`, `@doeixd/metakit/verdict`.
- **Contract-first workflow:** Author state-transition contracts and happy/refused lifecycle histories with `Transition.contract` + `History.author`; verify open obligations via `metakit obligations`, implement transitions, run `metakit verify` (including `Prove.machine`), and run `metakit diff` between v1 and v2 machines.
- **Readers to probe:** `Expr.evalResult`, `Transition.step`, `Prove.machine`, `Pairs.commutes` + `Pairs.walkPair` (verifying overlapping vs. commuting transitions), `Migration` (`run`, `can`, `runReversible`, `rollback`), `Sql` (PGlite & `node:sqlite`), `Abstract`, `Compile`, and `Store` / `StoreCheck` concurrent-writer capability checks.
- **Existing example status:** `examples/metakit/src/workflow/index.ts` (145 lines, `test/workflow.test.ts`). Uses root, `/domain`, `/machine`, `/policy`.
- **Cold rebuild must exercise:** Contract-first authoring, `Prove.machine`, `/pairs` commutation & pair walking, `/migration` v1→v2 with rollback, `/store` + `/store/check`, and full `metakit` CLI workflow.

### Build 5 — Feature-Flag & Pricing Rules Engine (operator-edited at runtime)

- **Subject:** A feature-flag and pricing-rules engine where operators author and update rules at runtime as untrusted portable data, decoded and executed safely, inspected for operators, and lowered to SQL/JS when verified.
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/artifact`, `@doeixd/metakit/interpreter`, `@doeixd/metakit/domain`, `@doeixd/metakit/num`, `@doeixd/metakit/str`, `@doeixd/metakit/bool`, `@doeixd/metakit/eq`, `@doeixd/metakit/ord`, `@doeixd/metakit/sets`, `@doeixd/metakit/inspect`, `@doeixd/metakit/compile`, `@doeixd/metakit/compile/stored`, `@doeixd/metakit/sql`, `@doeixd/metakit/sql/stored`, `@doeixd/metakit/abstract`, `@doeixd/metakit/prove`, `@doeixd/metakit/conformance`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`.
- **Contract-first workflow:** Define rule-evaluation and rule-publication contracts (ensuring decoded operator rules stay within price/discount bounds), index definitions in `@doeixd/metakit/tooling`, and run `metakit obligations`, `metakit verify`, and `metakit diff` when comparing rule revisions.
- **Readers to probe:** `Artifact` encode/decode round-trip (including rejecting malformed/untrusted payloads), `Interpreter` vs. `Expr.evalResult`, `Compile` + `CompileStored`, `Sql` + `SqlStored` (PGlite & `node:sqlite`), `Abstract`, `Prove`, `Conformance` across all readers, and `Inspect` rule explanation.
- **Existing example status:** `examples/metakit/src/flags/index.ts` (167 lines, `test/flags.test.ts`) and `examples/metakit/src/pricing/index.ts` (19 lines). Neither exercises `/artifact` or `/interpreter` on untrusted runtime data.
- **Cold rebuild must exercise:** Untrusted JSON artifact decoding, `/interpreter` execution, `/sql/stored` & `/compile/stored` evidence caching, `Inspect` formatting, and cross-reader parity.

### Build 6 — Booking Calendar (overlapping intervals, domain Schemas, temporal obligations)

- **Subject:** A resource booking calendar enforcing non-overlapping time intervals with domain Schemas, composite structured keys, temporal obligations, and store concurrency guarantees.
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/domain`, `@doeixd/metakit/time`, `@doeixd/metakit/temporal`, `@doeixd/metakit/store`, `@doeixd/metakit/store/check`, `@doeixd/metakit/relation`, `@doeixd/metakit/key`, `@doeixd/metakit/keyed`, `@doeixd/metakit/lowered`, `@doeixd/metakit/lowered/structured`, `@doeixd/metakit/machine`, `@doeixd/metakit/transition`, `@doeixd/metakit/history`, `@doeixd/metakit/prove`, `@doeixd/metakit/abstract`, `@doeixd/metakit/sql`, `@doeixd/metakit/compile`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`.
- **Contract-first workflow:** Author `ReserveSlot` and `RescheduleSlot` with `Transition.contract` (`requires` valid interval & no overlap, `ensures` non-overlap preserved) and `History.author` (including conflicting-booking refusal histories); run `metakit obligations` and `metakit verify`.
- **Readers to probe:** `Expr.evalResult`, `Transition.step`, `Temporal` (`requirements` matched against `Store` capabilities, verified via `StoreCheck` racing two concurrent bookings), `Sql` (PGlite & `node:sqlite`), `Abstract`, `Prove` (non-overlap invariant), `Compile` + `/lowered/structured` for composite `(resourceId, slotId)` keys.
- **Existing example status:** `examples/metakit/src/booking/index.ts` (106 lines, `test/booking.test.ts`). Uses root, `/domain`, `/policy`, `/relation`; does not exercise `/time`, `/temporal`, `/store`, `/store/check`, `/key`, `/keyed`, or `/lowered/structured`.
- **Cold rebuild must exercise:** Temporal obligations and store capability verification, composite structured keys with `/lowered/structured`, time arithmetic, and contract-first overlap proofs.

### Build 7 — Derived Totals Dashboard (relations, dependency graph, incremental reads)

- **Subject:** A multi-table dashboard of derived totals, filtered counts, and grouped summaries over related rows, maintained incrementally on row changes and routed via the dependency graph.
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/relation`, `@doeixd/metakit/aggregates`, `@doeixd/metakit/aggregates/sql`, `@doeixd/metakit/kept`, `@doeixd/metakit/keyed`, `@doeixd/metakit/key`, `@doeixd/metakit/change`, `@doeixd/metakit/address`, `@doeixd/metakit/path`, `@doeixd/metakit/graph`, `@doeixd/metakit/graph/match`, `@doeixd/metakit/graph/prune`, `@doeixd/metakit/graph/readiness`, `@doeixd/metakit/lowered/observed`, `@doeixd/metakit/sql`, `@doeixd/metakit/compile`, `@doeixd/metakit/abstract`, `@doeixd/metakit/prove`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`.
- **Contract-first workflow:** Author dashboard-mutating transitions with `Transition.contract` + `History.author`; index derived queries and relations with `@doeixd/metakit/tooling` and run `metakit context` (checking exact/may/unknown dependency edges), `metakit obligations`, and `metakit verify`.
- **Readers to probe:** `Expr.evalResult`, `Kept` incremental maintenance vs. full recomputation over generated `/change` traces (printing [row 266](./metakit/decisions/266.md) D's three numbers: evaluations skipped, work done per affected value, bytes/patches delivered), `Sql` + `Aggregates.sql` (PGlite & `node:sqlite`), `Graph` (`/graph/match`, `/graph/prune`, `/graph/readiness`), `Abstract`, `Prove`, `Compile` + `/lowered/observed`.
- **Existing example status:** `examples/metakit/src/relations-showcase.ts` (337 lines, `test/relationsShowcase.test.ts`) and `examples/metakit/src/demo.ts` (262 lines, `test/demo.test.ts`). `relations-showcase.ts` covers `/kept`, `/keyed`, `/relation`, `/machine`, `/domain`, but not `/change`, `/address`, `/graph/*`, `/aggregates/sql`, `/lowered/observed`, or row 266 D metrics.
- **Cold rebuild must exercise:** End-to-end incremental dashboard with `/kept`, `/change`, `/address`, `/graph/*`, `/lowered/observed`, SQL aggregate parity, and row 266 D measurement output.

### Build 8 — Custom Language (`Operation`, `Language.complete`, `/language/sql`, `/pass`)

- **Subject:** A small domain-specific language with custom primitive operations, laws, a complete language descriptor, custom lowering passes verified against pass laws, low-level node builders, and SQL lowering.
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/operation`, `@doeixd/metakit/operation/sql`, `@doeixd/metakit/language`, `@doeixd/metakit/language/sql`, `@doeixd/metakit/syntax`, `@doeixd/metakit/pass`, `@doeixd/metakit/pass/laws`, `@doeixd/metakit/build`, `@doeixd/metakit/node`, `@doeixd/metakit/conformance`, `@doeixd/metakit/sql`, `@doeixd/metakit/compile`, `@doeixd/metakit/abstract`, `@doeixd/metakit/prove`, `@doeixd/metakit/inspect`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`.
- **Contract-first workflow:** Declare operation laws and language claims first, register operations and language definitions in `@doeixd/metakit/tooling`, and verify with `metakit context`, `metakit obligations`, and `metakit verify`.
- **Readers to probe:** `Expr.evalResult`, `Operation.validate`, `Language.complete`, `Pass` + `Law.same`/`Law.sound`/`Law.runs`/`Law.prints`/`Law.trace`, `Conformance` + `Syntax.LanguageTestCase`, `Language.sql` + `Operation.sql` on PGlite & `node:sqlite`, `Abstract`, `Prove`, `Compile`, `Inspect`.
- **Existing example status:** Small language sketches exist (`examples/metakit/src/tea/`, `integers/`, `vendor/`, `stock/`, `shared/`), with `stock/describe.ts` exercising `/tooling` and `/inspect`, but none is a cold build covering `Language.complete`, `/language/sql`, `/pass` + `/pass/laws`, `/build`, `/node`, and `/syntax` together.
- **Cold rebuild must exercise:** Complete custom language from scratch with custom passes checked by `/pass/laws`, low-level `/build` + `/node` construction, `/syntax` pipeable combinators, and full SQL/conformance probing.

### Build 9 — Fallback with Opaque Transitions & Expressions (`Transition.opaque`, `Expr.opaque`)

- **Subject:** Take Build 1 (Shopping Cart) or Build 4 (Order Workflow) and rewrite two transitions as ordinary TypeScript via `Transition.opaque` and `Expr.opaque` (`docs/direction.md:278`: 31 of 39 Messages of `domains-plus` could be declared, and the remaining opaque ones must not be a cliff).
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/expr`, `@doeixd/metakit/transition`, `@doeixd/metakit/machine`, `@doeixd/metakit/history`, `@doeixd/metakit/verdict`, `@doeixd/metakit/abstract`, `@doeixd/metakit/prove`, `@doeixd/metakit/pairs`, `@doeixd/metakit/sql`, `@doeixd/metakit/compile`, `@doeixd/metakit/graph`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`, `@doeixd/metakit/inspect`.
- **Contract-first workflow:** Keep the same `Transition.contract` and `History.author` transcripts from the base build, implement two transitions via `Transition.opaque` / `Expr.opaque`, and compare `metakit context`, `metakit obligations`, `metakit verify`, and `metakit diff` before and after.
- **Readers to probe:** Every reader (`Expr.evalResult`, `Transition.step`, `Sql` on PGlite & `node:sqlite`, `Abstract`, `Prove`, `Pairs`, `Compile`, `Graph`, `Tooling`) must be run and logged: record what each analysis answers (`Unknown`, `Unsupported`, `Trusted`, or refusal) and verify that every report explicitly names what was lost rather than silently degrading or throwing an unhelpful error.
- **Existing example status:** None.
- **Cold rebuild must exercise:** Mixed declarative + opaque machine with full diagnostic audit of every reader's degradation report.

### Build 10 — Folder of Structured Documents Checked as One Value (row 264 E; `#781` §6)

- **Subject:** A folder of structured documents checked as one value — specifically `docs/design/metakit/` (decision rows and items keyed by number, references between them by `"row n"` and `"item n"`, and the invariant that an index line's state matches its file's status line). A layout maps path patterns to a codec, a Schema, and a key, yielding keyed lists of rows with each row's file and line kept beside it. Starts read-only.
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/relation`, `@doeixd/metakit/key`, `@doeixd/metakit/keyed`, `@doeixd/metakit/kept`, `@doeixd/metakit/change`, `@doeixd/metakit/address`, `@doeixd/metakit/machine`, `@doeixd/metakit/transition`, `@doeixd/metakit/history`, `@doeixd/metakit/lowered/observed`, `@doeixd/metakit/prove`, `@doeixd/metakit/abstract`, `@doeixd/metakit/sql`, `@doeixd/metakit/compile`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`, `@doeixd/metakit/inspect`.
- **Contract-first workflow:** Author read-only checks and document-editing transitions with `Transition.contract` + `History.author` (including a dangling-reference refusal and a stale-index refusal), then run `metakit obligations` and `metakit verify`.
- **Required exercises (W11 step 1 / row 264 B & E):**
  1. A reference between two files that does not resolve, named by file (W12 item 62 (j) helper on `@doeixd/metakit/relation`);
  2. A cross-file rule proved kept by the transitions that edit them (`Prove.whole`, row 254);
  3. A kept query that follows one changed file without reading the others (W12 item 24), printing [row 266](./metakit/decisions/266.md) D's three numbers (evaluations skipped, work done per affected value, bytes/patches delivered);
  4. A dry-run plan: a step's observed writes shown as the files they would change, applied one file at a time against the revision that was read and reporting a partial application as one;
  5. **Main finding recorded:** line counts of the build's folder reader and writer and what a second build would reuse (row 264 E decides whether a store package ever follows from this number).
- **Readers to probe:** `Expr.evalResult`, `Transition.step`, `Kept` incremental query vs. full folder scan, `Prove.whole`, `Sql` (PGlite & `node:sqlite` over the decoded row tables), `Abstract`, `Compile`, `/lowered/observed`.
- **Existing example status:** None.
- **Cold rebuild must exercise:** All five required exercises above against `docs/design/metakit/` (or a test copy of it) with zero casts.

### Build 11 — Typed Language on `@doeixd/metakit/kit` Alone (W12 item 59)

- **Subject:** A small typed language written cold by an author using `@doeixd/metakit/kit` alone (typed references `Kit.refs`/`Kit.table`/`Kit.lookup`, a staged builder `Kit.staged` carrying its reader via `Kit.readerSlot`/`Kit.carry`, curated utility types, a primitive with laws, a pipeable combinator via `dual`/`dualLanguage`, and a server-only SQL lowering), following `docs/guides/write-a-language.md` and `skills/foldkit-plus/references/metakit.md` without reading MetaKit internals or `examples/metakit/src/billing/`.
- **Published entries to exercise:**
  `@doeixd/metakit/kit`, `@doeixd/metakit/operation`, `@doeixd/metakit/operation/sql`, `@doeixd/metakit/language`, `@doeixd/metakit/language/sql`, `@doeixd/metakit/domain`, `@doeixd/metakit/conformance`, `@doeixd/metakit/pass`, `@doeixd/metakit/pass/laws`, `@doeixd/metakit/sql`, `@doeixd/metakit/compile`, `@doeixd/metakit/abstract`, `@doeixd/metakit/prove`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`.
- **Contract-first workflow:** Author operation laws and language claims first, index the language and its definitions via `@doeixd/metakit/tooling`, and run `metakit context`, `metakit obligations`, and `metakit verify`.
- **Readers to probe:** `Expr.evalResult`, `Operation.validate`, `Conformance`, `Pass` + `Law.*`, `Sql` (`Language.sql` / `Operation.sql` on PGlite & `node:sqlite`), `Abstract`, `Prove`, `Compile`, plus negative type tests confirming zero call-site annotations and errors landing on the offending line.
- **Existing example status:** `examples/metakit/src/billing/index.ts` (246 lines) + `examples/metakit/src/billing/sql.ts` (71 lines) + `test/billing.test.ts`, `billing.test-d.ts`, `billing-rewrite.test.ts` (author-written reference implementation for W12 item 59).
- **Cold rebuild must exercise:** A fresh cold language built from the public guide and skill reference alone (timed and logged identically to Builds 1–10) to measure MetaKit's DX as a framework for languages.

### Build 12 — Soundness & Cross-Feature Interaction Crucible (Multi-Tenant Escrow & Settlement Engine)

- **Subject:** A deliberately adversarial, high-interaction domain that stacks MetaKit's sharpest features together inside one application specifically to expose soundness bugs, reader disagreements, cache-key collisions, redaction leaks, and edge-value failures that isolated builds miss:
  - **Nested `Machine.states` + `Machine.each` keyed lists + `Schema.Option` + `Schema.Redacted`:** A multi-tenant escrow engine with nested phase states (`Open` → `Locked` → `Settled` | `Disputed`), per-account `Machine.each` child machines over `Arr.keyed` lists with composite structured keys, optional fields (`Schema.Option`), and redacted secrets/PII (`Schema.Redacted` inside `Schema.Option` and transition inputs).
  - **Combined contracts, policies, relations & incremental state:** `Transition.contract` with `requires`/`ensures`/`emits` + `History.author`, multi-rule `Policy` (`onNext`, `compose`, `restrict`, `decide`) separated from transition guards, `Relation` + `ScopedRelation` (`readable`/`allRows`) across tenants/accounts/holds, `Kept` incremental aggregations/joins/sorts maintained by `Change.plan`, and `Journal` + `VisibleModel` optimistic replay/verify/redaction across a v1 → v2 `Migration` (with reversible rollback and post-migration journal verification).
  - **Mixed declarative + custom + opaque operations:** Custom primitive + derived operations (`Operation`, `Language.complete`) with claimed laws (including one intentionally non-associative/overflowing implementation tested via `Conformance` so law-driven rewrites must refuse without evidence), plus one `Transition.opaque` / `Expr.opaque` escape hatch to verify every analysis widens honestly (`Unknown` / `Unsupported`) rather than claiming a false `True` or empty footprint.
  - **Adversarial edge-value & cross-reader torture matrix:** Every rule, transition, policy, aggregate, migration, and journal replay is hammered with generated & hand-crafted edge inputs: `Option.none()` / `null`, `-0` vs `0`, `NaN`, `Infinity`, `Number.MAX_SAFE_INTEGER` / `MIN_SAFE_INTEGER` overflow boundaries, `NUL` (`\0`) and lone surrogates in strings/keys, empty & duplicate keys, out-of-phase messages, forged client messages (`'answer'`/`'internal'` arms, smuggled `supplied`), redacted values in witnesses/journals/explanations, and cross-tenant principal swaps.
- **Published entries to exercise:**
  `@doeixd/metakit`, `@doeixd/metakit/machine`, `@doeixd/metakit/transition`, `@doeixd/metakit/history`, `@doeixd/metakit/journal`, `@doeixd/metakit/journal/visible`, `@doeixd/metakit/migration`, `@doeixd/metakit/policy`, `@doeixd/metakit/relation`, `@doeixd/metakit/kept`, `@doeixd/metakit/key`, `@doeixd/metakit/keyed`, `@doeixd/metakit/change`, `@doeixd/metakit/aggregates`, `@doeixd/metakit/aggregates/sql`, `@doeixd/metakit/artifact`, `@doeixd/metakit/interpreter`, `@doeixd/metakit/compile`, `@doeixd/metakit/compile/stored`, `@doeixd/metakit/lowered`, `@doeixd/metakit/lowered/observed`, `@doeixd/metakit/lowered/structured`, `@doeixd/metakit/sql`, `@doeixd/metakit/sql/stored`, `@doeixd/metakit/drizzle`, `@doeixd/metakit/abstract`, `@doeixd/metakit/prove`, `@doeixd/metakit/pairs`, `@doeixd/metakit/graph`, `@doeixd/metakit/graph/match`, `@doeixd/metakit/graph/prune`, `@doeixd/metakit/graph/readiness`, `@doeixd/metakit/temporal`, `@doeixd/metakit/store`, `@doeixd/metakit/store/check`, `@doeixd/metakit/operation`, `@doeixd/metakit/language`, `@doeixd/metakit/conformance`, `@doeixd/metakit/tooling`, `@doeixd/metakit/tooling/verify`, `@doeixd/metakit/verdict`, `@doeixd/metakit/opt`, `@doeixd/metakit/arr`, `@doeixd/metakit/rec`, `@doeixd/metakit/sets`, `@doeixd/metakit/for`, `@doeixd/metakit/domain`.
- **Contract-first workflow:** Author every escrow transition contract (`Deposit`, `Hold`, `Transfer`, `Dispute`, `Settle`, `Refund`) and adversarial refusal/redaction histories first, index the entire system with `@doeixd/metakit/tooling`, verify open `MK005` obligations via `metakit obligations`, implement, run `metakit verify` and `metakit diff` across v1→v2 and policy tightening/loosening.
- **Readers & invariants to stress-test (zero silent disagreements allowed):**
  1. **Reference vs. Prepared vs. Compiled vs. Portable Bundle vs. SQL (SQLite & PGlite):** Every step, expression, aggregate, and policy must produce identical outcomes or a named refusal across all six execution paths on seeded generated edge inputs.
  2. **Prover & Abstract vs. Reference:** Every `True` from `Prove.machine`, `Prove.implements`, `Prove.policyImplies`, `Prove.migration`, `Pairs.commutes`, and `Abstract.checkTransition` must hold on all generated inputs (zero counterexamples); every `False` witness must replay in the reference and scrub `Schema.Redacted` fields.
  3. **Footprints, Change Plans & Kept Collections vs. Full Recompute:** Zero missed invalidations under `Machine.states` + `Machine.each` + keyed writes + `Relation` joins + `Transition.opaque`; `Change.plan`'s `Keep` / `Delta` must match full recomputation on every generated trace.
  4. **Journal, VisibleModel & Migration:** `Journal.replay` (zero-evaluator write-fold) must equal full transition execution across v1 → v2 migrations, optimistic client overlays, and redacted-place entries; `Journal.verify` must catch tampered hashes and redacted-read skips without leaking `Schema.Redacted` values.
  5. **Evidence & Cache Isolation:** `/sql/stored`, `/compile/stored`, and `EvidenceStore` proofs must never reuse stale or cross-dialect/cross-policy/cross-version entries after any contract, schema, or custom-operation body edit.
- **Existing example status:** None.
- **Cold rebuild must exercise:** Full end-to-end crucible under `examples/metakit/src/dogfood-crucible/` + `examples/metakit/test/dogfood-crucible.test.ts` with zero casts, zero private imports, and every disagreement or soundness violation filed and fixed.

### Build 13 — Complex Types, Transformations & Multi-Feature Stress Lab (Multi-Currency Treasury & Derivatives Clearinghouse)

- **Subject:** A deliberately type-dense, transformation-heavy domain built specifically to surface TypeScript inference cliffs, schema-transformation incompatibilities, held-form edge cases, and cross-feature rough edges that simpler flat structs never hit:
  - **Complex Effect Schemas & Transformations:** Deeply nested `Schema.TaggedUnion` (3 levels: `ClearingPosition` → `Instrument` [`SpotFx` | `ForwardContract` | `OptionLeg`] → `SettlementChannel` [`Wire` | `Crypto` | `Netted`]), `Schema.Option` + `Schema.OptionFromNullOr` + `Schema.NullOr` + optional struct fields (`Schema.optionalKey`), `BigDecimal` / `DateTime.Utc` / `Money` / `Decimal` / `CalendarDay` / `OrderedEnum` / `Id.make` / `Schema.NumberFromString` / `Schema.DateFromString` transformations, `Sets.of(...)` inside union variants, `Arr.keyed` with composite `Key.by` structured keys inside a `Machine.states` variant, `Schema.Tuple` and fixed-shape lookup tables (`For.fields`, `For.tuple`, `For.table`, `For.range`), and `Schema.Redacted` nested inside `Option` and union payloads.
  - **Chained Transformations & Record Algebra:** `Rec.make` / `Rec.with` / `Rec.pick` / `Rec.omit` / `Rec.merge` / `Rec.get` flowing through `Expr.matchTags`, `Expr.when`, `Opt.map`, `Opt.flatMap`, `Opt.getOrElse`, `Arr.map` / `Arr.keep` / `Arr.find` / `Arr.byKey` / `Arr.patch`, and `For.fold`; symbolic `Fn` composition (`Fn.compose` / `Fn.partial` / `Fn.map` / `Fn.bind`) with `.where()` + `.ensures()` + `Operation.derived` over struct records + `RewritePolicy.verified`.
  - **Multi-Feature Interactions:** `Machine.states` with nested child machines + `Machine.each` + `choose` + `Transition.contract` (`requires`/`ensures`/`emits`) + `Transition.replace` + `Transition.insert`/`patch`/`remove` + multi-rule `Policy` (`onNext`, `compose`, `restrict`, `decide`) + `Relation` (`ScopedRelation`) + `Kept` (`pipe`, `join`, `group`, `sort`, `distinct`, `rescanReport`, `deltasFromObserved`) + `Change.plan` (`Prove.changeDecider`) + `Migration.reversible` & `Migration.machine` across schema transformations + `Journal` + `VisibleModel` + `Artifact` portable bundle round-trip + `Compile.machine` / `Compile.machineClient` + `Sql` (`toCheck`/`toCheckPartial`/`toWhere`/`toUpdate`/`toKeyedTable`/`toKeyedUpdate`) on PGlite & `node:sqlite` + `Abstract` + `Prove` + `Pairs` + `Tooling` + `ToolingVerify`.
  - **Type-Level & Runtime Rough-Edge Torture:** Include both runtime tests (`dogfood-treasury.test.ts`) AND dedicated type-inference + negative `@ts-expect-error` tests (`dogfood-treasury.test-d.ts`) testing zero-annotation inference on deeply nested paths, union narrowing, record algebra, `Fn` composition, `Kept.join`, `Sql.toKeyedUpdate`, and `Machine.states` `choose`!
- **Published entries to exercise:**
  `@doeixd/metakit`, `/domain`, `/time`, `/opt`, `/arr`, `/rec`, `/sets`, `/for`, `/fn`, `/operation`, `/language`, `/conformance`, `/machine`, `/transition`, `/history`, `/journal`, `/journal/visible`, `/migration`, `/policy`, `/relation`, `/key`, `/keyed`, `/kept`, `/change`, `/aggregates`, `/aggregates/sql`, `/artifact`, `/interpreter`, `/compile`, `/lowered`, `/lowered/observed`, `/lowered/structured`, `/sql`, `/abstract`, `/prove`, `/pairs`, `/graph`, `/inspect`, `/tooling`, `/tooling/verify`, `/verdict`.
- **Existing example status:** None.
- **Cold rebuild must exercise:** Full end-to-end stress lab under `examples/metakit/src/dogfood-treasury/` + `examples/metakit/test/dogfood-treasury.test.ts` + `examples/metakit/test/dogfood-treasury.test-d.ts` with zero casts, zero private imports, and every type cliff, transformation failure, or cross-feature rough edge logged for triage and fixing.

---

## Published Entry-Point Coverage Matrix (68 / 68 + CLI)

Every export in `packages/metakit/package.json` is assigned to at least one W11 build:

| Entry point | Builds | Entry point | Builds |
| --- | --- | --- | --- |
| `@doeixd/metakit` | 1–10 | `@doeixd/metakit/machine` | 1, 3, 4, 6, 9, 10 |
| `@doeixd/metakit/abstract` | 1–11 | `@doeixd/metakit/migration` | 4 |
| `@doeixd/metakit/address` | 7, 10 | `@doeixd/metakit/node` | 8 |
| `@doeixd/metakit/aggregates` | 1, 7 | `@doeixd/metakit/num` | 1, 5 |
| `@doeixd/metakit/aggregates/sql` | 1, 7 | `@doeixd/metakit/operation` | 8, 11 |
| `@doeixd/metakit/arr` | 1 | `@doeixd/metakit/operation/sql` | 8, 11 |
| `@doeixd/metakit/artifact` | 5 | `@doeixd/metakit/opt` | 1, 2 |
| `@doeixd/metakit/bool` | 1, 2, 3, 5 | `@doeixd/metakit/ord` | 1, 2, 3, 5 |
| `@doeixd/metakit/build` | 8 | `@doeixd/metakit/pairs` | 4, 9 |
| `@doeixd/metakit/change` | 7, 10 | `@doeixd/metakit/pass` | 8, 11 |
| `@doeixd/metakit/compile` | 1–11 | `@doeixd/metakit/pass/laws` | 8, 11 |
| `@doeixd/metakit/compile/stored` | 1, 5 | `@doeixd/metakit/path` | 1, 3, 7 |
| `@doeixd/metakit/conformance` | 2, 5, 8, 11 | `@doeixd/metakit/policy` | 3, 4 |
| `@doeixd/metakit/domain` | 1, 2, 4, 5, 6, 11 | `@doeixd/metakit/prove` | 1–11 |
| `@doeixd/metakit/drizzle` | 1 | `@doeixd/metakit/rec` | 2 |
| `@doeixd/metakit/eq` | 1, 2, 3, 5 | `@doeixd/metakit/relation` | 3, 6, 7, 10 |
| `@doeixd/metakit/expr` | 1, 9 | `@doeixd/metakit/sets` | 2, 3, 5 |
| `@doeixd/metakit/fn` | 2 | `@doeixd/metakit/sql` | 1–11 |
| `@doeixd/metakit/for` | 2 | `@doeixd/metakit/sql/stored` | 1, 3, 5 |
| `@doeixd/metakit/graph` | 3, 7, 9 | `@doeixd/metakit/store` | 4, 6 |
| `@doeixd/metakit/graph/match` | 3, 7 | `@doeixd/metakit/store/check` | 4, 6 |
| `@doeixd/metakit/graph/prune` | 3, 7 | `@doeixd/metakit/str` | 2, 5 |
| `@doeixd/metakit/graph/readiness` | 3, 7 | `@doeixd/metakit/syntax` | 8 |
| `@doeixd/metakit/history` | 1, 3, 4, 6, 9, 10 | `@doeixd/metakit/temporal` | 6 |
| `@doeixd/metakit/inspect` | 2, 5, 8, 9, 10 | `@doeixd/metakit/time` | 6 |
| `@doeixd/metakit/interpreter` | 5 | `@doeixd/metakit/tooling` | 1–11 |
| `@doeixd/metakit/journal` | 1 | `@doeixd/metakit/tooling/verify` | 1–11 |
| `@doeixd/metakit/journal/visible` | 1 | `@doeixd/metakit/transition` | 1, 3, 4, 6, 9, 10 |
| `@doeixd/metakit/kept` | 7, 10 | `@doeixd/metakit/verdict` | 1, 2, 3, 4, 9 |
| `@doeixd/metakit/key` | 6, 7, 10 | `@doeixd/metakit/vite` | 1 |
| `@doeixd/metakit/keyed` | 6, 7, 10 | `metakit` CLI (`context`, `obligations`, `verify`, `diff`) | 1–11 |
| `@doeixd/metakit/kit` | 11 | | |
| `@doeixd/metakit/language` | 8, 11 | | |
| `@doeixd/metakit/language/sql` | 8, 11 | | |
| `@doeixd/metakit/loadables` | 1 | | |
| `@doeixd/metakit/lowered` | 1, 2, 6 | | |
| `@doeixd/metakit/lowered/observed` | 1, 7, 10 | | |
| `@doeixd/metakit/lowered/structured` | 6 | | |

---

## Cold-Build Friction Log Template

Each cold-build agent appends a summary block here when finishing a build (and a second block for the two W11 step 6 rebuilds, for before/after comparison).

```markdown
### Build N — <Name> (Pass 1 / Rebuild)
- **Date:** YYYY-MM-DD
- **Duration:** <minutes>
- **Files:** `examples/metakit/src/<dir>/...`, `examples/metakit/test/<name>.test.ts`
- **Counts:** Casts: 0 | Guesses: 0 | Source reads: 0 | Ceremony lines: 0 | Unclear errors: 0
- **Readers probed:** Reference (`evalResult`/`step`), SQL (PGlite, `node:sqlite`), Abstract, Prove, Compile, CLI (`context`/`obligations`/`verify`/`diff`)
- **Reader disagreements:** None | <probe link>
- **Build-specific metrics** *(Builds 7 & 10: row 266 D three numbers; Build 10: reader/writer line counts & reusable parts)*: —
```

### Build 3 — Role-Based Invoice Permissions (Pass 1)
- **Date:** 2026-12-15
- **Commit:** `b9675a288`
- **Files:** `examples/metakit/src/dogfood-invoice/index.ts`, `examples/metakit/test/dogfood-invoice.test.ts`
- **Counts:** Casts: 0 | Guesses: 5 | Source reads: 4 | Ceremony lines: 0 | Unclear errors: 2
- **Readers probed:** Reference (`evalResult`/`step`/`Policy.allow`/`decide`/`can`), SQL (PGlite, `node:sqlite`), Drizzle (`toWhere`), Graph (`analyze`/`match`/`prune`/`readiness`), Abstract, Prove (`policyImplies`/`policyAllConsistent`/`machine`), Compile, Tooling (`makeIndex`/`context`/`obligations`/`verify`)
- **Reader disagreements:** None
- **Build-specific metrics:** —

### Build 4 — Order / Ticket Workflow (Pass 1)
- **Date:** 2026-12-15
- **Commit:** `406abf5d1`
- **Files:** `examples/metakit/src/dogfood-workflow/index.ts`, `examples/metakit/test/dogfood-workflow.test.ts`
- **Counts:** Casts: 0 | Guesses: 4 | Source reads: 3 | Ceremony lines: 0 | Unclear errors: 2
- **Readers probed:** Reference (`evalResult`/`step`/`History.verify`/`verifyContract`), SQL (PGlite, `node:sqlite`), Abstract, Prove (`machine`/`implements`/`migration`/`machineMigration`), Pairs (`commutes`/`walkPair`/`idempotent`), Migration (`run`/`can`/`runReversible`/`rollback`), Store (`mount`/`gives`), Temporal (`requirements`), Compile, Journal + Visible, Tooling (`makeIndex`/`context`/`obligations`/`verify`)
- **Reader disagreements:** None
- **Build-specific metrics:** —

### Build 1 — Shopping Cart (Pass 1)
- **Date:** 2026-12-15
- **Commit:** `c6de23f3c`
- **Files:** `examples/metakit/src/dogfood-cart/index.ts`, `examples/metakit/test/dogfood-cart.test.ts`
- **Counts:** Casts: 0 | Guesses: 10 | Source reads: 5 (`.d.ts` only) | Ceremony lines: 3 | Unclear errors: 1
- **Readers probed:** Reference (`eval`/`evalResult`/`Rows` + incremental deltas/`step`/`dispatch`/`affordances`/`stepObserved`/`applyObserved`/`History.verify*`), SQL (`toCheck`/`toWhere`/`toValue`/`toUpdate`/`RowsSql.toSql`/`SqlStored` on PGlite & `node:sqlite`), Drizzle (`toCheck`/`toWhere`/`toUpdate` on PGlite), Compile (`expr`/`transition`/`machine`/`machineClient`/`source`/`CompileStored`/`Lowered`/`LoweredObserved`/`Vite.loadables`/`Loadables.trusted`), Journal & Visible, Abstract, Prove (`machine`/`implements`), Tooling (`makeIndex`/`context`/`obligations`/`manifest`/`semanticDiff`/`ToolingVerify.verify`)
- **Reader disagreements:** None
- **Build-specific metrics:** 31/31 Build 1 published entries exercised

### Build 12 — Soundness & Cross-Feature Interaction Crucible (Pass 1)
- **Date:** 2026-12-15
- **Commit:** `cc4c6921a`
- **Files:** `examples/metakit/src/dogfood-crucible/index.ts`, `examples/metakit/test/dogfood-crucible.test.ts`
- **Counts:** Casts: 0 | Guesses: 10 | Source reads: 8 | Ceremony lines: 9 | Unclear errors: 1
- **Readers probed:** Reference (`eval`/`evalResult`/`holds`/`step`/`run`/`explain`/`dispatch`/`dispatchClient`/`stepObserved`/`applyObserved`/`messages`/`answers`/`History.verify*`), Prepared (`Interpreter.prepare`/`load`), Compiled (`Compile.expr`/`machine`), Portable Bundle (`Artifact.encode*`/`decodeBundle`/`Conformance.bundleVectors`), SQL (PGlite & `node:sqlite`, `toCheck`/`toCheckPartial`/`toWhere`/`toUpdate`/`AggregatesSql.toSql`/`SqlStored`), Policy & Relations, Kept & Change, Journal & Visible & Migration, Custom Ops & Conformance, Abstract, Prove (`machine`/`implements`/`policyImplies`/`migration`/`machineMigration`), Pairs (`commutes`/`walkPair`), Graph (`footprints`/`analyze`), Tooling (`makeIndex`/`context`/`obligations`/`ToolingVerify.verify`)
- **Reader disagreements:** None (all edge-value, redaction, client-forgery, and cross-tenant probes agreed across all 6 execution paths; 3 high-value interaction defects surfaced below)
- **Build-specific metrics:** 9/9 crucible stress suites passing

### Build 2 — Sign-Up & Checkout Forms (Pass 1)
- **Date:** 2026-12-15
- **Commit:** `14ef9bd68`
- **Files:** `examples/metakit/src/dogfood-forms/index.ts`, `examples/metakit/test/dogfood-forms.test.ts`
- **Counts:** Casts: 0 | Guesses: 8 | Source reads: 4 (`.d.ts` only) | Ceremony lines: 0 | Unclear errors: 1
- **Readers probed:** Reference (`Fn.run`/`runChecked`/`partial`/`map`, `Expr.evalResult`/`holds`/`explain`/`rulesOf`), Inspect (`fieldSpecs`/`toJsonSchema`/`fn`), Compile & Lowered, SQL (`toCheck`/`toWhere`/`toValue` on PGlite & `node:sqlite`), Conformance (`checkResidualizeSoundness`/`valuesForSchema`), Abstract, Prove (`invariant`/`fn`), Tooling (`makeIndex`/`context`/`obligations`/`manifest`/`semanticDiff`/`ToolingVerify.verify`)
- **Reader disagreements:** None
- **Build-specific metrics:** 21/21 Build 2 entries exercised; 10/10 tests passing

### Build 5 — Feature-Flag & Pricing Rules Engine (Pass 1)
- **Date:** 2026-12-15
- **Commit:** `cc3fab8c5`
- **Files:** `examples/metakit/src/dogfood-flags/index.ts`, `examples/metakit/test/dogfood-flags.test.ts`
- **Counts:** Casts: 0 | Guesses: 12 | Source reads: 5 (`.d.ts` only) | Ceremony lines: 5 | Unclear errors: 0
- **Readers probed:** Reference (`eval`/`evalResult`/`step`/`History.verify*`), Artifact (`encodeExpr`/`decodeExpr`/`decodeForSchema`/`encodeExprBundle`/`decodeBundle`/`fingerprint` + untrusted payload rejections), Interpreter (`prepare`/`evaluateSync`/`evalExpr`), SQL & SqlStored (PGlite & `node:sqlite`), Compile & CompileStored, Abstract, Prove, Conformance, Inspect, Sets, Tooling (`makeIndex`/`context`/`obligations`/`manifest`/`semanticDiff`/`ToolingVerify.verify`)
- **Reader disagreements:** None
- **Build-specific metrics:** 20/20 Build 5 entries exercised; 10/10 tests passing

### Build 6 — Booking Calendar (Pass 1)
- **Date:** 2026-12-15
- **Commit:** `b7770e508`
- **Files:** `examples/metakit/src/dogfood-booking/index.ts`, `examples/metakit/test/dogfood-booking.test.ts`
- **Counts:** Casts: 0 | Guesses: 9 | Source reads: 6 (`.d.ts` only) | Ceremony lines: 0 | Unclear errors: 1
- **Readers probed:** Reference (`eval`/`evalResult`/`step`/`dispatch`/`affordances`/`Relation.withRows`/`History.verify*`), Temporal & Store & StoreCheck, SQL (PGlite & `node:sqlite`: `toCheck`/`toCheckPartial`/`toWhere`/`toValue`/`toUpdate`/`toKeyedTable`/`toKeyWhere`), Compile + `/lowered` + `/lowered/structured`, Abstract, Prove (`machine`/`implements`), Tooling (`makeIndex`/`context`/`obligations`/`diagnostics`/`ToolingVerify.verify`)
- **Reader disagreements:** None
- **Build-specific metrics:** 20/20 Build 6 entries exercised; 10/10 tests passing

### Build 7 — Derived Totals Dashboard (Pass 1)
- **Date:** 2026-12-15
- **Commit:** `6f03c6741`
- **Files:** `examples/metakit/src/dogfood-dashboard/index.ts`, `examples/metakit/test/dogfood-dashboard.test.ts`
- **Counts:** Casts: 0 | Guesses: 18 | Source reads: 10 (8 `.d.ts`, 2 `.ts`) | Ceremony lines: 3 | Unclear errors: 1
- **Readers probed:** Reference (`eval`/`evalResult`/`Relation.withRows`/`Rows.*`/`step`/`dispatch`/`stepObserved`/`applyObserved`/`History.verify*`), Keys/Keyed/Address/Path, Change & Kept, Graph (`analyze`/`footprints`/`ofState`/`readsOf`/`access`/`disjoint`/`writesOverlapReads`/`apart`/`exact`, `GraphMatch`, `GraphPrune`, `GraphReadiness`), SQL & AggregatesSql (PGlite & `node:sqlite`), Compile & LoweredObserved, Abstract, Prove, Tooling (`makeIndex`/`context`/`obligations`/`manifest`/`semanticDiff`/`ToolingVerify.verify`)
- **Reader disagreements:** 1 (`Kept.deltasFromObserved` silently drops `keyed-field` updates on composite `Key.by` lists; workaround via `Kept.diffTables`)
- **Build-specific metrics (Row 266 D):** Evaluations skipped: `18 / 72` (25%); work per affected value: `9.0 delta ops` vs `37+ full-scan rows`; patches delivered: `12 observed writes` (< full snapshot bytes)

### Build 8 — Custom Language (Pass 1)
- **Date:** 2026-12-16
- **Commit:** `1981348b0`
- **Files:** `examples/metakit/src/dogfood-lang/index.ts`, `examples/metakit/test/dogfood-lang.test.ts`
- **Counts:** Casts: 0 | Guesses: 19 | Source reads: 13 (`.d.ts` only) | Ceremony lines: 4 | Unclear errors: 2
- **Readers probed:** Reference (`evalResult`/`Operation.*`/`Language.*`/`Build.*`/`Node.*`), Conformance & Syntax (`checkOperation`/`lawObligations`/`checkResidualizeSoundness`/`Syntax.dualLanguage`/`testLanguage`), Passes & Pass Laws (`Pass.*`/`Pipeline.*`/`Law.same`/`sound`/`runs`/`prints`/`trace`/`witness`), SQL (`LanguageSql`/`Operation.sql`/`toCheck`/`toValue`/`toWhere` on PGlite & `node:sqlite`), Compile, Abstract, Prove, Inspect, Tooling & ToolingVerify
- **Reader disagreements:** None
- **Build-specific metrics:** 18/18 Build 8 entries exercised; 8/8 tests passing

### Build 9 — Opaque Fallback (Pass 1)
- **Date:** 2026-12-16
- **Commit:** `5365007cc`
- **Files:** `examples/metakit/src/dogfood-opaque/index.ts`, `examples/metakit/test/dogfood-opaque.test.ts`
- **Counts:** Casts: 0 | Guesses: 13 | Source reads: 7 (`.d.ts` only) | Ceremony lines: 4 | Unclear errors: 1
- **Readers probed:** Reference (`evalResult`/`reads`/`judge`/`residualize`/`explain`/`step`/`can`/`dispatch`/`affordances`/`History.verify*`), SQL (PGlite & `node:sqlite`), Abstract, Prove (`invariant`/`machine`/`implements`), Pairs (`commutes`/`idempotent`/`pairs`/`walkPair`/`settle`), Compile, Graph, Inspect, Tooling & ToolingVerify
- **Reader disagreements:** None (0 false `True` verdicts, 0 empty footprints; `SneakyOpaque` undeclared write caught by name)
- **Build-specific metrics:** 15/15 Build 9 entries exercised; 13/13 tests passing

### Build 10 — Folder of Structured Documents Checked as One Value (Pass 1)
- **Date:** 2026-12-16
- **Commit:** `f2a88c5d1`
- **Files:** `examples/metakit/src/dogfood-docs-folder/index.ts`, `examples/metakit/test/dogfood-docs-folder.test.ts`
- **Counts:** Casts: 0 | Guesses: 10 | Source reads: 8 (`.d.ts` only) | Ceremony lines: 3 | Unclear errors: 1
- **Readers probed:** Reference (`eval`/`evalResult`/`step`/`stepObserved`/`applyObserved`/`Relation.withRows`/`over`/`History.verify*`), Kept & Change, LoweredObserved, SQL (PGlite & `node:sqlite`), Compile, Inspect, Abstract, Prove (`machine`/`implements`/`transition`/`invariant` with `Prove.whole`), Tooling & ToolingVerify
- **Reader disagreements:** None
- **Build-specific metrics:** **Row 264 E:** Folder reader 224 raw / 207 non-empty lines (~106 generic) + writer 127 raw / 114 non-empty lines (~92 generic) = **351 raw / 321 non-empty lines (~198 generic reusable)**. **Row 266 D:** Evaluations skipped `18 / 36` (50%); work per affected value `3.0 delta ops` vs `19.5 full-scan rows`; patches delivered `8 observed writes` (< full snapshot bytes). 6/6 tests passing.

### Build 11 — Typed Language on `@doeixd/metakit/kit` Alone (Pass 1)
- **Date:** 2026-12-16
- **Commit:** `2c494afc4`
- **Files:** `examples/metakit/src/dogfood-kit-lang/index.ts`, `examples/metakit/src/dogfood-kit-lang/sql.ts`, `examples/metakit/test/dogfood-kit-lang.test.ts`, `examples/metakit/test/dogfood-kit-lang.test-d.ts`
- **Counts:** Casts: 0 | Guesses: 10 | Source reads: 5 (`.d.ts` only; zero `src/` or `billing/` reads) | Ceremony lines: 0 | Unclear errors: 0
- **Readers probed:** Reference, Operation/Conformance/Syntax, Custom Pass & Laws (`Law.same`/`trace`/`witness`), SQL (`LanguageSql`/`Operation.sql` on PGlite & `node:sqlite`), Compile, Abstract, Prove, Tooling & ToolingVerify
- **Reader disagreements:** None
- **Build-specific metrics:** 15/15 Build 11 entries exercised; 6/6 unit tests + 8/8 negative `@ts-expect-error` assertions landing on exact offending lines

### Build 13 — Complex Types, Transformations & Multi-Feature Stress Lab (Pass 1)
- **Date:** 2026-12-16
- **Commit:** `1225d2764`
- **Files:** `examples/metakit/src/dogfood-treasury/index.ts`, `examples/metakit/test/dogfood-treasury.test.ts`, `examples/metakit/test/dogfood-treasury.test-d.ts`
- **Counts:** Casts: 0 | Guesses: 14 | Source reads: 0 `src/` (27 `.d.ts` reads) | Ceremony lines: ~18 | Unclear errors: 3
- **Readers probed:** Reference (`eval`/`evalResult`/`step`/`explain`/`dispatch`/`stepObserved`), SQL (`toCheck`/`toCheckPartial`/`toWhere`/`toUpdate`/`toKeyedTable`/`toKeyedUpdate`/`RowsSql.toSql` on PGlite & `node:sqlite`), Compile, Artifact, Interpreter, Abstract, Prove (`machine`/`fn`/`changeDecider`), Pairs, Graph, Inspect, Kept, Change, Migration, Journal & VisibleModel, Tooling & ToolingVerify
- **Reader disagreements:** 1 (`Transition.step` refuses `Schema.DateTimeUtc` as `Unreadable` while `Expr.eval` and `Transition.explain` accept it)
- **Build-specific metrics:** 14/14 stress tests + positive/negative `.test-d.ts` passing; 12 concrete type cliffs/rough edges logged

---

## Triage Table (W11 step 4)

**Read with [row 270](./metakit/decisions/270.md).** The findings below share seven causes; each new row names its cause (A to G) or "slip", and is fixed by plan rule 42: its shape goes into that cause's census, table or generated test first, then the instance. A fix may not go green by a form rule 43 forbids. Six fixes in this table did, and are repaired by W12 item 69 phase 0 (the row's part J lists them); a `fixed` below means the instance is held, not that its class is.

| Cause (row 270) | Rows below |
| --- | --- |
| A. a node does not carry its type | `Rec.with` through `Expr.when`; `Transition.insert` of a `Rec.make`; `Expr.in` plain object; `Prove.fn` on a record result |
| B. held forms listed per reader | `DateTime.Utc` in `Transition.step` |
| C. a check without every reader's reading | `Text.wellFormed` in `Prove.machine` / `Sql.toCheck`; `Id.make` in `Compile`; `Text.schema` in a symbolic `Fn`; `Compile` refusing a root `Expr.refine`; `Pairs.commutes` under a refine; `time.daysBetween` / `time.overlaps` in `Compile` |
| D. consumers spell generics with defaults | `Sql.toKeyedUpdate`; `Sql.toUpdate` input; `Kept.join`; `Kept.rescanReport`; `PieceArgs`; `AggregatesSql.toSql` / `Sql.toWhere` sqlite params; `Machine.each` by Path; `Policy.restrict` |
| E. one identity, two forms | `Kept.deltasFromObserved`; `Migration.keep`; `Journal.verify` checkpoint |
| F. refusals as text | `Compile.machine` on `Id.make`; `Prove.machine` on `Text.wellFormed`; `Machine.each` on `Key.by`; `Compile` stopping at the first arm |
| G. hand-written signatures | every `documentation gap` row |
| H. open design question | `Machine.states` + `Machine.each` membership; `choose` with mixed alternatives |
| slip | `Transition.contract(...).emits`; `Tooling.Definition.*` argument order; `Tooling.obligations` on an index; `Build.call` message |

- **Category:** `missing feature` | `defect` | `design problem` | `rough edge` | `documentation gap`
- **Severity:** `high` | `medium` | `low`
- **Fate:** `fixed` (commit hash) | `filed` (issue `#n`) | `decided` (row `n`) | `rejected` (reason)
- **Admission rule (W11 step 4 / §4.3):** A `missing feature` is built when two builds need it or one build needs it and nothing in plain TypeScript or Effect does it; otherwise record what would make it earn its place.

| Build | Category | Severity | Description | Casts / Guesses / Source reads | Fate |
| --- | --- | --- | --- | --- | --- |
| Build 3 | `defect` | `high` | `Policy.restrict` `KeptRules` used a distributive conditional over multi-rule keep arrays, mis-typing restricted rule records | 0 / 1 / 1 | `fixed` (`217c6f8a7`) |
| Build 3 | `defect` | `medium` | `Tooling.obligations` only accepted `ReadonlyArray<DefinitionEntry>`, throwing `TypeError: entries is not iterable` when passed a `SemanticIndexService` (unlike `Tooling.context` and `ToolingVerify.verify`) | 0 / 1 / 1 | `fixed` (this commit) |
| Build 3 | `rough edge` | `medium` | `Policy.make` rule return type expects `Expr<..., boolean | null>` while some boolean combinators narrow or widen awkwardly in policy builders | 0 / 1 / 0 | `open` |
| Build 3 | `documentation gap` | `medium` | `packages/metakit/docs/entries.md` and `skills/foldkit-plus/references/metakit.md` falsely listed `Graph.queryReadiness` under `@doeixd/metakit/graph` (it lives in `@doeixd/metakit/graph/readiness`) | 0 / 1 / 1 | `fixed` (this commit) |
| Build 3 | `documentation gap` | `medium` | `skills/foldkit-plus/references/metakit.md` still documented deprecated `Relation.define` keys (`parent`/`child`/`foreignKey`/`parentKey`) instead of `from`/`to`/`by`/`key`, and omitted newer `Policy` (`onNext`, `compose`, `restrict`, `decide`, `readable`, `allRows`) and `Tooling` (`Kit.Ref`, `Definition.*`, `context`, `obligations`, `verify`) APIs | 0 / 1 / 1 | `fixed` (this commit) |
| Build 4 | `defect` | `high` | `Transition.contract(...).emits(plainObj)` crashed deep inside Effect `SchemaAST.toType` with `TypeError: Cannot read properties of undefined (reading 'encoding')` instead of validating `Schema.isSchema(schema)` at definition time | 0 / 1 / 1 | `fixed` (this commit) |
| Build 4 | `defect` | `high` | `Tooling.Definition.*` silently accepted a definition value as its 2nd argument (`options`), silently dropping `{ implements }` passed as a 3rd argument so `AddItemContract` stayed `Unimplemented` | 0 / 1 / 1 | `fixed` (this commit) |
| Build 4 | `rough edge` | `medium` | `Compile.machine` refuses machines whose state Schema carries a root `Expr.refine` invariant (requiring a separate unrefined phase machine or non-compiled path) | 0 / 1 / 0 | `open` |
| Build 4 | `documentation gap` | `medium` | `packages/metakit/docs/entries.md` and `skills/foldkit-plus/references/metakit.md` omitted `Transition.contract`, `@doeixd/metakit/history`, `@doeixd/metakit/migration`, `@doeixd/metakit/journal`, `@doeixd/metakit/journal/visible`, and `@doeixd/metakit/tooling/verify` | 0 / 1 / 1 | `fixed` (this commit) |
| Build 1, 12 | `defect` | `medium` | `AggregatesSql.toSql` and `Sql.toUpdate` do not narrow `params` to `SqlParam<'sqlite'>` when `{ dialect: 'sqlite' }` is passed, requiring a runtime narrowing helper for `node:sqlite` | 0 / 1 / 1 | `fixed` (`b6dea55bc`) |
| Build 1 | `rough edge` | `medium` | `Text.wellFormed` (`metakit/text/wellFormed`) is not registered in `SCHEMA_CHECKS`, causing `Prove.machine` to return `ok: false` without naming the unhandled check | 0 / 1 / 0 | `open` |
| Build 1 | `documentation gap` | `medium` | `skills/foldkit-plus/references/metakit.md` and `entries.md` omit parameter orders/option shapes for `History.author`, `Journal.open`/`verify`, `Visible.enqueue`/`rebase`, `Loadables.trusted`, `Sql.toUpdate`, `Drizzle.toUpdate`, `Prove.implements`; stale `@doeixd/metakit/history/journal` JSDoc in `journal.ts` | 0 / 10 / 5 | `open` |
| Build 12 | `defect` | `high` | `Migration.machine` `Migration.keep` throws a false-positive redacted-flow error (`cannot flow redacted place "input.secretMemo" into plain target "<root>"`) when both `from` and `to` arms share an identical `Schema.Redacted` input field | 0 / 1 / 1 | `fixed` (`820527c64`) |
| Build 12 | `defect` | `high` | `Transition.insert(state.accounts, Rec.make(...))` typechecks with 0 errors but throws at definition time (`transitionLists.ts:200`: key is read from a record or path, rejecting `Rec.make`) | 0 / 1 / 1 | `fixed` (`31eb45a9f`) |
| Build 12 | `design problem` | `high` | `Machine.states` + `Machine.each` classifies the keyed list under `ChildKeys` so parent transitions cannot insert/remove rows (`'Machine.make: a child is written only by its own transitions': never`), contradicting `metakit.md:308` | 0 / 1 / 3 | `open` |
| Build 12 | `defect` | `medium` | `Journal.verify` flags a false `CheckpointStateMismatch` across a checkpoint boundary after a segment containing a `skipped.redacted` redacted-read step | 0 / 1 / 2 | `fixed` (`88df18fd1`) |
| Build 12 | `rough edge` | `low` | `Machine.each` Schema overload accepts composite `Key.by` keyed schemas while its Path overload rejects them | 0 / 1 / 1 | `open` |
| Build 2 | `defect` | `medium` | `Rec.with` loses struct schema metadata through `Expr.when` / `Opt.getOrElse`, typechecking with 0 errors then throwing `expected a struct path or record expression` at definition time | 0 / 1 / 0 | `fixed` (`28f84197c`) |
| Build 2 | `rough edge` | `medium` | `Fn` symbolic guarded call rejects `Text.schema` (`metakit/text/noNul`) with `Fn.UnstatedGuard`, forcing `.bare(...)` | 0 / 1 / 0 | `open` |
| Build 2 | `rough edge` | `medium` | `Prove.fn` returns `Unknown` for `Rec.make`/`Rec.with`-returning functions (`"rec.make(...)" is not known to be what the field takes`) | 0 / 1 / 0 | `open` |
| Build 5 | `documentation gap` | `low` | `packages/metakit/docs/bundles.md:185` says `read: null` passes without clarifying `Artifact.decodeForSchema`/`decodeExpr` default refusal (`allowUntypedReads: false`) | 0 / 1 / 0 | `open` |
| Build 6 | `defect` | `high` | `Sql.toKeyedUpdate` types its transition parameter as `Transition<State, Input, Emit>` (defaulting `Supplied = NoSupplied, Name = undefined`), rejecting every `Transition.make(...)` and `Machine` arm under `exactOptionalPropertyTypes: true` | 0 / 1 / 1 | `fixed` (`28f84197c`) |
| Build 6 | `rough edge` | `medium` | `Compile` has no lowering for `time.daysBetween` / `time.overlaps`; `packages/metakit/docs/domain-types.md:99` inaccurately says `CalendarDay.diffDays` lowers to `num.sub` | 0 / 1 / 0 | `open` |
| Build 6 | `rough edge` | `medium` | `Compile.machine` refuses `Id.make` (`metakit/id`) without naming the failing field or check | 0 / 1 / 0 | `open` |
| Build 7 | `defect` | `high` | `Kept.deltasFromObserved` (`keptDelta.ts:386,413-414`) silently drops `keyed-field` updates on composite `Key.by` lists (passes decoded tuple instead of `structured.encode` key to `ordOf`), returning `[]` and leaving kept pipelines stale | 0 / 1 / 1 | `fixed` (`ce7be63ef`) |
| Build 7 | `defect` | `high` | `Kept.join` (`keptMake.ts`) types its relation parameter as legacy `Relation<Child>` instead of `Relation<Parent, Child>`, binding `Child` to `Parent` | 0 / 1 / 1 | `fixed` (`ce7be63ef`) |
| Build 7 | `defect` | `medium` | `Kept.rescanReport` rejects `FilterOp<Row>` / `CollectionOp<Row, Out>` due to `never` contravariance | 0 / 1 / 1 | `fixed` (`ce7be63ef`) |
| Build 8 | `defect` | `medium` | `PieceArgs` in `@doeixd/metakit/operation/sql` intersects `readonly SqlPiece[]` with the tuple for `Operation.derived`, breaking named positional params in `lowering(derivedOp, { sqlite: (a, b) => ... })` | 0 / 1 / 1 | `fixed` (this commit) |
| Build 9, 10 | `defect` | `medium` | `Sql.toUpdate` lacks `NoInfer<Input>` on `input`, widening inline literal-union inputs (`{ status: 'decided' }`) and causing confusing `TS2379` errors under `exactOptionalPropertyTypes: true` | 0 / 2 / 2 | `fixed` (this commit) |
| Build 10 | `missing feature` | `medium` | W12 item 62(j) dangling-references helper not yet exported on `@doeixd/metakit/relation` | 0 / 1 / 1 | `open` |
| Build 10 | `rough edge` | `medium` | `Prove.transition` on `Sets.of(rangedInt)` downgrades refutation to `Unknown (unreplayed)` because `SMTSet` does not constrain element ranges during model replay | 0 / 1 / 0 | `open` |
| Build 13 | `defect` | `high` | `Transition.step` refuses Effect's `Schema.DateTimeUtc` as `Unreadable` while `Expr.eval` and `Transition.explain` both succeed on structs containing `Schema.DateTimeUtc` | 0 / 1 / 0 | `fixed` (this commit) |
| Build 13 | `design problem` | `high` | `Machine.states` `choose` throws `choose needs the same write targets in every alternative` when one branch stays in the current state (`with: { field }`) and another enters a different state (`to: state.Halted`) | 0 / 1 / 0 | `open` |
| Build 13 | `rough edge` | `medium` | `Expr.in` accepts plain JS object `{ a: Expr }` at compile time and throws at runtime (`a literal must be a number...`) instead of failing at compile time | 0 / 1 / 0 | `fixed` (`83be64720`) |
| Build 13 | `rough edge` | `medium` | `Pairs.commutes` returns `Unknown` on completely disjoint writes (`SetNote` vs `ReserveMargin`) when the state Schema has a root `Expr.refine` | 0 / 1 / 0 | `open` |
| Build 13 | `rough edge` | `low` | `Sql.toWhere(..., { dialect: 'sqlite' })` does not narrow `params` to `SqlParam<'sqlite'>` in some overloads; `Composite Key.by` lookups require `Arr.make(TupleSchema, [...])` wrapper | 0 / 2 / 0 | `open` |
