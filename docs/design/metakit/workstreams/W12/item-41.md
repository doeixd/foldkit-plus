# W12 item 41: A page ships what it uses, and a chunk can be cut anywhere

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 41". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Decided (row 141), then measured the same day and rewritten from the measurement: part (a) is recorded at the end of this file with (g)'s first number, and this text follows it. Built so far: MetaKit's half of (h), seventeen subpath entries, and (e)'s first two fixtures in both bundlers with their mutation spec (`13311ca00`; moved by `acc7eb023` into the `uses` table of `scripts/test/metakitBudgets.test.ts`, which builds the package itself and is where every use fixture of (e) goes).

A page that reads a few fields and runs a few operators keeps 30 to 40 kB of minified MetaKit today, in 25 to 32 modules, and eighteen bundle ceilings were raised on 2026-12-04 because three days of kernel work landed on every page. Part (a) found where those bytes come from, and it is not where this item first looked:

- **A page keeps the judge because a package it uses names the judge.** `Entity.inState` and `judgeInput` in foldkit-entity, and `Condition` in foldkit-guard, import the judge from `@doeixd/metakit/build`; a page that uses `Form.make` or `Guards` reaches them. The judge with the tables only it reads is 18.7 to 20.8 kB. Reading, evaluating or printing an expression keeps no judge: the page bundler (Rolldown) already drops an unused reader, and `expr.js` has no bytes in any measured page.
- **The shape of a namespace is the wiring that costs.** Every member of an object literal is kept when one is read, by both bundlers (`Guards`, `Condition`, `Core`, `Judge`). esbuild, which bundles Workers, also keeps a whole namespace that is read through the root barrel: `Expr.lit` from `@doeixd/metakit` is 395,551 bytes there and 15,826 in Rolldown.
- **Effect is 71 to 82% of a small use.** A page that only reads paths is 32.5 kB, of which MetaKit is 5.8 kB and Effect's `SchemaAST` family 11 kB. One transition built and stepped is 95.4 kB (28.3 kB Brotli), with 22.8 kB of `SchemaAST`, against the successor's bar of 20 kB before the first press.
- **A module one lazy chunk needs can land in the start chunk.** The cms page's start code reaches no MetaKit, and all 31 modules load first because chunks are assigned per module.

The plan has had the rule since the start (rule 14: a page that uses one operator ships one) and has held it by a byte ceiling per entry point. A ceiling per entry says how big the entry is when all of it is used; it does not say what a use costs, and it moves whenever a feature is added. So this item changes what is designed for and what is measured.

**The rules, which are rules 26 to 29 of the plan (§4.4), and the two that stay here.**

1. **Values never import readers** (rule 26). A module that defines what a program is made of imports no module that reads one. It is not today's cost on a page; it is what lets a chunk be cut at any definition, and it is cheap to hold as a test.
2. **What is known about an operator travels with the operator** (rule 27). No module a page can reach lists every operator. This is the first lever on the judge's 18.7 to 20.8 kB.
3. **Checking a definition is a reader** (rule 28). A production page does not import the walk of a definition's Schemas.
4. **A namespace is a module, never an object literal, with an entry of its own** (rule 29). Imported as Effect's modules are, and cut to the member read by every bundler tried.
5. **A step holds no Schema.** What a step needs from a Schema (which fields, which are absent how, which checks) is worked out when the definition is built and travels as plain data, so the code a page runs to step imports none of Effect's Schema modules.
6. **A budget is of a use, with the modules named, in both bundlers.** A new module in a use's closure fails the test by name, before any byte is counted.

**The parts, in the order the measurement gives them.**

- **(a) Why each module is kept.** Done; below.
- **(h) Namespaces as modules** (rule 29). In MetaKit: a subpath entry per public namespace (`@doeixd/metakit/expr`, `/path`, `/transition`, and the operator families), each a module of named exports; the root keeps `export * as` for a page that wants one import, and the guide says a Worker imports by subpath. In foldkit-guard, foldkit-form and foldkit-entity: `Guards`, `Condition`, `Core`, `Judge` and every other object literal that groups functions becomes a module, and module-level aliases such as foldkit-form's `makeNested = Core.make` go. A lint finds an exported object literal whose members are functions. This is the largest change by files touched and changes no call site that already writes `Guards.may(...)`.
- **(c) Rule 27, on the judge.** `ops/kind` and `ops/laws` stop being tables: each fact moves to its operator or to a module beside it that only its reader imports, and the judge reads a node's own descriptor, so a page that judges guards over three operators holds three operators' laws. The prover and the SQL lowerings assemble their tables where they run. No answer changes, and the reader agreement tests are the check. Then, with the consumers: whether `Entity.inState` and a form's validation need the judge or the evaluator, since a total value needs no judgement and the evaluator is 2.6 kB.
  *What the first slice measured.* The tables were about 2 kB of the judge's 18.7 to 20.8 kB, so rule 27 is not the first lever it was taken for. Of what remains: `ops/lawsForeign` and `ops/lawsSchema` (about 3.8 kB) act only under a `RewritePolicy` and stay on every page that judges; most of `ops/kind` reads Schemas, which is part (i). Decided 2026-12-04 by the coordinator: **a rewrite policy carries the reader of its claims.** A policy is a value made by the module that knows how to apply it, and the judge calls what the policy holds, so a page that passes no policy holds neither module. This is rule 27 again, for policies: what a value needs in order to be used travels with it. It changes the public type `ForeignRewritePolicy`.
  *Built (2026-12-04, first slice, `15755afec`).* A core operator's descriptor carries `properties` (all its laws, from the old `opLaws` and the checker's directions), `total` (from `ops/kind`'s two operand tables) and `partial` (the `eq.in`, `eq.among` and `null.coalesce` rewrites `laws.ts` named by id); `rewrite` and `callCannotRefuse` read the call's own descriptor, `opProperties` is gathered from `coreOps` in `opProperties.ts`, the checker's `monotone` and the fold checks read the descriptor, and the calendar range moved to `ops/calendarRange.ts` so the laws import no operator. `import-graph.test.ts` holds that the judge, partial evaluation and evaluation reach no operator module and no table of all of them (`operator-facts.mutations.ts`). Fixture `Expr.judge(Bool.and(Eq.is($.role, 'admin'), Ord.gte($.age, 18)), { role: 'admin' })` from the subpath entries, Rolldown via Vite 8.3.5, minified, bytes by source map: before 106,615 B (31,394 Brotli), MetaKit 23 modules 32,313 B (`ops/kind` 5,288, `ops/laws` 3,986, `ops/judge` 3,975, `ops/lawsForeign` 3,154, `ops/eq` 305, `ops/bool` 284, `ops/ord` 271); after 104,490 B (30,893 Brotli), the same 23 modules, 30,250 B (`ops/kind` 4,894, `ops/laws` 2,192, `ops/judge` 3,977, `ops/lawsForeign` 3,154, `ops/bool` 426, `ops/ord` 307, `ops/eq` 240). Left: `kind.ts` still names four ids for bounds (`eq.in`, `eq.among` with a literal list, `num.add`, `num.sub` bounded sums) and two that return an element (`rec.get`, `arr.at`), and `laws.ts` names `arr.at` and the three ids whose result is portable text; `ops/arity.ts` is still a table; and the larger lever is outside rule 27: `ops/lawsForeign` and `ops/lawsSchema` (3.8 kB) are kept whenever the judge is, though they act only under a `RewritePolicy`, so the policy value carrying its claim reader would drop them from a page that passes none.
- **(i) A step with no Schema.** Find each read of `SchemaAST` on the path from `Transition.step`, `Path` and `absenceShape`, and move it to where the definition is built, recording the result on the definition as plain data (the bundle's node table already holds most of it). Done with (f), which is its other half. This is the question row 37 asked, now with numbers.
- **(f) An interpreter for the operators a definition needs.** A bundle lists its required operators. `Interpreter` gains a form given implementations for a set of operators that refuses any other by name, and that steps a definition built by this build (named by its hash) without decoding it through Schema; a definition from anywhere else is decoded first, on the server or in a chunk that loads the decoder. So a loader imports the operators one Message's step needs and nothing else, and item 13's lowered step is a second, smaller form of the same thing.
- **(e) Budgets by use.** Fixtures, each a few lines importing from the published entries: read a path; evaluate one comparison; step one transition with a guard and two writes; step one transition of a machine with three; judge one guard over a partial value; define one custom operation and call it; step one definition with (f)'s interpreter. Each is built by Rolldown and by esbuild, with a ceiling and a module list for each. The per-entry ceilings stay as a coarse second net. Ceilings are set from CI's build, which reads 130 to 250 bytes above a local one, and a script lowers a ceiling to the reading when a change shrinks a use.
- **(d) Rule 28.** `Operation.define` and `derived` keep the cheap checks and lose the Schema walk, which becomes a function that tests, `Language.make`, `Conformance` and the tooling call. Designed with items 37 and 40, which reshape the same file. Of the three pages only cms keeps the validator today, so this is later than it was.
- **(b) Rule 26 as a test.** The import graph test (W3 step 11) gains the two sets, values and readers, and fails on an edge from the first to the second, with today's edges listed and removed one by one. `expr.ts` is split when its edges come up in that list, not before; (h)'s subpath entry is what its consumers needed.
- **(j) Where a shared module lands.** For an application with lazy chunks: a fixture with one lazy route that uses MetaKit and a start page that does not, a test that the start chunk holds none of it, and the chunking settings that make it so recorded in the bundling guide and applied to `examples/cms`.
- **(g) A step's own closure, as a test.** First number recorded below (counter 95.4 kB, cart 105.4 kB, both with Schema). Measured again after (i) and (f), and held as a ceiling from then on.

*Needs:* nothing for (h) in MetaKit, (e)'s fixtures and (j), which may start now. (c) and (b) need W3's import graph test. (i) and (f) are designed together and need W4's bundles, which exist; (f)'s trusted form is settled with item 38, which changes what a definition's hash is. (d) is designed with items 37 and 40. *Tier:* judgement for (c), (f), (i) and the entries of (h), each a public shape; ordinary for the rest.

*Done when:* no package of the repository exports an object literal of functions, and the lint holds it; every public namespace of MetaKit has a subpath entry, and a fixture read from it keeps the same MetaKit modules in Rolldown and esbuild (the bytes differ, since esbuild cuts less out of Effect's own modules: `Expr.lit` reads 15,794 and 25,142, `Path.of` 32,439 and 86,366, measured 2026-12-04 at `13311ca00`; the path fixture's esbuild reading is part (i)'s to bring down); no module in a use fixture's closure lists every operator, and the judge fixture's closure is attributed module by module to code it runs; the step fixtures hold no module of Effect's Schema, and (g)'s numbers are recorded before and after with their method; the interpreter of (f) steps a definition with only that definition's operators imported, and a missing one is a named refusal; every fixture of (e) has a ceiling and a module list in both bundlers, and the eighteen ceilings raised on 2026-12-04 are back at or below their earlier values or the difference is attributed to code the page runs; the start chunk of (j)'s fixture and of `examples/cms` holds no MetaKit; the import graph test holds rule 26 with an empty list of exceptions; a wrong operation definition is refused by the test function with the message it had; reader agreement, the corpus and the golden hashes are unchanged by (b), (c), (d) and (h), since no answer and no term changes; a mutation spec for each new test; the changelog says what moved.

## Part (a): why each module is kept (measured 2026-12-04)

Nothing under any `src/` was changed. Every number says how it was taken. "Experiment" means a bundle built and its output read; "inferred" means worked out from reading imports and the source map and not confirmed by a bundle of its own.

### What was found

1. **`Expr` does not keep the judge, in Rolldown.** A page that reaches only `Expr.lit` keeps three kB of MetaKit (seven modules) and no judge, no laws table and no `ops/kind`. `expr.js` has no bytes at all in any of the three measured pages. The item's premise (its opening paragraph and part (b)) that `expr.ts` exporting every reader defeats tree shaking is false for the bundler pages use, and splitting `expr.ts` would change none of the three pages. It is true for esbuild (below).
2. **The judge is kept by other packages that name it.** `foldkit-entity`'s `judgeRun` and `evaluate` (`Judge.predicate`, `settleNode`) and `foldkit-guard`'s `condition` chunk (`settleNode`, `judgeNode`, `Facts`) import `Settled`, `settleNode`, `judgeNode` and `Facts` from `@doeixd/metakit/build`. The judge, `ops/kind`, `ops/laws`, `ops/lawsForeign`, `ops/lawsSchema`, `ops/partial` and `ops/reads` follow from that.
3. **Which pages reach those names.** Chirp (through `Guards`) and the auth login page (through `Form`) reach them from the code that runs at start, by chains of statements the bundler keeps because something needs them. The cms page does not: its start code reaches no MetaKit module, and all 31 modules sit in a start chunk because lazily loaded chunks need them (a chunk-placement effect, below).
4. **Wiring, where it exists, is an object literal or a module-level statement in a consumer package, not in MetaKit.** Both bundlers keep every property of an object literal when one is read. In MetaKit itself one or two statements per page are kept that no chain needs (`writeProperties` in `ops/ways`, `amongOp` in `ops/eq`): small object literals inside modules that are kept anyway.
5. **Effect is 71 to 82% of the bytes of a small use** (below), and Effect's `SchemaAST` family is in the smallest closure measured (a page that only reads paths).
6. **esbuild does not shake a namespace reached through the root `index.js`; Rolldown does.** This decides part (b).

### Method (to rerun)

- Commit measured: `c124045a1c34722a959ae6e3c6b870f5261204f5` with a dirty tree that changes nothing under `packages/*/src` (`git status` shows only blog assets and untracked scratch folders); `isStale` from `scripts/bundle-report.mjs` reports `dist` of `metakit`, `entity`, `guard`, `form`, `remote`, `cms`, `surface` and `mixins-ui` fresh. Node 26.5.0. Vite 8.3.5 with Rolldown 1.2.14 (the page bundler; resolved from `examples/chirp`); esbuild 0.28.2 (resolved from `examples/cloudflare`; `scripts/bundle-report.mjs` `measureWorker` uses it for Workers). Effect 4.1.4. `@doeixd/metakit` has `"sideEffects": false`; Effect lists only its JIT `enable` file.
- The three pages are the ones of P21, by the figures in its Brotli totals: `examples/chirp`, `examples/foldkit/auth`, `examples/cms`. Each was built with `buildClient` of `scripts/bundle-report.mjs` (workspace `dist`, branding plugin removed, build id pinned), and its own report for chirp reads 38.5 kB of MetaKit; the scratch measurement (source-map attribution of the same build) reads 38,445, 29,464 and 40,308 bytes minified for chirp, auth and cms, in 32, 25 and 31 modules. Only chunks the entry loads statically (the manifest's `imports`) are counted, as the script does.
- Scratch files are in `packages/metakit/.r141/` (not committed): `pages.mjs` builds a page, reads each chunk's source map and records, per source file, the bytes and the original lines that survive; `chains.mjs` parses each `dist` module (meriyah 6.1.4), takes the page's surviving source as roots, and follows identifier references through imports, re-exports and namespace members to find which surviving statements need which; run it with `STRICT=1` to read an object literal's properties one by one when the user reads them as `x.prop`; `exp.mjs` bundles a scratch entry with Vite the way a page is bundled and lists the modules that survive; `run1.mjs` to `run20.mjs`, `scan.mjs` and `calls.mjs` are the experiments below. `node pages.mjs <example dir>` then `node chains.mjs <example_dir_with_underscores>`.
- Three flags per MetaKit module. **U**: reached from the page's start code by statements that are needed. **L**: reached from code in chunks loaded later. **W**: reached from a surviving statement that nothing in U or L needs (a module-level call or assignment, or an analysis gap). U is static reachability, not proof that the call happens when the page runs. The analysis is inferred, with the weak points listed at the end.

### The judge: experiments

All are Rolldown builds (minify, `target: es2022`) from a scratch entry; module names are MetaKit's; sizes are minified bytes of the whole bundle.

| Entry (scratch) | Bytes | Brotli | MetaKit modules kept | Judge? |
| --- | --- | --- | --- | --- |
| `Path.of().segments` from `@doeixd/metakit` | 32,465 | 10,507 | 7 (5,822 B): `path`, `nodeKey`, `absenceShape`, `plain`, `nodeTree`, `pathRoot`, `nodeOps` | no |
| `Expr.lit(1)` from the root | 15,826 | 5,377 | 7 (3,175 B): `nodeKey`, `ops/core`, `plain`, `nodeTree`, `nodeOps`, `path`, `expr` (13 B) | no |
| the same through `import * as Expr` or `import { lit }` of `dist/expr.js` | 15,826 | 5,377 | the same 7 | no |
| `Expr.show` | 10,798 | 3,873 | 3: `exprShow`, `nodeTree`, `path` | no |
| `Expr.eval` | 19,165 | 6,361 | 7, led by `ops/eval` 2,603 | no |
| `Expr.judge` | 100,402 | 29,672 | 19, led by `ops/kind` 5,288, `ops/laws` 3,986, `ops/judge` 3,977, `ops/lawsForeign` 3,154 | yes |
| `console.log(Expr)` (the namespace escapes) | 129,910 | 37,568 | 38 | yes |
| `evalNode` from `@doeixd/metakit/build` | 19,102 | 6,346 | 6 (5,402 B), though `build.js` imports `judgeNode` | no |
| `wrap` from `@doeixd/metakit/build` | 14,924 | 5,110 | 6 | no |
| `Entity.define` from foldkit-entity's `dist/index.js` | 72,965 | 21,900 | 0 | no |
| `Entity.inState` | 132,745 | 39,388 | 24 (29,149 B) | yes, with laws and kind |
| `Form.make` (foldkit-form) | 252,995 | 74,563 | 25 (29,405 B) | yes |
| `Guards.declare` / `Guards.may` (foldkit-guard) | 194,710 / 194,706 | 56,320 / 56,321 | 26 (31,684 B) | yes |
| `Remote.select`, `Remote.clientLayer`, `Remote.patch`, and the whole `Remote` object | 113,192 to 274,139 | 27,098 to 78,734 | 0 | no |

So reading, evaluating or showing an expression keeps no judge. A page keeps the judge when something it reaches calls `Entity.inState` (foldkit-form and foldkit-guard do, on the paths the pages use) or uses `Guards`. No `Remote` member alone reaches any MetaKit module; foldkit-remote reaches the judge only through foldkit-entity.

**Chain, in words, for the judge in each page** (first of the shortest found; `{n}` marks an object literal of n members):

- Chirp: `src/guard.ts` reads `Guards.declare`, `Guards.attach`, `Guards.may` of foldkit-guard's `Guards` object `{4}`, which holds `Condition` `{11}` of the `condition` chunk, which names `Settled`, `settleNode`, `judgeNode` and `Facts` from `@doeixd/metakit/build`.
- Auth: `login.ts` reads `Form.make` and other members of foldkit-form's `Form`, whose `Core` `{4}` reaches `Entity.judgeInput` and `Entity.inState` of foldkit-entity, then `evaluate.truthOver`, `judgeRun.run` and `Settled`. A second chain, kept by wiring, starts at `makeNested = Core.make;`, a module-level assignment in `form/dist/index.js`.
- Cms: no chain from start code. The judge sits in the start chunk because lazily loaded code needs it: the lazy chunk of `entity`'s `enumerate.steps` calls `Judge.predicate` `{3}`, `judgeRun.run` and `Settled`.

### Use or wiring, by page

Counts are of MetaKit modules and their minified bytes. "Links" are the distinct import or reference steps in the first chain recorded for each module, classed by what the step is.

| Page | Modules kept | U | only L | also W | Links | statement (a call or read of a needed binding) | re-export or barrel | object literal of 3+ members |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| chirp | 32 (38,445 B) | 31 (38,362 B) | 1 (83 B, `pathRoot`, named by a lazy chunk's `sqlLowering`) | 29 | 125 | 75 | 36 | 14 |
| auth login | 25 (29,464 B) | 25 | 0 | 25 | 80 | 54 | 20 | 6 |
| cms | 31 (40,308 B) | 0 | 31 (40,308 B) | 9 (7,450 B) | 97 | 63 | 25 | 9 |

Reading the columns. A **statement** link is a use. A **re-export or barrel** link is wiring in the item's sense (`build.js`, `index.js`, `ops/num.js` re-exporting) but costs nothing: every barrel in these chains was shaken by Rolldown to the names read (experiments above; `evalNode` through `build.js` keeps no judge). An **object literal** link is the one wiring that costs: both bundlers keep every property of an object literal when one is read, and a class with statics, an immediately invoked function and a call that builds the object do the same, with or without `/*#__PURE__*/` on the call (experiment, Rolldown and esbuild: `export const O = { lit, judge }`, one `O.lit` read, judge kept, 101,706 B Rolldown and 364,998 B esbuild). The page-side holders in the chains are `Guards`, `Condition`, `Core`, `Judge`, `Selection`, `Write` `{13}` and, inside MetaKit, `ops/eq`, `ops/arith`, `ops/str`, `ops/bool`, `ops/null` (each a set of operator descriptors) and `schemaNumericChecks.NUMERIC_CHECKS` `{7}`.

No MetaKit module was kept by wiring alone in any page (no module with W and without U or L). That finding is weaker than the others, since W is made of statements the analysis could not tie to a root: 29 of chirp's modules, all of auth's and 9 of cms's are also reached from such statements, which makes them kept twice over. The one W root named is `makeNested = Core.make;`. Run with property-level reading (`STRICT=1`), the module sets above do not change; the number of kept statements outside MetaKit that nothing reads rises (chirp 55 to 162, auth 31 to 122, cms 8 to 42), which is the cost of object literals in foldkit-entity, foldkit-guard, foldkit-form and foldkit-remote and is not MetaKit's.

**The operation validator (cms only).** `operationDefine` 2,633 B, `operationSchema` 4,353, `schemaNumericChecks` 963, `absence` 378 and `intCheck` 25 (8,352 B together) are kept in cms by foldkit-entity's `operator` function (in `expr/operator.js`), which calls `Operation.define`. In the built cms bundle the symbol `operator` is exported from the start chunk `transport-*.js` and imported only by the lazy chunks `pageDomain` and `studioApp`: `pageDomain` makes the module-level call `Expr.operator('cms.published', …)` that foldkit-cms makes. It sits in the start chunk because the same module also holds `makeOperator`, which `text.js` and `arithmetic.js` use at start. Chirp keeps none of these five (no `operator()` call). So what P21 found for the third page is true, but the cause is chunk placement by module, not the page's start code.

### Each module, by page

U, L, W as defined above (strict reading). "Named by" is the last step before the MetaKit statement. Bytes are minified, by source map.

**Chirp** (32 modules, 38,445 B)

| Module | Bytes | U L W | Named by |
| --- | --- | --- | --- |
| `ops/kind` | 5,344 | 1 1 1 | `ops/judge.judge` for `kindOf`; `condition` chunk for `Facts` |
| `ops/judge` | 4,036 | 1 1 1 | `Condition` `{11}` names `Settled` |
| `ops/laws` | 3,994 | 1 1 1 | `ops/judge.judge` names `nullBesideUnrefused` |
| `ops/lawsForeign` | 3,169 | 1 1 1 | `ops/laws` re-exports `rewriteForeign`, named by `judge` |
| `path` | 3,020 | 1 1 1 | `ops/core.wrap` names `ExprTypeId` |
| `nodeOps` | 2,992 | 1 1 1 | `node` re-exports `illTyped` |
| `ops/eval` | 2,645 | 1 1 1 | `judge` names `applyForeign` |
| `ops/integerTerm` | 1,885 | 1 1 0 | `facts` re-exports `fractionBesideInteger` |
| `nodeKey` | 1,626 | 1 1 1 | `ops/core.exprProto` names `key` |
| `ops/partial` | 1,430 | 1 1 1 | `judge` names `lookupRead` |
| `ops/core` | 1,275 | 1 1 1 | `entity` `context.viewer` names `wrap` |
| `absenceShape` | 878 | 1 1 1 | `ops/kind.present` names `optionInner` |
| `nodeTree` | 745 | 1 1 1 | `node` re-exports `Lit` |
| `ops/arith` | 737 | 1 1 1 | `ops/num` re-exports `addOp` `{5}` |
| `ops/lawsSchema` | 694 | 1 1 1 | `laws.rewrite` names `flatChecks` |
| `ops/eq` | 673 | 1 1 1 | `entity` `expr/logic.eqCall` names `equalsOp` `{5}` |
| `nodePaths` | 475 | 1 1 0 | `node` re-exports `substitutePaths` |
| `ops/bool` | 461 | 1 1 1 | `condition.nodeOf` names `andOp` `{4}` |
| `ops/str` | 434 | 1 1 1 | `entity` `expr/operand.folded` names `lowerAsciiOp` `{5}` |
| `ops/ways` | 338 | 1 0 1 | `remote` `replay.replayed` names `setWrites` |
| `verdict` | 292 | 1 1 1 | `guard` `may.can` names `isTrue` |
| `ops/reads` | 264 | 1 1 1 | `judge` names `readsOfRows` |
| `domain/text` | 215 | 1 1 1 | `entity` `expr/operand.nulFree` names `schema` |
| `pathSegments` | 169 | 1 1 1 | `remote` `impact.pathsMatch` names `meets` |
| `ops/format` | 146 | 1 1 1 | `eval.matchArm` names `formatValue` |
| `ops/nonFinite` | 119 | 1 1 1 | `ops/arith.addOp` names `notFinite` |
| `plain` | 112 | 1 1 1 | `eval.applyForeign` names `isPlainObject` |
| `ops/null` | 85 | 1 1 1 | `entity` `expr/logic.isNotNull` names `isNullOp` `{4}` |
| `pathRoot` | 83 | 0 1 0 | lazy `sqlLowering.defaultRowPrefix` names `path.of` |
| `operationImplementations` | 65 | 1 0 1 | `remote` `replay.replayed` names `implement` |
| `ops/time` | 24 | 1 1 1 | `laws.rewrite` names `EARLIEST_DAY` |
| `domain/annotation` | 20 | 1 1 1 | `domain/text.schema` names `DOMAIN_ANNOTATION_KEY` |

**Auth login page** (25 modules, 29,464 B; every module U and W, none L). The judge closure is the same as chirp's with these sizes: `ops/kind` 5,324, `ops/judge` 3,819, `ops/laws` 3,991, `ops/lawsForeign` 3,160, `ops/eval` 2,013, `ops/partial` 1,423, `ops/lawsSchema` 692, `ops/reads` 263, `ops/format` 145. Named by `entity` `judgeRun.run` for `Settled`, `settleNode`, and by `evaluate.truthOver` for the rest. The others: `nodeOps` 2,986 (`ops/bool.notOp` `{4}` names `illTyped`), `nodeKey` 1,624 (`ops/core.exprProto`), `ops/eq` 670 (`entity` `expr/logic.eqCall`), `ops/arith` 628 and `nodeTree` 400 and `ops/bool` 461 and `ops/str` 433 and `ops/null` 85 (entity's operator sets and `Expr` members), `ops/core` 358 (`entity` `expr/operand.exprOf` names `wrap`), `absenceShape` 307 (`ops/kind.present`), `domain/text` 214 and `domain/annotation` 20 (`entity` `expr/operand.nulFree`), `path` 134 (`ops/core.wrap` names `ExprTypeId`), `ops/nonFinite` 119, `plain` 112, `verdict` 83 (`judgeRun.reasonOf` names `match`). No `expr`, `operationDefine`, `operationSchema`, `machine`, `can` or `graph` module is kept. The shortest import path in the module graph, through `mixins-ui` `sheet` and MetaKit's `machine`, is not a keeper: `machine` has no bytes in the page.

**Cms** (31 modules, 40,308 B; none U, all L, 9 also W). Named, all from lazy chunks: the judge closure by `entity` `enumerate.steps` (`Judge.predicate`, `judgeRun.run`): `ops/kind` 5,302, `ops/laws` 3,988, `ops/judge` 3,788, `ops/lawsForeign` 3,173 (by `remote` `replay.replayed` naming `RewritePolicy` `{5}`), `ops/partial` 1,421, `ops/lawsSchema` 689, `ops/reads` 263, `ops/format` 145, `absenceShape` 876, `verdict` 203; `ops/eval` 2,632 (by `entity` `write.Write` `{13}` naming `evalNode`); `nodeOps` 2,983, `nodeKey` 1,622, `nodeTree` 424, `ops/core` 1,270, `path` 134, `plain` 112, `domain/text` 214, `domain/annotation` 20 (also W); `ops/eq` 671 (also W), `ops/arith` 628, `ops/str` 567, `ops/bool` 461, `ops/nonFinite` 119, `ops/null` 85; `pathSegments` 166 (`remote` `impact.pathsMatch`, from `layers.pendingPlaced`); the operation validator group described above (8,352 B): `operationSchema` 4,353, `operationDefine` 2,633, `schemaNumericChecks` 963, `absence` 378, `intCheck` 25.

### Effect's modules in the smallest closure

Rolldown, minified bytes by source map, entry `Path.of().segments` (a page that only reads paths): 32,465 B in all; Effect 29 modules, 26,584 B (82%); MetaKit 7 modules, 5,822 B. The largest Effect modules: `SchemaAST` 9,896, `internal/core` 4,258, `Equal` 2,185, `Formatter` 1,795, `Hash` 1,619, `internal/effect` 1,137, `internal/option` 783, `Function` 760, `internal/equal` 757, `Pipeable` 621, `SchemaIssue` 447, `SchemaTransformation` 369. Effect's Schema family is in it: `SchemaAST` 9,896, `SchemaIssue` 447, `SchemaTransformation` 369, `internal/schema/parser` 109, `SchemaGetter` 101, `internal/schema/cause` 97, `internal/schema/annotations` 16: 11,035 B in all. The 70 kB `Schema.js` module is not in it (the reads of Schema here are of `SchemaAST` types and guards in `path` and `absenceShape`, inferred from which modules survive). `Expr.lit` alone: 15,826 B, Effect 16 modules 12,596 B (80%), no Schema module. `evalNode` alone: 19,102 B, Effect 13,646 B (71%), no Schema module. The counter step of part (g), below, holds the Schema family at 27 kB. Row 37's 24.3 kB of Schema is of the same order as the family measured here and in the counter (`SchemaAST` alone is 22.8 kB there).

In one experiment a scratch module whose only use of `Schema` was a `/* @__PURE__ */ Schema.Struct({ Schema.String })` that Rolldown dropped still left the bundle at 69,977 B, Effect's Schema modules among them, where the same module with a plain `Symbol` call left 59 B (inferred: Rolldown keeps what an argument such as `Schema.String` reads even when the call around it goes; not isolated further). This is one more reason the validator walk of rule 28 should leave the page's modules (inferred from one experiment; not isolated further).

### Module-level calls without a pure annotation

Scanned: every module of `packages/metakit/dist` (242 files, one per source module), by parsing and finding calls and `new` evaluated at module level (not inside a function body) with no `/*#__PURE__*/` or `/* @__PURE__ */` before them. 520 calls, outer and nested, in 79 modules (a call inside the arguments of another is counted too, so the number of statements is lower). By kind: calls of a local function 238 (24 files); `Schema.*` constructors 140 (12 files); `Data.TaggedError` and `Schema.TaggedError` 29 (13 files); `Function.dual` and `Option.*` 23 (9); `Symbol(...)` and `Symbol.for(...)` 16 (9); `Data.taggedEnum()` 16 (13); `Node.*`, `Path.*` constructor calls 14 (12); `Context`, `Layer`, `Effect` calls 14 (5); `BigInt`, `String`, `Math` 12 (10); `Object.freeze`, `keys`, `fromEntries` 7 (3); `new X()` 6 (6); immediately invoked functions 4 (3); `Record.map` 1. The full list with file and line is in `.r141/out/module-level-calls.json`.

Which of these the bundler treats as possibly having an effect (a statement whose result is unused is kept), by experiment with an unused `export const Unused = <call>` in a module whose other export is used, `sideEffects` set and unset (same result both ways). Dropped by Rolldown and kept by esbuild are marked.

| Call (result unused) | Rolldown | esbuild |
| --- | --- | --- |
| `Data.taggedEnum()`, `Data.TaggedError("x")` | kept | kept |
| `Schema.Struct({...})`, `Schema.makeFilter(fn)` | kept | kept |
| `Schema.Struct` with `/* @__PURE__ */` | dropped (its `Schema` import stays) | kept |
| `Context.Service()("x")`, `Record.map(obj, fn)` | kept | kept |
| `Object.freeze({...})` | kept | kept |
| a local helper whose body calls a global function | kept | kept |
| a local helper whose body only builds an object | dropped | kept |
| `Function.dual(2, fn)` | dropped | kept |
| `Object.keys(obj)` | dropped | kept |
| `Symbol("x")`, `Symbol.for("x")`, `new Set([...])`, `new WeakMap()` | dropped | dropped |
| `BigInt(Number.MAX_SAFE_INTEGER)` | dropped | dropped |
| `Option.none()` | dropped | dropped |

In the three pages' kept MetaKit modules 44 to 46 such calls were found per page; 26 to 32 survive and are the declarations of used names (`Data.taggedEnum()` in `nodeTree` lines 6 and 9, `verdict` line 21, `ops/judge` line 151, `ops/lawsForeign` line 80; `Data.TaggedError("Refusal")` in `nodeOps` line 20; `Schema.String.check(Schema.makeFilter(...))` in `domain/text` line 12; `kleene(...)` in `ops/bool`; `nul(...)`, `textual(...)` in `ops/str`; `notFinite(...)`, `arithmetic(...)` in `ops/arith`), and 14 to 18 were dropped (the `nul`/`textual` operators of `str.len`, `str.endsWith`, `str.contains`, `str.upperAscii`, `str.concat`, `str.trim`; `num.mul`, `num.neg`; two `Symbol` calls). No module in these pages was kept by such a call alone. For a page that uses a module of MetaKit for one export, the calls that stay are those of `Data`, `Schema`, `Context`, `Layer`, `Effect.*`, `Record.map`, `Object.freeze` and calls of a local function that calls out: so a `Schema.Struct(...)` at the top of a module such as `bundle.js` (44 calls), `artifactSchema.js` (29), `writeChecks.js` (12), `prove/evidence.js` (6), `sqlStoredCompile.js` (7), `toolingDefinitions.js` (6), `conformanceSamples.js` (128) is kept whenever the module is, and brings `SchemaAST` and its neighbours with it. The `/*#__PURE__*/` fix works in Rolldown for `Schema.*` and does not in esbuild.

### Does a bundler drop an unused reader from a namespace? (point 6)

`Expr` is built from source as `export * as Expr from './expr.js'` in `src/index.ts`; tsdown's unbundled output writes it as `import * as Expr from "./expr.js"` and `export { Expr, ... }` in `dist/index.js`. `expr.js` is one module of named exports: it declares the constructors and readers itself and re-exports `match`, `matchOrElse`, `matchTags`, `matchTagsExhaustive` from `exprMatch`, `refine`, `refinementsOf`, `rulesOf`, `rulesOfExact` from `exprRules`, `show` from `exprShow`, and `RewritePolicy` from `ops/laws`. So it is a namespace that re-exports from several modules, which is the case asked about.

- **Rolldown 1.2.14 (Vite 8.3.5): shaken to the member read.** `Expr.lit` keeps 7 modules (3,175 B); `Expr.show` keeps `exprShow` and nothing of `exprRules` or `exprMatch`; `Expr.eval` keeps `ops/eval` and not the judge; `Expr.judge` keeps the judge. Only a use of the whole namespace (`console.log(Expr)`) keeps all 38 modules. The public names can stay for any consumer bundled by Rolldown.
- **esbuild 0.28.2: not shaken.** `import { Expr } from '@doeixd/metakit'` then `Expr.lit(1)` bundles 395,551 B (Effect 335 kB of it) where Rolldown bundles 15,826 B. The same happens with a one-line barrel `export * as Expr from "…/expr.js"` and with `import * as Expr …; export { Expr }`. esbuild writes the namespace object with a getter for every export (`expr_exports`) when the namespace is imported by name from a barrel. It does shake `import * as E from "…/expr.js"` read as `E.lit`, `import { lit } from "…/expr.js"` (25,142 B, judge absent), and a barrel of `export { lit } from` or `export *`. Through the root, even `Bool.not` carries the `bool_exports` object (`ops/bool` 616 B); the cost is small for the small namespaces and large for `Expr`. Every Worker (foldkit-cloudflare through Wrangler) that reads one `Expr` member from the root takes all of `Expr` and Effect's Schema with it.

So part (b)'s condition ("the public names stay if a namespace that re-exports from several modules is shaken by the bundlers in use") is met for Rolldown and not met for esbuild. A subpath entry `@doeixd/metakit/expr` of named exports, imported as `{ lit }` or `import * as Expr`, is shaken by both; the root's `Expr` is not shaken by esbuild whatever `expr.ts` looks like inside. Splitting `expr.ts` does not help an esbuild consumer who imports `Expr` from the root.

### Part (g), first number: one transition's step, with what exists

The sketch's API (`Machine.make` with a `transitions` builder, `set`, `Dom.mount`) does not exist. What was measured is **the nearest thing that does: one transition built with `Transition.make` and run once with `Transition.step`, in one scratch entry bundled by Rolldown.** The entry holds the definition and the step, not a chunk with the definition lifted out, so it is an upper bound on a lowered chunk and a fair weight for the interpreter path (row 37's second way). The state and input Schemas the transition needs are in it.

| Entry | Bytes | Brotli (node zlib, quality 11, whole chunk) | MetaKit modules | Effect modules | Effect's Schema family |
| --- | --- | --- | --- | --- | --- |
| Counter: `Schema.Struct({ count: Schema.Int })`, `Transition.make` with `set(state.count, Num.add(state.count, 1))`, `Transition.step` | 95,425 | 28,343 | 20 (22,660 B) | 56 (72,594 B) | yes: `SchemaAST` 22,834, `SchemaIssue` 1,551, `SchemaParser` 1,514, `SchemaTransformation` 390, `SchemaGetter` 187, `Schema` 690 |
| Cart `AddItem` shape: guard `Eq.is(state.checkout.step, 'idle')`, `Transition.insert(state.items, input)`, one `Schema.Int.check(isBetween)` field | 105,403 | 31,264 | 27 (29,837 B) | 57 (75,225 B) | yes: `SchemaAST` 23,062, `Schema` 2,561, `SchemaIssue` 1,562, `SchemaParser` 1,514 |
| The real `examples/metakit/src/cart/index.ts`, importing its `AddItem` and stepping it | 135,714 | 39,603 | 53 (52,628 B), including `machine` 1,986, `aggregates` 2,654, `transitionLift` 1,672, `domain/orderedEnum` 1,207 | 59 (79,419 B) | yes |

MetaKit modules of the counter: `path` 4,164, `transitionRun` 3,540, `ops/eval` 2,628, `nodeOps` 2,194, `nodeKey` 1,627, `transition` 1,506, `variantWrite` 1,405, `ops/core` 1,306, `nodeTree` 1,005, `absenceShape` 878, `transitionShape` 746, `ops/arith` 516, `ops/kind` 492, `ops/format` 145, `pathSegments` 139, `ops/nonFinite` 122, `plain` 112, `pathRoot` 80, `absent` 32, `ops/num` 23. No judge, no laws table. Effect is 76% of the counter's bytes. The resume bar is 20 kB of script before the first press; this path reads 95.4 kB (28.3 kB Brotli) and holds Effect's Schema, so it misses the bar by a factor of about four and cannot meet it by moving MetaKit's own modules alone (MetaKit is 22.7 kB of it). The third row shows what a module-level `Machine.compose` and the example's other definitions add when the chunk imports the example module as written (a step of one transition drags `machine`, `aggregates` and the rest): the definition must be lifted out of a module that builds a machine, which item 13's lowering or (f)'s interpreter form has to do. The second number the item asks for (a lowered step with plain tests, row 37) cannot be measured yet; nothing builds one.

### What this changes in the item and the decision

The item above was rewritten from these findings on 2026-12-04; "the item" below is its first wording, kept in git at `3522acc83`.

- **Contradicts the item's premise.** "Reaching `Expr` adds the judge and the laws table, about 10 kB, whether or not the page judges anything" (opening paragraph) and "whether that alone defeats tree shaking, or a value reaches the judge some other way" (part (a)): the second. The judge arrives by `@doeixd/metakit/build` names read in foldkit-entity and foldkit-guard. Part (b), as written, saves nothing on these three pages; the saving it promised (judge, laws and kind, about 10 kB) is `ops/judge`, `ops/laws` and `ops/kind` at 13.3 kB in chirp and 13.1 kB in auth, and 18.7 to 20.8 kB with the modules only they reach (`lawsForeign`, `lawsSchema`, `partial`, `reads`, and in chirp `integerTerm`: chirp 20,816 B, auth 18,672 B). It is reachable only by changing what the consumers reach (rule 27 for `laws` and `kind`; foldkit-entity's `inState` and `judgeInput`, foldkit-form's `Core`, foldkit-guard's `Condition`), or by making the judge's own closure smaller.
- **Contradicts "defining an operation adds the validator ... about 5 kB".** True for cms, but the keeper is a lazy chunk, not the page's start code (above); chirp and auth keep none of it. Rule 28 still applies, and its gain on a page depends on whether the page's chunks call `operator()`.
- **Decision 141, "Would change it".** (1) "The judge is kept for a use and not by wiring": met for chirp and the auth login page, in the sense that a chain of needed statements reaches it from start code, so the edge from the consumers to the judge is a use to be made smaller, not removed, as the decision says. It is not met for cms (lazy placement) and it is overdetermined in auth (a second, wiring chain: `makeNested = Core.make;`). (2) "A bundler in use that cannot drop an unused reader even with the modules split": met for esbuild (Workers) as described; not met for Rolldown (pages). (3) "Effect's own modules are most of a small use's bytes": met (71 to 82% in three small uses). By the decision's own text the page-side closure's use of `Schema` at run time becomes the next question and goes to row 37.
- **Rule 26 stands as a design rule** (values should not import readers) and `expr.ts` still imports every reader, but the measurements give no reason to split it for Rolldown pages. For esbuild consumers a subpath of named exports is the change that matters, and it does not need `expr.ts` split.
- **Not measured.** Rollup and webpack; foldkit-* packages' own `sideEffects` fields; any run of the pages (U is static reachability); the lowered step of (g); other pages than the three.

### Weak points of the analysis (inferred)

- `chains.mjs` takes a statement to survive if any of its lines is mapped in the output's source map, and a reference to be an identifier in the statement; it does not model shadowed names, getters, `export default` of other shapes or a side-effect call it cannot name as a root. It follows `x.a.b` member chains two levels. The number of statements it takes as needed but finds dropped is 1 to 8 modules' worth per page ("live but not surviving" in its output), so U is slightly generous.
- Roots for the page are the surviving source lines of the page's own modules and of chunk files the build placed outside a package's `dist/*.js` (`guard`'s `condition-*.mjs` and `me-*.mjs` were first mistaken for page code and fixed). The cms result (U empty) is cross-checked by experiment (no `Remote` member reaches MetaKit) and by the built bundle (`operator` imported only by lazy chunks), but not by removing the lazy chunks and rebuilding.
- The page-side flag U for chirp and auth is what a bundler needs, not what runs: `Form.make` reaches `judgeInput` by a static call chain; whether a login page ever calls it was not run.
