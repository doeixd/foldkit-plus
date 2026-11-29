# MetaKit: the plan

**Status:** Written 2026-11-28 from the source at `3694c771f`, every MetaKit design note in `docs/design/`, every open and closed MetaKit issue, and two independent code reviews. Nothing in this plan has been executed; §6 says, per defect, whether it was confirmed by reading the code or still needs a probe.

**Where MetaKit sits:** [`docs/direction.md`](../direction.md). MetaKit is stage 1 of three: MetaKit, then a successor to Foldkit and Effect UI built on it, then Foldkit Plus rebuilt on that successor.

**This file is the map.** Step-level detail for the portable contract and the Reffect adapter is in [`598-612-metakit-reffect-adapter-PLAN.md`](./598-612-metakit-reffect-adapter-PLAN.md). The older plans (`metakit-unification-PLAN.md`, `metakit-phases-2-6-PLAN.md`, `metakit-next-slice-PLAN.md`, `metakit-fn-PLAN.md`) are history: §3 says what they decided and what they left behind. Where an older plan and this one disagree, this one is the current intent.

---

## 0. How to use this plan

- **To pick work:** read §7 (order) and take the first workstream whose "needs" are met.
- **To do a step:** read §4 (the rules), then the workstream in §8, then the defect entries in §6 it names.
- **To fix a defect in §6:** write the failing test first, from the entry's input. If the test passes, the defect is not real: say so in the ledger and stop. Then make the smallest fix, add a mutation that the test kills, add the changelog line, and file or update the GitHub issue (a defect in our package is an issue, per `CLAUDE.md`).
- **To add anything new** (an operator, a node kind, an export, an entry point): it must pass §4.3 first.
- **Who does the work:** §8.0. Implementation is delegated to the `agy` and `codex` command-line agents; the coordinating session writes briefs, verifies and reviews.
- **The plan ends with a full audit** (W10) before anything is released.
- Every rule of the repository's `CLAUDE.md` applies. The traps files to read before touching MetaKit: `traps-types.md`, `traps-effect-4.md`, `traps-tests-general.md`, `traps-tests-mutation.md`, `traps-data-and-sql.md`, `traps-bundling-and-builds.md`, `traps-claims.md`.

---

## 1. What MetaKit is for

A rule written as a JavaScript closure can only be run. To use it in a database constraint, a form, an agent's tool list or a proof, someone rewrites it, and the copies drift. MetaKit keeps a rule as data: an expression tree over Effect Schema, and a state change as a guard plus writes. One declaration is then read by many consumers.

The issues describe four end states. They are layered, and each rests on the one before:

1. **One rule, many readers.** Evaluation, partial evaluation, SQL, an interval checker, a solver, forms, JSON Schema. Each reader gives the reference evaluator's answer or refuses by name. (`#598`, `#645`, `packages/metakit/docs/why-metakit.md`.)
2. **A toolkit for small typed languages.** A language author states the terms, the operations, what they mean and what is known about them, and inherits evaluation, analysis and tooling. (`#647`, `#649`.)
3. **A portable semantic contract.** A definition can leave the process as versioned data, be fingerprinted, and be run by another implementation (SQL, native Rust through Reffect) to the extent that target's semantics justify. A definition is named by a hash of its content, so a rename costs nothing, an unchanged definition is never re-proved or recompiled, and a change marks exactly what depends on it (§5.1). (`#579`, `#645`, `#649` §8.)
4. **The base of a successor to Foldkit and Effect UI**, with its own runtime: transitions, machines, dependency graphs, incremental maintenance and resumable rendering built on the single-step core. This is the project's stage 2, and Foldkit Plus is then rebuilt on it (`docs/direction.md`; `#612`, `#635`, `#637`, `#643`).

The issues pull in two directions on what MetaKit is: "a tiny, decidable calculus, not a general-purpose language workbench" (`#597`, `#598`, 2026-11-20) and "an elegant, general toolkit for crafting TypeScript DSLs" (`#647`, `#649`, 2026-11-27). This plan resolves it by layering, not by choosing:

- **The kernel is the calculus.** Small, closed, decidable, and what every reader implements. It is four primitives over Effect Schema: a path, an expression, a transition and a verdict (§5.0).
- **Everything else is built from the kernel's public API**, the same API a third-party author gets (`#649` §9): MetaKit's own standard library, its readers and its targets included. If a piece needs a private hook, the kernel's API is missing something; fix that instead (rule 23). This is the simplification the maintainer asked for (2026-11-28: "simplify and make the metakit implementation build on this elegant base"). It is not true of the code today (§5.0, "Where the code is larger than the base"), and W3 steps B1–B5 make it true and keep it true by a test.
- **Success is measured at the bottom**: "the simplest MetaKit language is genuinely simple" (`#649`). Today it takes five imports and nine statements (§6, T-ceremony), and some of those lines exist only because the API demands them.

What MetaKit is not, and stays not: a general programming language (no user function bodies with recursion, loops, I/O, randomness or a clock inside an operation), an effect runtime (Effect owns time, concurrency and I/O), a compiler you must run, or a global registry.

---

## 2. Where it stands

### 2.1 The package

`packages/metakit`, version 0.1.0, first committed 2026-11-20, about 217 commits, 31,448 lines of source, 167 test files (87 tests, 20 type tests, 59 mutation specs), 29 entry points, no runtime dependencies. Peers: `effect ^4.1.0`, and optionally `drizzle-orm` and `z3-solver`. PR `#610` merged it to `main` on 2026-11-28.

Sixteen workspace packages depend on it. What they import shows what is load-bearing:

| Used widely | Used by a few | Used by nothing outside MetaKit's own tests |
|---|---|---|
| `metakit` (68 files), `/build` (18), `/machine` (13), `/graph/match` (10), `/operation` (8), `/store` (5) | `/domain`, `/inspect`, `/graph`, `/aggregates`, `/graph/prune`, `/graph/readiness`, `/policy`, `/pairs`, `/temporal`, `/sql`, `/conformance`; and through examples only: `/language`, `/prove`, `/relation`, `/drizzle`, `/operation/sql` | `/artifact`, `/fn`, `/interpreter`, `/syntax`, `/tooling`, `/store/check`, `/aggregates/sql` |

The right-hand column is the whole of the newest layer (`#645`–`#648`). It has tests and reviews but no consumer yet. That is expected for work a week old, and it is the reason W5 (two real languages) and W4 (bundles, corpus) come before more surface.

### 2.2 What is true today that the documents get wrong

- **CI is red.** On `main` the run for the `#610` merge failed in `examples/site/e2e/components.e2e.ts` (a timeout). On `ui-polish` the latest run failed `examples/cloudflare/test/media.test.ts` (500 where 403 was expected); the two before failed a Worker bundle ceiling and a typecheck. None is in MetaKit's own tests.
- **The package cannot be published under its name.** `metakit` on npm is another project's package. The working name is `@doeixd/metakit` (§9.2), which is free.
- **The operator count is stated four ways.** There are 50 core operators (`CoreOpId`, `ops/table.ts`). `node.ts` line 3, `index.ts`, the README (twice) and the skill reference say 33; `node.ts` line 15 and `docs/semantics.md` say 50.
- **The README names `Node.foreign`**, removed in `9a7a0d72f`, and its subpath table omits nine entries.
- **`metakit-unification-PLAN.md` says phases 4, 6, 7 and 9 are not started; `-HANDOFF.md` says all are done.** The LEDGER records gates that were missed and then counted: the binder ships 54.6 kB against a 20 kB bar and blocks 1,357–1,512 ms against 200 ms (it stayed opt-in, which the plan allowed, but the "done when" was not met); the Todo handler ratio is 1.57 against 1.5.
- **Four issues were closed without a recorded resolution:** `#640`, `#641`, `#642` (no closing comment), and `#638`, whose closing comment does not mention the SQL, checker and prover readers its acceptance required.
- **Jev never reviewed** `abstract/check.ts`, `conformance.ts` or `prove.ts` (over its size limit, per the `#610` description). Seventeen source files exceed the unification plan's own 20,000-character rule; the largest are `artifact.ts` (53k) and `fn.ts` (51k).

### 2.3 What the issues claim landed, and what nothing claims

| Issue | Claimed landed (comment, 2026-11-28) | No claim |
|---|---|---|
| `#645` | Portable codec, registry, limits, `docs/semantics.md`; fingerprints, `EvidenceKey`; `Language.compose`/`restrict`/`readiness`; `Interpreter.prepare` | The non-UI vertical slice; interpreted-versus-prepared benchmarks; standalone documentation; declaration-emit tests for composed languages |
| `#646` | `SemanticIndex`, `references`, `dependencies`, `impact`, `diagnostics`, `explain`, `semanticDiff` | A CLI; Vite, editor, DevTools and MCP integrations |
| `#647` | `dual`, `dualLanguage`, staged `grammar`, `testCase`/`testLanguage` | `Syntax.fromSchema`, derived-operation helpers, interpreter conveniences, scope fixtures |
| `#648` | P0 #1–#3 (function contracts, return soundness, foreign rewrites), #4 (binders), #5 (`matchTags`), #7 (derived operations) | #6 control flow versus logical operations; #8 language profiles; #9 budgets and traces; the cross-project fixtures |
| `#649` | (no comments) | All eleven boxes |
| `#597`, `#598`, `#612`, `#635`, `#637`, `#643`, `#644` | `#635` notes observed write deltas (`#614`) | Everything else |

A claim is not evidence. §6 lists places where a claimed item has a defect.

---

## 3. History, and what it teaches

### 3.1 Lineage

| When | What |
|---|---|
| 2026-09 | `foldkit-entity` and its `Expr`: "what a query says about one row". |
| 2026-11-10 to 11-12 | Expression contracts (`478-…-DESIGN.md`) and the laws notes. A first "no `Fn`, no `Num`" decision is reversed two days later. |
| 2026-11-19 | `601-expression-standard-library-DESIGN.md`: from "only operations a query needed exist" to "a deliberate set ships". |
| 2026-11-20 | First MetaKit commit: an `Env`-indexed calculus with 15 operators. Domain types, aggregates, graph, `Prove.machine` the same day. |
| 2026-11-21 | `metakit-kernel-convergence-DESIGN.md`: Entity's `Expr` and MetaKit's become one, by translation, one reader at a time. `Rows` becomes the seventh node kind. 20 operators. |
| 2026-11-22 to 11-25 | Unification phases 1–9: Entity, Guard, Sync, Form, Agent, Surface, Remote and SSR onto MetaKit; checked custom operations; stores; resume; script cut by Message; `metakit/language`. Five adversarial reviews, each followed by hardening commits. 50 operators. |
| 2026-11-26 to 11-27 | The toolkit layer: `fn`, the Effect integration, `interpreter`, `artifact`, `syntax`, `tooling`, and the `#648` hardening. |
| 2026-11-28 | `#610` merges. `#649` asks for simplification. |

Eight days from first commit to merge, with the kernel growing from 15 to 50 operators and from 6 to 7 node kinds, and a new layer added in the last two days.

### 3.2 Decisions that stand

These were argued and settled; do not reopen them without new evidence.

- **SQL's meaning wins**, "because SQL is the reader nobody can change" (convergence design). The one exception: arithmetic past ±(2^53−1) is refused.
- **An operator is admitted only if every reader implements it or refuses it by name**, with conformance cases, total over its Schema. Reader tables are typed by `CoreOpId`, so a missing entry fails to compile.
- **Lists are folded by `Rows`**, not by calls taking a function, which would be opaque to readers.
- **A custom operation has one domain: its argument Schemas.** No per-claim `over`. Its implementation refuses by throwing.
- **Properties live in one table keyed by operator id**, not on operator descriptors, and a property is declared only if a generated check runs and a reader decides from it.
- **Proofs of a rule on data never assume a guard about who is asking.**
- **Decimals are integer units; money has its currency in the type; timestamps are integer milliseconds; calendar arithmetic exists only on dates.** No database `round`, `/`, `cast`, `least` or `min` is emitted.
- **No source transform.** Script is cut only where declarations name a dynamic import.
- **`Fn` inlines its body and adds no operator**; no general recursion.
- **Entity keeps its public constructors** and builds MetaKit nodes underneath.
- **Checks, the prover, SQL lowering and conformance never reach a page.** An opt-in feature has its own subpath and costs a page that does not use it zero bytes.
- **"Measurements order the work and set defaults; they do not cancel it."**

One settled decision is reopened here, with the new evidence that requires it. The unification plan's decision 10 put fingerprints (`#579`) outside its scope. Since then `#645` landed expression fingerprints and evidence keys, the adapter needs a bundle fingerprint, and three implementations were about to exist with none covering types (K16–K18). §5.1 and W4 steps C1–C7 bring the fingerprint half of `#579` into this plan; its Block-composition and graph-query halves stay out.

### 3.3 Decisions reversed, and the pattern

- "No `Fn`, no `Num`" (11-10) → both built (11-12, 11-26).
- "Partial hydration and Message-scoped splitting fall below the thresholds: not built" (11-21) → built in full (11-25), and missed their gates.
- "Six node kinds forever" (`#598`, 11-20) → seven the next day.
- `Algebra.make` proposed (`#597` body), dropped (11-19), returned as `Language.make` (11-25).
- Layer-based context for the successor proposed and retracted the same day (`#612`, 11-26).

The pattern: a limit is stated as a principle, then a concrete need arrives and the limit moves. The lesson is not "never limit". It is that a limit should name the evidence that would move it, which §4.3 now requires.

### 3.4 Defect classes that recur

Every review found the same kinds of bug, and the two reviews for this plan found them again (§6):

1. **A reader disagrees with the evaluator** on null, NaN, `-0`, a refusal or a range edge.
2. **A claim is trusted without a check**: a declared law drives a rewrite; evidence is asserted by its author.
3. **SQL dialect differences** from the JavaScript reference.
4. **A document or comment says what the code does not do.**
5. **A guarantee is dropped by composition**: lifting, expanding, composing or restricting loses a contract, an option or a check.
6. **Hardening follows every feature phase.** Reviews found Critical and High items in each of the five rounds.

Class 6 is the process finding. Features have been landing faster than they are held to the reference. W1–W4 exist to change the order: the contract and its corpus first, then surface.

---

## 4. The rules

### 4.1 Meaning

1. **One reference.** `evalNode` (`ops/eval.ts`) for expressions and `evaluateStep` (`transition.ts`) for steps. Every other reader gives the same observable outcome or refuses by name. An analysis may only weaken toward `Unknown`.
2. **Four outcomes, never confused:** a value; null (absence); a refusal (declined, with a reason); and, for static readers only, `Unknown` (cannot tell). `Unknown` is never null, never false, never "unaffected", and for authorization grants nothing.
3. **A refusal decides before null.**
4. **A claim authorizes nothing.** Declared, sampled, proven and trusted evidence stay distinguishable, and evidence is tied to an operation, its version, its domain and the implementation it was checked against.
5. **Valid, implemented, supported and permitted are four questions.** A term can be valid in a language, lack an implementation in an interpreter, be unsupported by a target, and be forbidden to an actor. No one boolean answers them.
6. **Refuse, do not approximate.** A refusal names the thing, the reason and the fix, and where it applies the operator, the target and the originating transition.

### 4.2 Shape

7. **Effect Schema is the type authority.** No parallel type system.
8. **No second AST, evaluator or graph for expressions.** A language of another shape (a view, a route grammar) may have its own representation; it shares contracts and analyses, not nodes.
9. **No global registry, no hidden state.** Collisions are explicit errors, never last-wins.
10. **Interpretation is the default.** No compiler, bundler plugin or solver is needed to evaluate.
11. **Definition-time mistakes throw; data-dependent failures are typed values.** A wrong argument to a constructor is a programmer error and throws at definition time. A failure that depends on run-time data returns a `Result` (synchronous) or fails an `Effect` (when a service is involved). Do not wrap a pure function in `Effect.sync` to make an API "Effect-native".
12. **Absence is an Effect `Option`** in MetaKit's own API. `null` is MetaKit's value-level absence inside expressions, by design, and nothing else.
13. **Programs from users or agents are data, not authority.** Untrusted terms are decoded against limits before anything reads them.
22. **A thing is named by a string once, where it is defined; everywhere else it is the value that definition returned** (maintainer, 2026-11-28: typed references over magic strings in all places, because inference is better). `phase.Closed`, `msg.Increment`, `model.qty`, the transition value, the operation value: never `'Closed'`, `'Increment'`, `'qty'` or a tag typed `keyof` something. A reference carries its type, so the call site infers the payload, completion lists what exists, a rename is one edit, and a mistake is an error on the line it was made. A string typed by a union of keys is better than `string` and is still not this. Strings remain only at a definition, on the wire, and in a report for people. This widens the `CLAUDE.md` rule on options naming a member (`#251`).

23. **One base, one door.** A module outside the kernel imports from the kernel only names the kernel's public entries export (`@doeixd/metakit`, `/build`), and from another entry only names that entry exports. No symbol-keyed side channel, no module-level installer, no cast that reaches a private field. What a layer needs and cannot reach becomes public kernel API, with a type test, or the layer does without. A test holds this (W3 step B2).

### 4.3 Admission: what a new thing must show

Before adding an operator, a node kind, an export or an entry point, write down:

- **What existing constructors, plain TypeScript or Effect cannot already do it.** If they can, it is a helper in the standard library, not a kernel addition.
- **Two consumers.** Tests count as one. An example or a package is the second.
- **Every reader's answer**, for an operator or node: implements it exactly, or refuses it by name. With conformance vectors.
- **Its cost**: bytes on a page that uses it and on one that does not; type-instantiation count on a representative file (the 10% rule of the unification plan).
- **What evidence would remove or widen it.** A limit states what would move it.
- **That its public constructor does not show its node** (`#680` §6), so it can later become derived, or the reverse, with no caller changing.

**Four classes, and only the first two cost every reader a row** (`#680` §4). A *structural form* is a node kind: binding, elimination or an evaluation order that an eager call cannot state (`If`, `Match`, `Rows`). A *primitive operation* is a `CoreOpId` or a custom operation whose meaning is an implementation. A *derived operation* is a name given to a function (`Operation.derived`, row 2): readers see its body. A *helper* is TypeScript that builds existing terms (`min`, `clamp`, a DSL's builder). A new thing is admitted in the lowest class that keeps its meaning: evaluation order, refusal, scope, types and reads.

**Admission runs in reverse for what is already in the kernel** (W3 step B5). An operator, a `Rows` fold or a way of writing stays primitive only if it shows one of: no expression over the other primitives gives the same outcome on every input (value, null, and refusal with its reason); or deriving it costs a reader something measured (an operand evaluated or written twice, a fact the interval checker, the zone checker or the solver had and loses, a law leaving `opProperties`). Otherwise it is a standard-library helper over the primitives, as `min`, `max`, `abs`, `clamp`, `between`, `isNotNull` and `implies` already are (`node.ts:8-10`), and every reader's table loses a row.

### 4.4 Bytes and types

14. One module per operation; a page that uses one operator ships one.
15. An entry point's import closure matches its doc comment. An entry that says "browser-safe" does not reach SQL lowering.
16. Every public API has a type test with positive and negative cases, no casts in tests or examples, and no `any` in emitted declarations.
17. A new source file stays under 20,000 characters.

### 4.5 Process

18. Every behaviour has a mutation that a test kills.
19. Every sentence in `docs/semantics.md` has a test that would fail if the sentence were false (W1).
20. A phase ends with an independent review on the most capable model, given the diff and not the conclusions.
21. A gate that is missed is recorded as missed, with what was decided because of it.

---

## 5. Architecture: three layers

`#649` asks for an inventory in three categories. This is the assignment; W3 turns it into a checked document.

| Layer | What belongs | Entry points today |
|---|---|---|
| **Kernel** (indispensable; the base of §5.0) | Paths, expressions (seven node kinds, the operator set and its reader tables), transitions, verdicts; the two reference readers, partial evaluation, the facts about a term | `metakit`, `/build` |
| **Standard library** (derived from the kernel's public API) | Domain Schemas, aggregates, relations, machines, policies, functions, custom and derived operations, languages, stores | `/domain`, `/aggregates`, `/relation`, `/machine`, `/policy`, `/fn`, `/operation`, `/language`, `/store`, `/pairs`, `/temporal`, `/graph`, `/graph/match`, `/graph/prune`, `/graph/readiness`, `/inspect` |
| **Adapters and tooling** (optional, never on a page unless asked) | SQL, Drizzle, the solver, conformance, the portable codec, the interpreter service, authoring helpers, the semantic index | `/sql`, `/drizzle`, `/aggregates/sql`, `/operation/sql`, `/prove`, `/conformance`, `/store/check`, `/artifact`, `/interpreter`, `/syntax`, `/tooling` |

### 5.0 The base: four primitives

Effect Schema is the type authority (rule 7) and is Effect's, not ours. Over it the kernel has four primitives:

| Primitive | What it is | Where |
|---|---|---|
| **Path** | A typed reference to a field of an environment `Env` (a `Schema.Struct`) | `path.ts` |
| **Expression** | A pure, terminating tree that reads paths and gives a value, null or a refusal | `node.ts`, `expr.ts`, `ops/` |
| **Transition** | One guarded step: a guard expression, writes (a target path, a value expression, a way of writing) and emitted records | `transition.ts` |
| **Verdict** | What a reader that does not run the term answers: True, False with a witness, or Unknown with a reason | `verdict.ts:48` |

**Sources.** `#598` (2026-11-20, "MetaKit as an `Env`-Indexed Calculus"): "the kernel reduces to Schema + Path + two total, first-order ASTs", listed as `Path`, `Expr`, `Transition`, `Verdict`. `#598` (2026-11-19): "four real core primitives". `#648`: "Keep the kernel small: `Expr<Env, A>` over Effect Schema, with Path, operation application, structural elimination/binding, and an explicit opaque boundary." The post `docs/blog/2026-11-28-beyond-components.md:96` names three (a path, an expression, a transition): the three an author writes. The verdict is the fourth, and it is what a reader gives back. The count is the same one, seen from the author's side and from the reader's.

**Inside the expression: one carrier, four formation rules** (`#680`). `Expr<Env, A>` (`path.ts`: contravariant in `Env`, covariant in `A`, and a `Path` is one) is the judgement "under `Env`, this term has a value in `A`". Its seven node kinds are four rules; the number of tags is not the number of ideas.

| Rule | Kinds | What the rule must state |
|---|---|---|
| Introduce a value | `Lit` | The literal is in its Schema's domain |
| Refer | `Path`: to a field of `Env`, or to what an enclosing form bound | The scope the reference is resolved in |
| Apply | `Call`, of a core operator or a custom operation | Strict: every argument is evaluated, a refusal decides before null (rule 3), then the operator's null rule |
| Eliminate or bind | `If` and `Match` choose, and only the branch taken is evaluated; `Rows` binds each element and folds | Which branch or body is evaluated, and in what scope |

`Opaque` is none of the four: it is where the calculus stops (row 32). The calculus is first-order and has **one binder**, `Rows`. A function (`Fn`) binds nothing when a term is read: a call substitutes its arguments when the term is built. `matchTags` binds nothing either: an arm reads the subject's own path, narrowed. There are no function values and no recursion (§1). B6 writes these rules down as tested sentences.

`#680` lists a transition among "domain contracts built using Expr". The base keeps the transition and the verdict as primitives (`#598`, above): the issue itself says a read-only term cannot state a write target or an order of writes, so nothing in it is new evidence against the four.

**What the kernel holds**, and nothing else:

1. The four primitives and their constructors.
2. The expression's node kinds (`node.ts:445`): `Lit`, `Path`, `Call`, `If`, `Match`, `Rows`, `Opaque`.
3. The closed operator set (`CoreOpId`, `node.ts:16`), each a descriptor a `Call` holds (`node.ts:164`), and one table per reader typed by `CoreOpId`.
4. The custom operation's descriptor, `ForeignOp` (`node.ts:225`). `'Foreign'` is the tag of an operator descriptor inside a `Call`, not an eighth node kind; the `Node.foreign` constructor is gone (`9a7a0d72f`). A reader is handed the implementations as a value (`ForeignImplementations`), never finds them.
5. The two reference readers (rule 1): `evalNode` (`ops/eval.ts:165`) and the step (`evaluateStep`, `transition.ts:600`).
6. Partial evaluation (`residualizeNode`, `judgeNode`, `settleNode`), the reads of a term (`readsOfNode`), and the static facts readers share about a term (its kind, whether it can be null, whether it can refuse, whether it is an integer).
7. The property tables (`opProperties`, `foldProperties`, `writeProperties`).

Everything else is built from that by rule 23: domain Schemas, aggregates, relations, machines, policies, functions, custom and derived operations, languages, stores; and also the readers that are not the reference (SQL, the prepared interpreter, the solver, the codec). A reader outside the kernel walks a term through `Node.$match` and the public facts, as a third party's would.

**Where the code is larger than the base** (read at `f61149cdc`):

- **Node kinds: seven, where `#598` said "fixed at 6 nodes forever".** `Rows` was added the next day because a `Call` evaluates its arguments once in the caller's environment and cannot ask a test of each element (`metakit-kernel-convergence-DESIGN.md:172`). That reason stands (§3.2). What does not fit the base is how `Rows` is read: every other kind is read from what the node holds, and `Rows` from two module-level variables (`ops/rowsReading.ts:24-25`) that `loadRows` fills (`ops/rowsLoad.ts:37-40`), first writer wins (`:28-35`), called from six places (`expr.ts:791`, `relation.ts:189`, `can.ts:26`, `artifact.ts:993`, `foldChecks.ts:65`, `ops/arr.ts:388`) and exported from `/build` for other packages. A `Rows` node built by hand throws until someone calls it (`ops/rowsReading.ts:41-45`). The reason is bytes (a page with no fold carries none), and a `Call` gets the same bytes by holding its descriptor. This is hidden state against rule 9 and a hook against rule 23. §9.3 row 30.
- **`Rows` holds ten folds** (`node.ts:388-398`) over two sources, and a `reduce` fold holds a `ForeignOp`. Whether ten are primitive is part of B5.
- **Operators: 50.** `#598` (2026-11-20) expected "~25–45 total", with derived operations as "ordinary TypeScript functions that construct `Expr` trees from primitives". Candidates to derive, by definition only and none probed: `eq.isNot` (`not(is)`); `ord.gt`, `ord.gte`, `str.gt`, `str.gte` (the `lt` forms with operands swapped); `num.neg` and `num.sub` (one from the other and `add`); `null.isNull` (`eq.is(x, null)`); `arr.isEmpty` (`count = 0`); `set.subset` and `set.disjoint` (emptiness of `difference` and `intersect`); `time.overlaps` (two comparisons under `and`). What may keep one primitive: a refusal names its operator (`ops/ord.ts:22-35`), swapped operands change which of two refusals is reported, and a derived `lte` writes its operands twice in SQL. B5 decides each by §4.3's reverse test.
- **Ways of writing: twelve** (`transition.ts:106-127`), with a thirteenth proposed (§5.2 `replace`). Part of B5.
- **`Opaque`** is a node kind whose `run` already grew a parameter (decision 23) and which `Transition.opaque` (`transitionOpaque.ts`) builds on. `#598` and `#648` keep an opaque boundary in the kernel. §9.3 row 32.
- **Hidden state in the kernel**, beyond `Rows`: an identity counter and a `symbols` map that never clears (`node.ts:491-493`, P12); a module-level nesting counter that names fold binders while a body is built (`ops/arr.ts:327-330`); two module-level slots that hand `laws.ts` its evidence constructor (`ops/laws.ts:419-428`); a Schema acceptor cache (`transition.ts:464`). The inventory marks 33 exports as holding run-time state (`packages/metakit/docs/inventory.md`); nine of them are these.
- **One binder, three mechanisms.** A bound reference is a `Path` whose first segment is the binder's name, in the same namespace as `Env`'s fields: `each`, `each#1`, … by nesting depth (`node.ts:422`, `ops/arr.ts:327-330`), which is de Bruijn levels spelled as field names. So a field named `each` is typed away inside a fold (`ops/arr.ts:312`); the level comes from a module counter while the body is built, not from where the term ends up, so `Fn` renames binders when a call lands inside a fold (`freshenRows`, `fn.ts:336`); and the codec renames them a third time to `$r0`, `$r1`, escaping a free head that starts with `$` (`artifact.ts:1213-1217`). The name is read at 48 places in 16 source files, and `docs/semantics.md` has no sentence on how a bound reference is resolved. Row 41, B3(b).
- **A contracted call multiplies the tree at every level.** The guard of rows 21 and 22 states the body once per rule. Probe (2026-11-28, `f({ x: f({ x: … }) })` over a function with `returns` alone, then with `where`, `returns` and `ensures`): five deep, the term is 1,578,291 and 4,881,779 nodes walked as a tree, 371 and 442 distinct node objects, and 11 nodes for `f.bare`; evaluation takes 188 ms and 546 ms. The tree grows 11 and 14 times per level, the graph by 73 and 87 nodes. The builders already share; the readers walk. Row 42.
- **Layers above reach past the door.** A syntax scan finds about 90 imported names in 27 non-kernel files that no kernel entry exports (B2's test replaces this estimate with the exact list). They fall into five groups, which is what the kernel's API is missing:

| Private names | Imported by | What the base lacks |
|---|---|---|
| `ops/kind` (`present`, `cannotRefuse`, `isFiniteNumber`, `isText`, `kindOf`, `isSafeRead`, `maxAbsOfAst`, …), `ops/integerTerm` (`isIntegerTerm`, `isIntegerLiteral`, `isAlwaysInteger`, `isFraction`), `ops/textChecks` | `fn.ts`, `operation.ts`, `operationChecks.ts`, `propertyChecks.ts`, `sqlLowering.ts`, `abstract/{fields,fits,lists}.ts`, `prove/{shape,transition}.ts` | Public static facts about a term (item 6 above). Today only `fractionBesideInteger` is exported, for one caller |
| `ops/guard` (`guardedBy`, `guardPlan`, `conjoin`, `matchGuard`, `UnstatedGuard`, `storedGuardInputs`, five more) | `fn.ts`, `operation.ts`, `sqlLowering.ts` | The refusing guard of decisions 21 and 22 is `Fn`'s contract machinery filed under `ops/`. It is standard library, built on `Match`; SQL recognises its shape by a private matcher |
| `storedGuardInputs`, a symbol `Operation.expandDerived` puts into the argument record it passes to a function, under a cast (`operation.ts:944-950`), so `callSymbolic` guards literal arguments at evaluation instead of decoding them at build (`fn.ts:772`) | `operation.ts`, `fn.ts` | The behaviour is right and the channel is hidden: a public call form on `Fn` for arguments that are stored values |
| `ops/eval` (`applyForeign`, `matchArm`, `normalizeRead`), `ops/format` (`formatValue`), `ops/table` (`coreOps`, `coreArity`, `isCoreOpId`), per-operator helpers (`isShift`, `roundHalfEvenBig`, `isOnZero`, `isRoundingMode`, `mulScaledOp`) | `interpreter.ts`, `artifact.ts`, `conformance.ts`, `abstract/rowOf.ts`, `operationChecks.ts`, `sqlLowering.ts`, `prove/lower.ts`, `domain/fixed.ts` | What a second reader needs to agree with the reference: the read normalisation, the arm rule, the foreign-call rule, the operator table. `applyForeign` is public only by a re-export from `/operation` |
| `ops/core` types and the unchecked `call` (`EnvOfInput`, `ValueOfInput`, `NullOf`), `assertLiftablePath`, `abstract/unordered` (`ordered`, `Slice`), `ops/laws` (`issueForeignEvidence`) | `domain/*.ts`, `relation.ts`, `machine.ts`, `policy.ts`, `operationChecks.ts` | The input types a constructor outside the kernel needs to write its own signature; the liftability check; the checker's unordered-comparison refusal |

  Fair use, not a hook: `/machine` taking `evalNode` and `readsOfNode`, `/policy` taking `Abstract`, `/domain` taking operators, `/relation` taking `Arr`'s helpers. Those names are public (`/build`, `index.ts:18-29`); the modules import them by file, which rule 14 wants.

### 5.1 Identity: a definition is named by its content

`#579` states the aim: "Unison-like benefits within the declarative TypeScript subset: change-impact analysis, incremental verification, deterministic compiled-plan caching, exact semantic versioning of durable operations, and eventually portable definition resolution, without a new programming language". Unison names a definition by a hash of its syntax tree, so a rename changes nothing, an unchanged definition never needs re-testing, and code can be sent to another machine by hash. MetaKit can have that for what is written as MetaKit data, and for nothing else: TypeScript closures and Effect programs cannot be hashed.

A definition has three identities. They answer different questions and must never stand in for one another.

| Identity | What it is | Changes when | Used for |
|---|---|---|---|
| **Name** | A logical id a person chose (`DeclarationId`, an operation's `id@version`, a transition's tag) | Someone renames it | Finding it; reading a report. A name is metadata and is never hashed |
| **Definition hash** | A hash of the definition's canonical form, the types it reads, and the hashes of the definitions it refers to | Its meaning could change | Deciding whether two definitions are the same one; keying anything derived from the definition alone |
| **Evidence key** | The definition hash plus who checked it and under what: the reader and its version, each implementation's identity, the assumptions | Any of those change | Reusing a proof, a test result, a compiled plan. Exists today as `Artifact.evidenceKey` |

A definition hash has two strengths, as `#579` asks:

- The **executable hash** covers what a reader runs: an expression's tree; a transition's guard, writes and emits; a function's parameters and body.
- The **contract hash** covers the executable hash plus what is claimed about it: a transition's `ensures`, a function's `where`, `returns` and `ensures`, an operation's declared claims.

A compiled SQL statement or native artifact is keyed by the executable hash, so adding a postcondition does not recompile anything. A proof is keyed by the contract hash, so adding a postcondition does invalidate it.

**What goes into a hash**, in a canonical form whose rules are written down and versioned:

1. **A domain tag**: the kind and the canonical format's version (`metakit/expr@1`, `metakit/transition@1`, `metakit/operation@1`, `metakit/fn@1`, `metakit/machine@1`), so a transition and an expression can never collide and a change of rules cannot be mistaken for an unchanged definition.
2. **The term**, in evaluation order, with local binders renamed. No reassociation, no reordering of commutative operands: two trees that mean the same thing but are written differently have different hashes. That is deliberate (`#579`: "do not attempt to prove algebraic equivalence").
3. **The interface**: every path the definition reads, with its kind, nullability and admitted literals (the slots of §6.1 of the adapter plan). Without this, one tree over an integer field and the same tree over a text field share a hash.
4. **References, by hash.** A call to a derived operation contributes that operation's hash, which covers its parameters, result, null rule and body. So changing a body changes every definition that calls it, with no version to remember to bump. A machine's hash is the hashes of its transitions.
5. **Opaque leaves, by name.** A primitive custom operation is implemented by a JavaScript function and has no content to hash. It contributes its `id@version`, and the definition is marked as depending on a named leaf. Its implementation's identity belongs in the evidence key, where it already is. `id@version` is a compatibility assertion by its author, not a proof that two implementations agree.

Never in a hash: names, documentation, source positions, test evidence, the TypeScript variable a definition was assigned to.

**What a hash is not.** Not an authorization token, not a proof of correctness, not a result-cache key (a result also depends on the data, the principal and freshness), and not Remote's `QueryRef.identity` (a query's name plus its input, which stays as it is).

**The manifest.** A build can emit one deterministic file: every definition's hash, kind, references and canonical form, and a separate table from names to hashes. Comparing two manifests then says exactly what happened: *renamed* (same hash, new name), *changed*, *added*, *removed*, and *affected* (everything whose hash changed because something it refers to did). Nothing at run time needs the manifest; it is for tooling and build comparison.

**What stays out**, so this does not grow into a second system:

- No codebase-as-database, no hash-addressed imports, no structural editor. TypeScript files stay the source.
- No hashing of closures, `Opaque` nodes or Effect programs. A definition holding one has no hash, and says why.
- Renaming a Schema field changes the hash. That is a real change against stored data; Entity versions and upcasters own it.
- A server never runs a definition a client sent. It resolves a hash against its own manifest, or refuses.
- Ordinary evaluation never hashes anything.

### 5.2 Phases: a machine whose states are named

**The problem**, as a public critique of an Effect UI component put it (2026-11-27): a dialog modelled as `{ open: boolean, asking: boolean, … }` has four combinations of which one is impossible; `asking: false` is reset by hand in six handlers; and the one real decision (close, or ask first) is hidden in a ternary inside a handler. MetaKit today answers only the third well. An invariant plus `Prove.machine` *catches* the impossible state but does not make it unrepresentable; the resets are as repetitive as anywhere; and there is no named state, so nothing says "this transition goes from Editing to Confirming" (`#612` mentions "named domain phases" once, with no design).

**The design, in one sentence:** a phase is a variant of a tagged union in the state Schema, a transition names the phases it leaves and the phase it enters, and all of it lowers to guards and writes the kernel already has.

```ts
// Illustrative; not compiled. Names are settled in §9.3.
const Dialog = Schema.Struct({
  saved: Schema.String,
  phase: Schema.Union([
    Schema.TaggedStruct('Closed', {}),
    Schema.TaggedStruct('Editing', { draft: Schema.String }),
    Schema.TaggedStruct('Confirming', { draft: Schema.String }),
  ]),
})

const DialogMachine = Machine.make({
  state: Dialog,
  phase: state => state.phase,
  // `phase` holds one typed reference per variant, derived from the Schema:
  // phase.Closed, phase.Editing, phase.Confirming. No phase is named by a string here.
  transitions: ({ from, phase, state }) => ({
    Open: from(phase.Closed).to(phase.Editing, { draft: state.saved }),
    Edit: from(phase.Editing).to(phase.Editing, ({ input }) => ({ draft: input.value })),
    RequestClose: from(phase.Editing).choose(editing => [
      { when: Eq.is(editing.draft, state.saved), to: phase.Closed },
      { otherwise: true, to: phase.Confirming, with: { draft: editing.draft } },
    ]),
    KeepEditing: from(phase.Confirming).to(phase.Editing, confirming => ({ draft: confirming.draft })),
    Discard: from(phase.Confirming).to(phase.Closed),
    Save: from(phase.Editing, phase.Confirming).to(phase.Closed, undefined, leaving => [
      Transition.set(state.saved, leaving.draft),
    ]),
  }),
})
```

The string `'Closed'` appears once, where the variant is defined. Everywhere else a phase is the value `phase.Closed` (rule 22). A misspelt phase is then an unknown property at the place it was typed, completion lists the phases, and `to(phase.Editing, …)` can require exactly that variant's fields because the reference carries its type.

**The same design in the vocabulary of `#612`.** The successor RFC already has most of the frame, and this is where phases plug in:

- *What `#612` already gives.* Its transitions are **arms**: `Transition.on(msg.RequestClose).when(…)`, with `update` a list, so one message having several guarded arms is native (today's `Machine` allows one transition per tag). Admission is first-class: a control built with `Slot.action({ invoke: discard.intent() })` derives its enabled state from the arm's guard, and a refused guard is a typed rejection distinct from a no-op. It refers to things by typed reference throughout (`msg.Increment`, `model.qty`, `increment.intent()`). So the third complaint, a decision hidden in an `if`, is answered by the RFC as written.
- *What `#612` leaves open.* §3 says a transition has "an admission predicate" and §5 says the machine evaluates "one pure synchronous arm", but not which arm when two admit. §10 says only "Named domain phases can produce runnable statecharts", with no design. Its model is any `Schema.Struct` and its writes are `.set(path, expr)`, so the impossible state is caught by an invariant, not excluded, and the resets are as repetitive as in the critique.
- *What this section adds to it.*

```ts
// Illustrative; in the shape of the RFC's own §4 sketch.
const Dialog = Block.define({
  model: Schema.Struct({ saved: Schema.String, phase: DialogPhase }),
  messages: { Open: Schema.Void, RequestClose: Schema.Void, Discard: Schema.Void /* … */ },
}).build(({ model, msg, phase }) => {
  const open = Transition.on(msg.Open).from(phase.Closed).to(phase.Editing, { draft: model.saved })
  const closeClean = Transition.on(msg.RequestClose)
    .from(phase.Editing)
    .when(editing => Eq.is(editing.draft, model.saved))
    .to(phase.Closed)
  const askFirst = Transition.on(msg.RequestClose)
    .from(phase.Editing)
    .otherwise()
    .to(phase.Confirming, editing => ({ draft: editing.draft }))
  const discard = Transition.on(msg.Discard).from(phase.Confirming).to(phase.Closed)

  return {
    update: [open, closeClean, askFirst, discard],
    surface: Surface.define({
      // Enabled only while confirming, derived from the arm's `from`; nobody writes that condition.
      discard: Slot.action({ label: 'Discard changes', invoke: discard.intent() }),
      // A conditional range bound to the phase: mounted in Confirming, gone otherwise.
      confirm: Slot.when(phase.Confirming, confirming => /* … */),
    }),
  }
})
```

  Three things the RFC should then say: **arm selection** (arms for one message are tried in declaration order, and an arm fires only if no earlier one admitted, so they are disjoint by construction; `otherwise()` is the arm with no condition of its own); **`from` and `to`** as sugar over an admission conjunct and a `replace` write; and **phases as the structural dependency of §4.1**: a conditional range's read set is the phase tag, so entering `Confirming` mounts one range and patches nothing else.
- *What the successor gains beyond the critique.* A control knows which phase enables it before anyone clicks. The nested-dismissal behaviour of §4 (Escape closes the innermost eligible owner) gets its eligibility from the phase: a dialog in `Closed` is not eligible. The SSR planner of §7 can reason about reachability by phase: a closed dialog's confirm template and its draft need not ship until an arm into `Confirming` is reachable.

What each part does to the three complaints:

- **The impossible state cannot be written down.** There is no `asking` flag; "asking" is the `Confirming` variant, and a closed dialog has no draft at all.
- **Nothing is reset by hand.** Entering a phase replaces the whole variant, so the fields of the phase being left are gone. No handler mentions them.
- **The decision is an edge.** `RequestClose` has two named outcomes with their conditions, as data.

**Why this shape and not another.**

- *Effect Schema stays the type authority (rule 7).* The phases are an ordinary union of `TaggedStruct`s. There is no phase type of MetaKit's own, and a model with no declared phase is still a valid machine.
- *It is derived, not a new kernel concept (rule 4.3).* `from(phase.Editing)` is the guard conjunct `Eq.is(state.phase._tag, 'Editing')`, with the tag string supplied by the reference. `to(phase.Closed)` is a write. So every reader works unchanged: SQL sees a tag column and nullable payload columns, the prover sees an equality fact it already case-splits on, the dependency graph sees the paths written, the Reffect adapter sees a text slot. `Expr.matchTags` already reads such a union.
- *One message, several outcomes, without relying on order.* `choose` lowers each alternative to its own transition whose guard is its condition **and the negation of every earlier one**, so exactly one can fire. A statechart resolves this by document order; here the alternatives are disjoint by construction, which a reader can rely on. Today a machine holds one transition per message tag, so this is the one change to `Machine`'s shape.
- *Inside `from(phase.Editing)`, the variant's `draft` is typed and never null.* The narrowed accessor is what `matchTags` already hands a branch.
- *A flat set of phases, on purpose.* Nested states are `Machine.lift` and `Machine.compose`, which exist. "From any of these states" is `from(phase.Editing, phase.Confirming)`. History states, parallel regions and entry or exit actions are not built until an example needs one: with whole-variant replacement, the usual reason for an entry action (resetting fields) is gone.

**What it needs that does not exist.**

1. **A write that replaces a struct or variant from field expressions.** Expressions are scalar; nothing builds `{ _tag: 'Confirming', draft: <expr> }`. The kernel's idiom for this already exists in list writes: `Transition.append(list, { id: …, title: input.title })` takes a record of field expressions. The addition is the same for a single value: a `replace` way of writing whose value is a record of field expressions and whose target is a struct or union path. This is a thirteenth way of writing, against a settled "the set is fixed", so it goes through admission: every reader's answer (evaluation builds the value; SQL sets the tag and payload columns and nulls the rest; the prover assigns the fields; the graph records the target; a bundle carries one write value per slot), conformance vectors, and its commute and idempotence properties in `writeProperties`.
2. **`Machine` accepting several transitions for one message**, produced only by `choose`.
3. **The phase helpers** (`from`, `to`, `choose`) in `metakit/machine`, built from the public API.

A phase with no payload needs none of item 1: `Schema.Literals(['closed', 'editing', 'confirming'])` and `Transition.set` work today. So phases can ship on a literal field first, and gain payloads when `replace` lands.

**What falls out once edges are data.**

- **A state diagram** generated from the machine, never drawn by hand.
- **Reachability:** a phase no edge enters; a phase no edge leaves; an edge whose guard the prover shows can never hold.
- **A phase-by-message table:** for each phase, which messages move it and where, and which are refused. The gaps are visible instead of discovered.
- **Invariants scoped to a phase.** "A confirming dialog has unsaved changes" is a refinement on the `Confirming` variant's Schema, and `Prove.machine` checks every edge into `Confirming` establishes it.
- **A database constraint for free:** payload columns are null unless the tag matches.
- **Affordances per phase**, from the `affordances` that exists.

**Risks to settle by probe before building.**

- Whether TypeScript infers the phase names and each variant's fields through the `({ from }) => …` callback with no annotations. `matchTags` suggests yes; a type test decides.
- What the reference evaluator does today when a transition writes a field under a union variant that is not the current one (related to K3).
- What upstream Effect UI ships. The critique ended "not for long", so they may add states themselves. W7 reads their source first and learns from whatever they build; the successor is its own runtime (`docs/direction.md`), so nothing here waits on them.

Questions this table raises, which W3 answers:

- **`Fn` and `Operation.derived` overlap.** A derived operation adds a named identity and a Schema refusal at the call, but refuses any `Fn` that has a `where`, an `ensures` or obligations. So contracts and identity cannot be had together today.
- **`Language` adds little over a plain object of operations**: a duplicate-id check and an exhaustive `implement` type. `Operation.implementations` builds the same table a second way.
- **`syntax.grammar` references no `Expr`, `Operation` or `Language`.** Nothing in it is specific to MetaKit.
- **Entries that look light pull heavy code.** `/graph` reaches SQL lowering through `/graph/readiness`; `/language`, and through it `/syntax`, `/tooling` and `/interpreter`, reach SQL lowering and `temporal`; `/policy` closes over 55 files.
- **`/conformance` mixes test tooling with `coreOps`**, and `/sql` re-exports lowering internals.

---

## 6. Defect ledger

Severity: **High** a wrong answer, a lost guarantee or an unsound type; **Medium** a misleading contract or a defect on an unusual input; **Low** design or clarity. Status: **Read** means the code path was followed and the finding confirmed by a second reading for this plan; **Reported** means an independent reviewer traced it and it has not been re-read; **Probe** means it needs the listed snippet run or compiled to settle. Nothing here was executed.

Issues: every High and Medium entry that is Read or Reported has its issue beside its Id (filed 2026-11-28, W0 step 6). A Probe entry gets an issue once its probe shows the defect (W1, W2), so no untested claim is filed as a defect. The Low entries are tracked together in #671.

### 6.1 Kernel

| Id | Sev | Status | Defect | Smallest fix |
|---|---|---|---|---|
| K1 (#650) | High | Read | `Expr.judge` and `residualize` answer True where evaluation refuses. `holdsNoNulText` (`ops/kind.ts:67`) accepts any array without looking at its elements, so the reflexive rule (`ops/laws.ts:284`) folds `Eq.is(row.tags, row.tags)` to true; with `tags: ['a\u0000']` evaluation refuses `unportable`. | Drop arrays from `holdsNoNulText`, or require a no-NUL element Schema. |
| K2 (#651) | Medium | Read | `Transition.can` (`can.ts:27`) ignores `options.rewritePolicy`; an absent policy is treated as trusted (`ops/laws.ts:439`), so unverified claims rewrite a guard. `intent().can` and `affordances` pass no options at all, so a guard calling a custom operation is always `Unknown`. | Pass the policy; thread options through `intent` and `affordances`. |
| K3 (#652) | Medium | Read | A write under a null parent invents a partial struct. With `profile: NullOr(Struct({ name, age }))` and state `{ profile: null }`, `set(state.profile.name, 'x')` succeeds with `{ profile: { name: 'x' } }`, not a value of the state Schema (`path.ts:163-177`, `transition.ts:651`). `transitionLift.ts` already says a write never invents its struct; only lifted transitions get that guard. | In `writeAt`, refuse when a proper prefix reads null or absent. |
| K4 (#653) | Medium | Read | `Refused` is `{ reason: string }` for five different failures; its doc comment claims only the guard; a guard that itself refuses reports "guard evaluated to false" and discards the refusal. | Step A1 of the adapter plan: a `cause` and an `Option` of the refusal. |
| K5 (#654) | Medium | Read | `docs/semantics.md:18` and `node.ts:77` say `null.coalesce` propagates refusals and "no operator absorbs it". `coalesce(1, <refused>)` is `1` (`ops/null.ts:20`), by design. | Correct the two sentences. |
| K6 (#655) | Medium | Read | `semantics.md` overstates two refusals: "strings containing NUL are refused", but `Match` takes an arm labelled `'a\u0000'` where the equivalent `Eq.is` refuses; "ordering and equality refuse NaN", but `Eq.is(NaN, NaN)` is true. | Qualify the sentences, or screen the `Match` subject. Decide which under W1. |
| K7 (#656) | Medium | Reported | `encodeExpr` and `decodeExpr` accept different sets. A literal's values never count toward the node limit on encode, so a 40,000-element list encodes and then fails to decode with an error naming the wrong bound; a literal nested 100 deep decodes and then cannot be re-encoded or fingerprinted, so `Interpreter.prepare` silently has no fingerprint. Encode checks no arity. String length and path segment count are unbounded. | One bound counted the same in both directions; a string-size limit; arity on encode. |
| K8 (#657) | Medium | Read | Two definitions share a fingerprint. Canonicalisation renames binders to `$r0`, `$r1`, …, but leaves a free path whose first segment is literally `$r0` alone (`artifact.ts:1237`, `1275`). | Escape free heads beginning `$r`, or mark bound paths distinctly. |
| K9 | Medium | Probe | A partial struct counts as wholly known when its missing keys are optional (`ops/partial.ts:29`), so `judge(Eq.is(a, b), { a: { x: 1 }, b: { x: 1 } })` may decide although `a.y = 2` evaluates otherwise. Probe: that call, then `Expr.evaluate(e, { a: { x: 1, y: 2 }, b: { x: 1 } })`. | Count an object whole only if it holds every declared key. |
| K10 | Low | Probe | `Expr.all` and `Expr.any` build a left-deep chain (`expr.ts:79`): 66 terms exceed the depth limit and cannot be encoded; a few thousand may overflow the stack instead of refusing. Probe: `Expr.evaluate(Expr.all(...Array(20000).fill(true)), {})`. | Build a balanced tree; the leftmost-refusal order is kept. |
| K11 | Low | Reported | `-0`: arithmetic normalises it, but the rewrites `x + 0 → x`, `x * 1 → x`, `neg(neg(x)) → x` return the read, so for `x = -0` evaluation gives `0` and the residual `-0`. And `Num.add(MAX_SAFE_INTEGER, 0.5)` returns `2^53`: the result check runs only when every operand is an integer, contradicting the file header. | Normalise in the rewrites; check the result whenever it is an integer. |
| K12 | Low | Read | The interpreter allowlist matches `key.split('@')[0]` (`interpreter.ts:141`) and `Operation.define` permits `@` in an id, so entry `pay` admits an operation named `pay@v2`. The artifact allowlist matches full names. | Refuse `@` in `define`; match full names in both. |
| K13 | Low | Reported | Evaluation can throw or leave the four outcomes: `matchArm` formats its refusal with `JSON.stringify(target)`, which throws on a BigInt or a cycle; `coalesce` built with fewer than two arguments returns `undefined`. | A safe formatter; an arity check in `build.call`. |
| K14 | Low | Reported | Tree rewrites lose information: `Node.mapRows` drops `Related.cardinality`, so the solver loses its `total = 1` fact after a lift (sound, weaker); `rewriteStatePrefix` ignores `Rows` binders, so a binder named `state` is re-rooted; a lift along an `Option`-held child can never apply a write and says so only at run time. | Carry `cardinality`; respect binders; refuse the lift at definition time. |
| K15 | Low | Read | `Transition.lift` drops `ensures` silently. `ensures` is stored as an `Option` in an optional field (two absences). | Lift it or refuse; one absence. |
| K16 (#658) | Medium | Read | A fingerprint does not cover what the definition reads. `PortableArtifactV1` is the tree and its operator list, so one tree over `Schema.Int` and over `Schema.String` share a hash. `EvidenceKeyInput.schemaFingerprint` exists for this, is optional, and nothing in `src` computes one. | §5.1 item 3; W4 step C2. |
| K17 (#659) | Medium | Read | A derived operation's body is not in the hash of what calls it: a call encodes as `{ id, version }` only (`artifact.ts`, `encodeExpr`). Change a body without bumping `version` and every caller keeps its fingerprint, so evidence is reused for a different meaning. | §5.1 item 4; W4 step C3. |
| K18 (#660) | Medium | Read | There are two fingerprint implementations and the adapter plan was about to add a third. `tooling.ts` has a private `fingerprintTransition` that hashes a hand-built payload with plain `JSON.stringify`, brands the result as an expression's `ArtifactFingerprint`, copies `sha256Hex`, and turns **every** error into "no fingerprint" (`Effect.catch(() => none)`), so a limit error reads as "not portable". Expression fingerprints carry no domain tag. | One hashing module with domain tags; `tooling` calls it; W4 step C1. |
| K19 (#672) | High | Probed | `Abstract.checkInvariant` refutes while ignoring a Schema rule that holds a list fold: `AbstractState.assume` drops a `Rows` hypothesis (`abstract/state.ts`, near 452), yet the checker still answers False. A non-empty list whose items are all `< 0` and all `> 0` gives False for `Expr.lit(false)`; the same contradiction without a fold gives True. Found by W0 step 5; recorded in `test/nested-fold-readers.test.ts`. | Downgrade False to `Unknown` naming the unread hypothesis; read bounded folds where the domain can. |
| K20 (#674) | Medium | Read | SQL returns an integer result past ±(2^53−1) of arithmetic over a `Schema.Finite` term, where evaluation and the prover refuse it since K11; `Num.mul` is unguarded in SQL for integer fields too (`docs/domain-types.md`). | `NULL` where the result is an integer past the safe range, per dialect, or refuse such a term by name; a parity row on PGlite and SQLite. |
| K21 (#675) | Medium | Read | A value evaluation refuses becomes `NULL` in SQL; right in a `WHERE`/`CHECK`, wrong in a write: `toUpdate` and remote-drizzle computed assignments store `NULL` into a nullable column where `Transition.step` refuses the step (a `NOT NULL` column errors). Existed for integer columns before K20. | A write must not happen where evaluation refuses its value: a `WHERE` that the guarded value is not null (zero rows updated), or refuse to lower such an assignment to a nullable column. W6. |
| K22 (#676) | Medium | Probed | The prepared interpreter missed two W1 fixes: it returns `-0` where evaluation reads `0` (K11), and its `Match` throws on a BigInt subject where evaluation answers `unmatched` (K13). | Share `normalizeRead` and the safe formatter with the prepared plan; add both to the agreement generator. W2. |
| K23 (#677) | Medium | Probed | `judge` counts a partial `Schema.Record` read as whole (K9 reads declared keys; a Record declares none): `Eq.is(a, b)` over two Records is `True` from `{ a: { x: 1 }, b: { x: 1 } }`, `false` once `a.y = 2`. | A plain object read against an index-signature Schema is never whole from a partial environment. W2. |
| K24 (#678) | Medium | Probed | SQL answers where evaluation refuses: an operand past the safe range (`clampSafe` guards results only), NUL text in a SQLite column, NaN in a Postgres column (literals are screened, column values are not). | Guard operands; guard or refuse a comparison over a column whose Schema admits NUL or NaN. W2 or W6. |
| K25 (#671) | Low | Reported | W1's independent review (comment on #671, 2026-11-28): `Expr.lit` overflows the stack on a cyclic array (the domain check recurses with no seen-set) and misses a bigint inside a plain object. | A seen-set; walk object values. W1 follow-up pass. |
| K26 (#671) | Low | Reported | The artifact codec does not count object keys against `maxStringLength` (a sibling of K7). | Count keys with the string bound in both directions. W4 step A3. |
| K27 (#671) | Low | Reported | The artifact codec decodes a `Match` case label holding a NUL, which `Expr.match` refuses at build (decision 19); a decoded tree can then reach a reader the builder would have stopped. | Decode applies the build's label checks. W4 step A3. |
| K28 (#671) | Low | Reported | A lift through an ancestor `Option` is still refused only at run time: `Path` keeps no record that an ancestor is optional (left over from K14). | Record optionality on the path; refuse at definition time. W3 or W1 follow-up. |

### 6.2 Toolkit

| Id | Sev | Status | Defect | Smallest fix |
|---|---|---|---|---|
| T1 (#661) | High | Read | `Operation.expandDerived` removes the refusals the call makes (`operation.ts:746-793`). A derived operation with `returns: Bounded(0..10000)` and body `Num.add(a, b)`: called, `Op(9000, 9000)` is refused (result outside its Schema); expanded, it is `18000`. SQL built from the expansion selects rows evaluation refuses. | Leave the call unexpanded when an argument or result Schema carries checks, or return the refinements as an `assumes` expression beside the expansion. |
| T2 (#662) | High | Reported | A symbolic `Fn` call drops every contract (`fn.ts:559`). `f({ x: row.balance })` in a guard is the bare substituted body: no `where`, no parameter Schemas, no `returns`, no `ensures`; a literal `f({ x: 1.5 })` is not checked against `Schema.Int`. The doc comment says so, but this is the main way a function enters an expression. | Check literal arguments at substitution; add a call form that returns the expression and its precondition together. Decide the default under W3. |
| T3 | High | Probe | A branded `returns` may type an unchecked body as the brand: `Fn.params({ x: Number }).returns(USD).body(({ x }) => Num.add(x, 1))`, then `const v: typeof USD.Type = f.run({ x: 1 })`. If that compiles, `run` and the symbolic call promise a type nothing enforced. | Type `run` and the symbolic call by the carrier; only `runChecked` returns the declared type. |
| T4 (#663) | High | Read | `Machine.each` evaluates child guards, emits and steps with no implementations (`machine.ts:385`, `407`, `481`, `490`): a child whose guard calls a custom operation is refused as `unsupported` whatever the caller passes. | Pass reader options into the child evaluation. Not one line: `Opaque.run` receives only the environment. |
| T5 (#664) | Medium | Reported | A derived operation runs its inner operations from the table it was defined with, never the one it is evaluated with (`operation.ts:709`). With no table at definition the inner call is `unsupported`; with one, a different binding at evaluation is ignored. | Pass the evaluating table to `run`. |
| T6 (#665) | Medium | Reported | `Language.implement` ignores a derived operation's own implementation, so it must be written again by hand and the two can disagree silently. | Use the derived implementation when present and drop the key from what must be supplied. |
| T7 (#666) | Medium | Reported | The `total` claim is checked by nothing (`operationChecks.ts` has no branch) and compared by nothing (`describe`, `compare` omit it), yet it decides `foreignCallCannotRefuse`, which lets an absorbing rewrite drop an operand. | A totality check over the sampled pools; add it to the description. |
| T8 (#667) | Medium | Reported | Rewrites fire on unchecked claims by default: `Expr.residualize(e, partial, { foreign })` with no policy applies every declared claim. Evidence is typed by hand (`foreignEvidence(op, table, { assurance: 'proven' })`); `checkOperation` produces discharges, not evidence. | `checkOperation` returns the evidence for the claims that held; decide the default policy under W2. |
| T9 (#668) | Medium | Read | A later allowlist widens an earlier one: `rebind` takes `next.allowlist ?? allowlist` (`interpreter.ts:200`), so an inner `withAllowlist({a, b})` escapes an outer `{a}`. | Intersect. |
| T10 | Medium | Probe | A second `.returns()` replaces the first without complaint, so the first Schema is no longer checked. The method is type-gated; probe whether `Fn.make(…).returns(NonNegative).returns(Schema.Int)` compiles. | Throw when a return Schema is already set. |
| T11 (#669) | Medium | Read | `Language.compose` and `restrict` drop `options.lowerings` (`language.ts:273`, `320`): after composing, `.sql('sqlite')` throws "no sqlite lowering" for operations that had one. | Carry the option; on `compose`, merge or fail with `LanguageConflictError`. |
| T12 (#670) | Medium | Reported | `Inspect.fn` misreports: a scalar return's JSON Schema is an object with a `$` property; a struct return reports only its first field; a composed function says it has no `ensures` although one lives on in its obligations. | Fix each; one fact stated once (`hasWhere` and `whereCount` state one twice). |
| T13 | Low | Reported | `Interpreter.runFn` skips `where`, `returns` and `ensures` unless `{ checked: true }`. | Check by default. |
| T14 | Low | Reported | Sibling signatures disagree: `define` requires `nulls`, `derived` defaults it; operations take positional arguments, functions a named record, and `derived` needs `paramOrder` to bridge; `derived` requires `returns` even when the function declares it; `compose` fails in an Effect while `make` and `restrict` throw; `readiness` wraps a pure function in `Effect.sync`; `grammar.step` throws while `grammar.validate` fails in an Effect. | W3, by rule 11. |
| T15 | Low | Probe | `tooling` indexes expressions and transitions only (not a function, an operation or a language); `dependsOn` is hand-written strings; a transition's writes are formatted `state.x` while an expression's reads are probably `x`, so `writes-read-field` may never match. Probe: index a rule over `balance` and a transition that writes it, and ask for the rule's references. | W6. |
| T16 | Low | Read | `semanticDiff` matches definitions by name (`tooling.ts:661`), so a rename is reported as one removed and one added, and everything downstream is invalidated. Its transitive dependencies are the hand-written `dependsOn` strings of T15. | Match by hash first, then by name; derive references from the definitions (W4 step C5). |
| T17 | Low | Read | Public API refers to defined things by string (rule 22). `Machine.intent(machine, tag)` takes a tag (`can.ts:72`); `Prove.machine`'s `pin` and `allowUnknown` take tags (`prove/machine.ts:80`); `Language.implement(name, …)` names a table by string (`language.ts:70`); `tooling`'s `dependsOn` is a list of ids. Most are typed by `keyof`, which catches a typo but gives no payload inference and no single place to rename. | W3 step 9: each takes the value (the transition, the definition) or is derived. |
| T18 (#671) | Low | Reported | `Operation.derived` with an inline `Fn.make(...)` definition and a claim fails to infer its parameters (TS2322: the claim reads "identity needs two arguments"); defining the `Fn` in a `const` first works (W2 composition table, comment on #671). Row 2 of §9.3 changes `derived`'s signature, so recheck after it. | An inference type test with the inline form; fix where the signature allows it. W3. |
| T19 (#671) | Low | Reported | Verified rewrite evidence applies only where the argument path carries its Schema AST (same comment on #671); an argument built another way gets no rewrite, silently. | Say so in the result of `residualize` (a "not rewritten: no Schema" note), or carry the Schema on the node. W3 or W2 follow-up. |
| T-ceremony | — | Not compiled | The smallest three-operation integer language with one function and one evaluation is five imports and nine statements, no casts. Lines that exist only because the API demands them: `version: 1` and `nulls: 'strict'` three times each; the family level in both `make` and `implement`; the table name `'js'`; `{ foreign: js }` on every evaluation; `Language.make` itself, since `Operation.implementations` would do. | W3 and W5 measure this and set a budget. |

### 6.3 Package and documents

| Id | Defect | Where it is fixed |
|---|---|---|
| P1 | The npm name `metakit` is taken. | §9, W0 |
| P2 | "33 operators" in `node.ts:3`, `index.ts:5`, the README (lines 128, 146) and the skill reference; there are 50. | W0 |
| P3 | The README names `Node.foreign` (removed) and omits `/artifact`, `/fn`, `/interpreter`, `/syntax`, `/tooling`, `/store/check` and the three `/graph/*` entries. `SKILL.md`'s row omits more. | W0 |
| P4 | CI is red on `main` and `ui-polish` (§2.2). | W0 |
| P5 | The unification PLAN's status table is stale; the HANDOFF contradicts itself; missed gates are recorded as passes; `cloudflare` and `domains-plus` are over their bundle ceilings in the LEDGER. | W0 |
| P6 | `#640`, `#641`, `#642` closed with no recorded resolution; `#638` closed without its SQL, checker and prover acceptance. | W0 |
| P7 | Entry closures heavier than their doc comments say (§5). | W3 |
| P8 | Seventeen files over 20,000 characters; three never reviewed by Jev. | W3 |
| P9 | Copied helpers: `wellFormed` twice, `isPlainObject` four times, the integer-check on `effect/schema/isInt` in nine files, `notFinite` three times. Same name, different meaning: `kindOfValue`, `kindOfAst`, `admitsNull`. | W3 |
| P10 | Phase and issue labels in published doc comments ("Phase 9 Bout 9.1", "#645 P0"). | W3 |
| P11 | `conformance.ts` (418 lines) is named by no mutation spec. | W1 |
| P12 | Process-wide state: an identity counter and a `symbols` map in `node.ts` that never clears; `Symbol.for` in two modules and local symbols in `operationSql.ts`, so two copies of the package interact inconsistently. | W3 |
| P14 | The layers above the kernel import about 90 names no kernel entry exports, in 27 files (§5.0), among them a symbol-keyed channel between `/operation` and `/fn` (`storedGuardInputs`). Nothing checks the boundary §1 states. | W3 steps B2, B4 |
| P15 | `Rows` is read through module-level variables an installer fills (`ops/rowsReading.ts:24-25`); a node built by hand throws; `ops/arr.ts:327` and `ops/laws.ts:419-428` hold module state too. | W3 step B3 |
| P13 | `| undefined` returns where the rule is `Option` (`refusedForEquality`, `Op.refuses`); `Refusal.at` is a bare string; 122 `throw new Error` sites, some for data-dependent failures. | W3, by rules 11 and 12 |

---

## 7. Order

```text
W0 truth ──► W1 kernel ──► W4 contract ──► W6 targets (SQL replay, Reffect)
               │              ▲
               └► W2 toolkit ─┴► W3 simplify ──► W5 two languages ──► W8 docs and release
                                                      │
                                   W7 successor spike ┘ (its plan needs W1; its slice also needs
                                                        W5 step 5 and W12 items 1, 2, 14)
                                   W9 tooling (needs W3)

W1–W9 ──► W11 build common things ──► W10 full audit ──► release (W8 step 4)

W12 (asks no workstream held; needs W1, W2, W4; items 1, 2, 14 gate W7's slice,
     item 3 gates the speed claim) ──► W10
```

- **W11 comes before W10.** Building ordinary software with MetaKit finds what reading it does not: missing features, defects, awkward design. W10 then audits the package as W11 left it. (W11 is numbered after W10 because it was added later; the order is as drawn.)
- **W10 is last and gates the release.** Nothing is published before it finds no High or Medium.

- **W0 first, and small.** Nothing else can be judged while CI is red and the documents disagree.
- **W1 before W4.** The corpus (W4) records the reference evaluator's answers. Recording them before K1–K8 are fixed would freeze wrong answers into a file another repository copies.
- **W2 before W3.** Fix what is wrong before deciding what to merge or remove; some fixes change which abstraction earns its place.
- **W5 is the test of W3.** If two small languages still need private hooks or casts, W3 is not done.
- **Inside W3: step 2, then B1–B6, then steps 5 and 6.** B2 (the boundary test) lands first, with today's violations listed, so the rebuild is measured as it goes. Row 41 is decided before B3(b) is built. Splitting files (step 5) before the imports are final would split them twice.
- **W3 step B5 before W4's A3, A4 and C7.** The bundle format, the corpus and the golden hashes each record operator ids and node kinds, and the corpus is copied by another repository. Removing a derivable operator after they are written changes every one of them. So does the binder's wire form (row 41) and whether a bundle carries sharing (row 43): both are decided before A3. W4's other steps (A1, A2, C1, C2) do not wait.
- **W7 builds on the base as B1 names it.** The spike may start after W1, but it imports the kernel's public entries only; a private import it needs is a row for B4.
- **W7's plan can start after W1; its slice cannot.** Step 1 (the successor plan) needs a sound kernel, not the toolkit (`docs/direction.md:304`: "the plan can be written at once"). Step 2 asks for phases, binding-level updates, a subtotal maintained incrementally and a cold resume, which are W5 step 5 (stage 2) and W12 items 1, 2 and 14, and those need W2 to W4. The earlier wording, "W7 can start after W1; independent of W4–W6", was true of step 1 only (`metakit-AIMS.md`, aim 18).
- **W12 item 3 before any claim of speed.** The post of 2026-11-28 rests "faster than Solid" on a write proved to leave a derived value unchanged (`docs/blog/2026-11-28-beyond-components.md:137-177`). W7 step 3 may measure without it, and may not report the claim as met without it.

Do not start new surface (`#646` P1 and later, `#647` P2 and later, anything in `#637`) until W1, W2 and W4 are done. That is the lesson of §3.4.

---

## 8. Workstreams

Each lists what it needs, its steps, what "done" means and a tier: **mechanical** (a decided text or config change), **ordinary** (implementation with a clear design), or **judgement** (an API's shape, what a guarantee means, a review).

### 8.0 Who does the work

The maintainer's instruction (2026-11-28): to save money, implementation of this plan is delegated to two external command-line agents, not to Claude subagents.

| Agent | Command (non-interactive) | Model |
|---|---|---|
| Gemini | `agy --dangerously-skip-permissions --model gemini-4-neon-high -p "<brief>"` | Gemini 4 Neon |
| Codex | `~/.bun/bin/codex exec -m gpt-6.2-sol - < <brief file>` (the user's `~/.codex/config.toml` already sets this model, no approval prompts and full access). Call the Bun install by path: the `codex` first on `PATH` is an older standalone install (0.160.0) whose model catalog has no GPT Sol 6.2 and answers "model not supported". | GPT Sol 6.2 |

Both were checked to exist on this machine (`agy` 1.5.18, `codex-cli` 0.160.0) and to list these models. Neither has been run for this plan yet, so the first delegated step should be a small one (W0 step 2), to learn how each reports.

**Division of labour.**

- **The coordinating Claude session** decides (the **judgement** tier: T1, T2, T3, T8, K6, W3's overlaps, every design note), writes each brief, reads each diff, runs the deciding checks, commits, reads CI and closes issues. It does not hand a decision to a builder.
- **Gemini and Codex build** the **mechanical** and **ordinary** tiers: a defect fix with its test and mutation, a file split, a document correction, a corpus generator.
- **A builder's work is reviewed by the other family.** What Gemini built, Codex reviews (`codex exec review`, or a review brief), and the reverse; the coordinator reads both. A model reviewing its own output tends to confirm it.
- **Alternate them** on comparable steps and note in the ledger which built what, so by W3 there is evidence of which is better at which kind of step.

**What every brief must carry**, because these agents run with all permissions in the shared tree and start with no context:

- The step from this plan, pasted, with the files it may touch and the files it must not (always: `examples/metakit/src/forma/`, the lockfile, `packages/plus` generated entries, tsconfig paths, anything another running agent was given).
- The git rules of `CLAUDE.md`, pasted, not referenced: no worktrees (never `codex --worktree`), no branches, no `git stash`, no `git checkout -- <file>`, no `git add -A`, no force push; stage and commit in one command with explicit paths. **Default: the builder does not commit.** It leaves its changes in the tree and reports the paths; the coordinator diffs, checks and commits. Allow a builder to commit only for a step with one file.
- The inner loop only: the one project's `pnpm exec tsc -b packages/metakit` and the one test file, from the repository root. Not the whole suite, not a build, not e2e.
- "Write the failing test first. If it passes, stop and report: the defect may not be real."
- "Do not weaken an assertion, raise a budget, add a cast, or widen a type to make a check pass. If you cannot finish, say what blocked you."
- The traps files to read for the area (§0).
- What to report: files changed, the test's name, the command run and its last lines, anything it could not do.

**Limits.**

- **One builder at a time while memory is tight**, or two only on disjoint files with each told what the other holds. Never two running typechecks or test suites at once.
- **Never give a builder Wrangler, a publish, a GitHub write (issue, comment, PR), or a secret.** `--dangerously-skip-permissions` and Codex's full-access mode mean nothing stops them; the brief is the only fence, so keep those actions with the coordinator.
- **A builder's report is a claim.** The coordinator re-runs the deciding command and reads the diff before committing. A step is not done because an agent said so.
- **Their code leaves this machine** for Google's and OpenAI's services. That is the maintainer's choice for this repository; do not include secrets or `.env` contents in a brief.

### W0. Truth and stability

*Needs:* nothing. *Tier:* Haiku for the text fixes, Sonnet for CI.

1. **CI green.** Diagnose the three failures in §2.2. For the site e2e timeout, reproduce the one file (`pnpm e2e` for `examples/site/e2e/components.e2e.ts`). For `media.test.ts`, the 500 is a thrown error where a 403 was expected: read the route. Do not raise a budget or a timeout to pass; rule 21.
2. **One operator count.** Replace "33" with 50 in `node.ts:3`, `index.ts:5`, the README and the skill reference. Better: a test that counts `CoreOpId` against `coreOps` and against the number each document states, so the next operator fails a test instead of four documents.
3. **README and skill.** Remove `Node.foreign`; add the missing entries to the README table and the `SKILL.md` row; compile every snippet (`docs/agents/skill.md`).
4. **Close the old plans honestly.** Add a status line to `metakit-unification-PLAN.md`, `-HANDOFF.md`, `metakit-phases-2-6-PLAN.md`, `metakit-next-slice-PLAN.md` and `metakit-fn-PLAN.md`: superseded by this file on 2026-11-28, with the gates that were missed (§2.2) named in the HANDOFF. Fix the "seetest" typo in `metakit-phases-2-6-PLAN.md`, which is an uncommitted stray edit.
5. **Issue hygiene.** On `#640`, `#641`, `#642`: find the fix in `5a4ec42f4`, and comment with what was chosen (for `#641`: lifted, or refused loudly). On `#638`: test whether SQL, the checker and the prover read a nested fold or refuse it by name, and record which. Reopen any whose acceptance is not met.
6. **File the defects.** One issue per High and Medium entry of §6, each with the entry's input, linked from this ledger. Low entries go in one tracking issue.
7. **The name:** rename to `@doeixd/metakit` (§9.2) in one commit: the package's `name`, the 16 dependents' `package.json`, every `from 'metakit…'` import, the tsconfig paths, the `packages/plus` wrappers, the documents and the skill. The coordinator runs `pnpm install` for the lockfile. Nothing is published in this step.

*Done when:* CI is green on the branch; a grep for "33" in MetaKit's documents finds nothing; the count test exists; every old plan carries its status line; every High and Medium defect has an issue number in §6.

### W1. Kernel correctness

*Needs:* W0. *Tier:* Sonnet per defect; the default model for K6 (a semantic decision) and for the review.

1. **K1–K15, most severe first**, each by the recipe in §0.
2. **Decide K6.** Two honest options: screen the `Match` subject and `eq.is` operands so the documents become true, or state the narrower rule. The convergence design's principle is "the meaning SQL has wins": check what Postgres and SQLite do with a NUL in a `CASE` label and with `NaN IS NOT DISTINCT FROM NaN`, and follow them.
3. **`semantics.md` as tested claims** (rule 19). A test file with one case per sentence of §1 of that document, named by the sentence. K5 and K6 show the document drifted within a week of being written; this stops that.
4. **Three-reader agreement, generated.** The reviewers confirmed the prepared evaluator matches the reference by reading. Make it a test: seeded random expressions, typed by construction, through `Expr.evaluate`, `Interpreter.prepare`, and `residualize`-then-evaluate, asserting equal outcomes. This is the generator the corpus (W4) reuses, so build it once here.
5. **A mutation spec for `conformance.ts`** (P11).
6. **Jev on the three files it skipped**, by splitting the review per file with `--include` (the memory note on Jev's limits), or after W3 splits them.

*Done when:* every K entry is fixed or struck as not real, each with a killed mutation; the generated agreement test runs in CI; the `semantics.md` test exists; an independent review of the diff finds no High.

*Status (2026-11-28).* Every K entry it names was real, and each is fixed with a test that failed first and a killed mutation. Who built each (§8.0):

| Entry | Built by | Commit |
|---|---|---|
| K1 | Gemini | `dc269bb6e` |
| K2 | Codex | `9a1a23b98` |
| K3 | Gemini | `ed7ae2f2f` |
| K4 | Codex (finished by the coordinator) | `b9ff762a4` |
| K5 | coordinator | `a00e0ab72` |
| K6 | Gemini (finished by the coordinator) | `84c3326c9` |
| K7, K8 | Codex | `9344cb2e4` |
| K9–K11, K13 | Codex (K11's prover gap by the coordinator) | `a22d54725` |
| K12, K14, K15 | Gemini | `a22d54725` |
| K19 | Gemini's test, the coordinator's fix | `5be76101b` |
| K20 | Gemini | `3043ede5d` |

- **Steps 2–6.** Step 2 is decided in §9.3, decision 19. Step 3 is `semantics-claims.test.ts` (Codex); it found three mismatches, settled in `4100aa98e`. Step 4 is `reader-agreement.test.ts` (Codex); it found the prepared `Match`'s missing NUL screen. Step 5, `conformance.mutations.ts`, is by Codex. For step 6, Jev approved `abstract/check.ts`, `conformance.ts` and `prove.ts` in full.
- **The independent review** (Codex) found four Highs, all in the checker, fixed in `d45fdc4f7`. It also found K22–K24 (Medium, for W2) and four Lows (#671).
- **On the way:** W1 surfaced K21 (writes) for W6.
- **Builders.** Both builders delivered working fixes with honest reports. Twice a run was stopped for memory while two ran side by side, which is now not done. Gemini went past its brief usefully: the K19 cases beyond list folds, and the K20 proof that no fractional double passes 2^53. Codex reproduced every defect first and flagged out-of-scope gaps instead of reaching for them.

### W2. Toolkit soundness

*Needs:* W1. *Tier:* the default model for T1, T2, T3, T8 (they decide what a guarantee means); Sonnet for the rest.

1. **T1–T13.**
2. **Decide T2 and T8 together**, because they are one question: is the unchecked form the default? Today a symbolic call drops contracts, `runFn` is unchecked, and rewrites trust claims unless told otherwise. `#648` asked that "existing fast behaviour can remain, with explicit documentation and an opt-in checked path". This plan's recommendation is the reverse default for anything that changes an answer: rewrites require evidence unless the caller passes `{ mode: 'trusted' }` by name; a symbolic call carries its precondition unless the caller asks for the bare body. A guarantee that must be opted into is lost in composition (defect class 5).
3. **A composition test table.** For each of `compose`, `map`, `contramap`, `partial`, `ifElse`, `and`, `or`, `not`, `iterate`, `Operation.derived`, `expandDerived`, `Language.compose`, `Language.restrict`, `Machine.lift`, `Machine.each`, `Transition.lift`: one row asserting that each of {precondition, parameter Schema, return Schema, postcondition, implementations table, SQL lowerings, rewrite policy, allowlist} that applies survives. The reviewers traced the `Fn` combinators as sound; T1, T4, T9 and T11 are four rows of this table that fail.

*Done when:* the composition table passes with no skipped cell; T3 and T10 are settled by compiled type tests; every T entry is fixed or struck.

*Status (2026-11-28): done; CI green at `73e2e40d7`.* Decisions 21 (checked by default), 22 (guarded expansion), 23 (`Opaque.run` gets the table), 24 and 24a (SQL refuses, or tests the refusal, where an operator would read a refusal's NULL). T1–T13 fixed (T14, T17 to W3; T15 to W6; T16 to W4); K22–K24 from W1's review fixed. The composition table (`composition-table.test.ts`, 155 rows) passes with no skipped cell.

| Work | Built by | Commit |
|---|---|---|
| T3 (probe), T5, T9, T10, T11 | Codex (T5's dispatcher by the coordinator) | `08a1207f5` |
| T4 (decision 23) | Gemini | `b0913249b` |
| T1, T2, T3, T8, T13 (decisions 21, 22) | Gemini, after Codex's T1 test | `8609e4569` |
| T6, T7, T12 | Gemini (checks finished by the coordinator) | `50f20042d` |
| K22, K23 | coordinator | `f9c5a5069` |
| K24 | Gemini, finished by an Opus subagent | `7b3960fca` |
| Composition table; its three defects | Opus subagents | `5b0859029`, `1bac361e2` |

- **The independent review** (Codex) found 11 defects, six High. All were fixed in `6c03c837b` (Codex), `8ce43f1a0` (decision 24 by Gemini, 24a by Codex) and `4cd2290b6` (Gemini). The re-review (its report cut off by the provider's filter; its probe rerun by the coordinator) confirmed them and found seven more (A–G), fixed in `abf2b0e44` (Gemini) and confirmed by the same probe.
- **Bundle ceilings** were raised with the growth's reason recorded, in `13398c76b` and `73e2e40d7`.
- **Builders.** Codex and Gemini both hit usage limits once; Opus subagents covered. With one builder at a time, the memory reaper still stopped Gemini three times near the end of a run; each was finished by hand or by a subagent.

### W3. Simplify: the inventory and what it removes

*Needs:* W2. *Tier:* the default model. This is `#649` P0 and P1.

1. **Write the inventory** as a checked document: every export of every entry, with its layer (§5), what it adds beyond existing primitives, who uses it, whether it holds run-time state, and whether it could be derived. Generate the export list from the source so it cannot drift; write the judgements by hand.
2. **Decide each overlap in §5.** Recommendations, to be confirmed by the inventory:
   - **`Fn` and `Operation.derived` become one path.** A derived operation should accept a function with contracts, and carry them (this also fixes the root of T1). Identity without contracts, or contracts without identity, is the wrong pair of choices.
   - **`Language` stays, as an optional convenience**, if after T6 and T11 it earns its exhaustive-implementation check; `Operation.implementations` and `Language.implement` must not both be the way to build a table.
   - **`syntax.grammar` leaves MetaKit** unless W5's non-expression language uses it. Two consumers, or it goes.
   - **`Language.readiness` becomes a pure function** (rule 11) and gains the profile target (W4).
3. **Align sibling signatures** (T14) by rule 11.
4. **Make entry closures match their comments** (P7). `/graph` must not reach SQL lowering: `/graph/readiness` is already its own entry, so stop re-exporting it from `/graph`. `/language` must not reach SQL lowering or `temporal` unless `.sql(...)` or obligations are used: move those behind their own imports. Add a build test per entry asserting what its closure excludes, as `scripts/test/publishedBuild.test.ts` already does for a page.
5. **Split the seventeen oversized files** along their existing internal seams (`artifact.ts`: schemas, encode, decode, canonical; `fn.ts`: spec, combinators, checked run), and deduplicate P9 into one module each.
6. **Remove process-wide state** (P12) or state exactly why each piece is safe across two copies of the package. B3 does this for the kernel; this step is the rest: the `Symbol.for` brands in `domain/` and `machine.ts:61`, `IMPLEMENTATIONS_META` (`operation.ts:595`), the registry on `globalThis` (`temporal.ts:909-964`, which rule 9 forbids as written), the shared Z3 loader (`prove/solve.ts:27`).
7. **Strip phase and issue labels from published doc comments** (P10).
8. **Set budgets from measurements**: bytes per entry, type instantiations on a representative file, and the ceremony count of the smallest language. Also **the cold-step floor**: the bytes a page must load to decode one stored state and run one transition with one operator, the kernel plus whatever it pulls from `effect/Schema`, built and compressed as `scripts/test/publishedBuild.test.ts` builds a page. This is the number the resume bar depends on: of the 54.6 kB that missed the 20 kB bar, 50.4 kB was "`effect/Schema` + `metakit`" and the binder 4.18 kB (`metakit-unification-LEDGER.md:481`). Record it beside the bar; §9.3 row 37 decides what follows if the floor is above it.
9. **References, not strings** (rule 22, T17). Sweep every public signature for a parameter or option that names a previously defined thing by string, and for each: take the value instead, or derive it. `machine.transitions.Withdraw` (or the transition value itself) replaces `'Withdraw'` in `intent`, `pin` and `allowUnknown`; an implementations table is a value, not a name; a definition's dependencies come from what it refers to. Add the count of remaining string-named members to the inventory, with the reason for each that stays. Each change gets a type test showing the payload inferred from the reference and the misspelling rejected at its line.

10. **Declaration emit for composed languages** (`#645` acceptance 4, the `#640` class): a consumer project that imports a composed and a restricted `Language`, a derived operation and a `Fn` from another module under `emitDeclarationOnly`, with positive and negative type tests, kept beside `examples/metakit/test/exportExprRules.ts`. Includes T18's inline `Fn.make` case.
11. **An acyclic import graph as a checked gate** (`#598`, 2026-11-20: extraction last, after the import graph is acyclic and the two bundle guardrails hold). A test that fails on a cycle among `packages/metakit/src` modules or entries; the two guardrails are rules 14 and 15 and step 4.

**The base (steps B1–B6).** These make §5.0 and rule 23 true. They run after step 2 (the overlaps decide which modules exist to rebuild) and before steps 5 and 6 (split a file once its imports are final; step 6 takes what B3 leaves). B5 also comes before W4's A3, A4 and C7 (§7). *Tier:* judgement for B1, B4's API shapes and B5; ordinary for B2 and B3.

- **B1. Name the door.** Write, in `packages/metakit/docs/inventory.md`, the list of kernel modules and the list of names the kernel's entries export, and mark each `/build` export as base or as a hook to remove (`loadRows` is a hook; `fractionBesideInteger` is one SQL rule exported for one caller, `build.ts:13-14`). `/build` is the trusted low-level door (`#648` P0 #2): every term that reaches a reader through it or through `fromNode` from outside the process is decoded against limits first (rule 13); B2 checks no non-kernel module builds nodes except through public constructors. Decide §9.3 rows 33 (is the interval and zone checker kernel) and 32 (`Opaque`). This is `#649` P0's "one-page kernel/derived-layer boundaries". *Done when:* the two lists are committed and generated from the source where they can be (the export list already is, step 1); every `/build` export has its mark; rows 32 and 33 are decided.
- **B2. The boundary test** (rule 23). `test/base-boundary.test.ts`: parse every file under `src` with TypeScript's syntax API (no build; the inventory's generator does the same) and fail when a non-kernel module imports from a kernel module a name B1's list does not hold, or from another entry's module a name that entry does not export; and when a kernel module declares a module-level `let`, `Map`, `Set` or `WeakMap` with no `// state:` reason on its line, or any module writes to `globalThis`. It starts with an allowlist of today's violations, one line each with the B3 or B4 item that removes it; the test also fails on an allowlist line that no longer matches, so the list only shrinks. Land it first, so B3 and B4 are measured by it. *Done when:* it runs in CI's unit shard; a mutation that adds `import { present } from './ops/kind.js'` to `machine.ts` is killed; at the end of W3 the allowlist is empty.
- **B3. No hidden state in the kernel.** (a) `Rows` is read from what the node holds, by row 30's decision; `loadRows`, `loadRowsEvaluation`, `provideEvaluation` and `provideJudgement` are deleted, and the six call sites with them. (b) One binding mechanism, by row 41's decision, in place of the three of §5.0: no `bodyDepth` (`ops/arr.ts:327`), and tests (`#648` P1 #4, `#680` §3) that a fold reads a user field named `each` and one named `each#1`; an inner fold shadows nothing of the outer; a prebuilt expression placed in a body is not captured; a bound reference used outside its fold is refused where it is built; two terms built apart, each with a fold, compose with no renaming pass; two folds that differ only in their binder have one `Node.key` and one hash; a term decoded from the wire in another copy of the package evaluates equal. (c) `node.ts:491-493`: the `symbols` map goes (a symbol in a literal is refused where the literal is built, or keyed without a table that only grows), and the identity counter is shown safe across two copies or removed. (d) `ops/laws.ts:419-428` hands its evidence constructor by an ordinary import. (e) The acceptor cache (`transition.ts:464`) and the path accessor cache (`path.ts:295`) are per-value memoisation: keep, with the reason on the line. *Done when:* B2's `let` check passes with no kernel allowlist line; a test builds `Node.Rows({...})` by hand and evaluates and judges it with no prior call; a test loads two copies of the built package and evaluates a term built by one with the other; the page bundle test still shows no fold module on a page that builds no fold, and the ceilings in `scripts/test` are not raised.
- **B4. Rebuild each layer on the base.** For each row of §5.0's table: make the kernel API public with a type test, or move the code to the layer that owns it; then delete the private import and its allowlist line. A hook is never the fix (rule 23).

  | Module | Drops | The base gains, or the code moves |
  |---|---|---|
  | `/fn`, `/operation`, `operationChecks`, `propertyChecks` | `ops/kind`, `ops/integerTerm`, `ops/textChecks` | A public facts API on a term: kind, may be null, can refuse, integer-valued, text checks, magnitude bound. One shape (row 34), exported from `/build`; `fractionBesideInteger` becomes one of its facts |
  | `/fn`, `/operation`, `sqlLowering` | `ops/guard` | The contract guard moves out of `ops/` into the standard library beside `Fn` (it is `Match` with no fallback, decision 21). SQL lowering recognises the guard by a public predicate on that shape, exported with it |
  | `/operation` → `/fn` | `storedGuardInputs`, the `as never` at `operation.ts:950` | A named, typed call form on `Fn` beside `f(args)` and `f.bare(args)`: `f.stored(args)`, the guarded call for arguments that are stored values, so a literal is guarded at evaluation like a path and never decoded at build. `expandDerived` calls it with a typed record. The name is row 34's |
  | `/interpreter`, `abstract/rowOf`, `operationChecks` | `applyForeign`, `matchArm`, `normalizeRead`, `formatValue` | `/build` exports what a second reader must share with the reference: the read normalisation, the arm rule of `If` and `Match`, the foreign-call rule. `/operation` stops re-exporting `applyForeign` |
  | `/artifact`, `/conformance` | `ops/table` | `coreOps`, `coreArity`, `isCoreOpId` are kernel public names (`/build`); `/conformance` and `/artifact` stop being where they are exported from |
  | `sqlLowering`, `prove/lower`, `abstract/mulScaled`, `domain/fixed` | `isShift`, `roundHalfEvenBig`, `isOnZero`, `isRoundingMode`, `mulScaledOp` | Each operator's module is public already where `index.ts` exports its namespace (`Num`, `Time`); `ops/mulScaled` and `ops/divRem` join `Num`, or the helpers move onto the operator's descriptor |
  | `/domain`, `/relation` | `EnvOfInput`, `ValueOfInput`, `NullOf`, the unchecked `call` | `/build` exports the input types beside `ExprInput`; the layers call `/build`'s arity-checked `call` |
  | `/machine` | `assertLiftablePath` | `Transition` exports it (it guards `Transition.lift`'s own contract) |
  | `/policy` | `abstract/unordered` | Follows row 33: public on `Abstract`, or `/policy` states the refusal itself |
  | `/relation`, `/artifact`, `can`, `foldChecks` | `loadRows` | Nothing: B3 removes the need |

  *Done when:* B2's allowlist is empty; every name the base gained has a type test and an inventory row; no `as never` or `as unknown as` remains on a call from one MetaKit module into another (count before and after in the inventory); `examples/metakit` and the sixteen dependents compile with no change beyond renamed imports.
- **B5. The primitive review** (§4.3 in reverse). One table in the inventory with a row per node kind (7), per operator (50), per `Rows` fold (10) and per way of writing (12): *primitive*, with the input or the measured cost that shows it, or *derived*, with its definition and its class (§4.3: derived operation or helper). Probe each candidate of §5.0 through every reader before judging: the reference, `residualize`, `judge`, both SQL dialects, the interval and zone checker, the solver. A derived one leaves `CoreOpId` and every reader table in the same commit; its constructor keeps its name and signature in its namespace, built from the primitives. Order the removals so the corpus, the bundle format and the golden hashes (W4 A3, A4, C7) are written after: an operator id is part of all three. The count is a result, not a target; row 31 records it. *Done when:* the table is committed with no row undecided; for every derived operator the old conformance vectors pass against the helper with equal outcomes (value, null, refusal reason), and the reader-agreement test (W1 step 4) is green on the same seed; W0's operator-count test and the documents state the new number; the page bundle ceilings did not rise; the instantiation count on the representative file (step 8) is recorded before and after.
- **B6. The calculus on one page** (`#680` acceptance 1 to 3; after B3(b) and B5, which settle the scope rule and the set). A section of `packages/metakit/docs/semantics.md`, not a new document: the judgement; the four formation rules of §5.0 with, per node kind, its typing rule and its evaluation rule (what is evaluated, in what order, what null and a refusal do); the scope rule of row 41; and where the calculus stops (`Opaque`; a custom operation with no implementation). The inventory gains one column, generated where it can be: each kernel export and each entry is a formation rule, a derived abstraction, a domain contract (transition, policy, machine) or a boundary. And `test/derivations.test.ts`, the catalog `#680` §6 asks for: identity, composition, a predicate, a conditional, a short circuit (W12 item 18), a finite fold, a guard, a Schema refinement and a named derived operation, each built from public constructors only and each equal to its hand-written term on generated inputs. *Done when:* the section is at most 120 lines and every sentence has its case in `semantics-claims.test.ts` (rule 19), the scope and strictness sentences each with a killed mutation; the inventory column has no blank; the catalog imports the kernel's entries and `/fn`, `/operation` only, holds no cast, and names each case it could not derive as a row for B5 or §9.3.

Breaking changes are acceptable here (the package is 0.x and unpublished), each with a changelog line and a migration note. Deprecate nothing; remove.

*Done when:* the inventory is committed and its generated half is checked in CI; every overlap has a decision and the code matches it; no entry's closure contradicts its comment; no source file exceeds 20,000 characters; Jev has reviewed every public file; **the boundary test (B2) passes with an empty allowlist, so every module outside the kernel is built from the kernel's public entries alone; the kernel holds no module-level state without a reason on its line (B3); every operator, fold and way of writing has shown why it is primitive (B5).**

### W4. The portable contract

*Needs:* W1 (and W3's decision on `readiness`); A3, A4 and C7 also need W3 step B5, which settles the operator ids and node kinds they record (§7). *Tier:* per the adapter plan.

This is Phase A of [`598-612-metakit-reffect-adapter-PLAN.md`](./598-612-metakit-reffect-adapter-PLAN.md) §8, unchanged except for what this plan adds:

- **A1** is K4.
- **A2** (the profile as a readiness target) follows W3's decision that `readiness` is pure.
- **A3** (bundles) is written **after** K7 and K8, so the bundle codec inherits one size bound and a collision-free canonical form; and after rows 41 and 43, so the format states a binder and a shared subterm once each.
- **A4** (the corpus) reuses W1's generator, and is written **after** K1–K6, so it records correct answers.
- **A5** (replay through the SQL reader) is the third leg `#649` §8 asks for.

**Content-addressed definitions** (§5.1; `#579` WP3–WP5, `#645` P1) are built in the same workstream, because a bundle's fingerprint and a definition's hash must be one thing. Steps C1–C3 come before A3; C4–C7 after A4. *Tier:* judgement for C1–C3 (they fix a format that stored hashes will depend on); ordinary for the rest.

- **C1. One hashing module.** After K8 is fixed. A single place that takes a kind, a canonical payload and the format version, and returns the hash. It owns the canonical JSON rules, the domain tags and `sha256Hex`. `Artifact.fingerprint`, `tooling`'s transition fingerprint (deleted in favour of this) and the bundle fingerprint all call it. An error is an error: only "holds an `Opaque` or an unhashable leaf" yields "no hash", as a typed reason, never a caught exception (K18). Write the canonical rules into `packages/metakit/docs/semantics.md`, since a consumer outside this repository must be able to recompute a hash.
- **C2. Schema identity.** Effect 4.1 ships `SchemaRepresentation`, a stable, serializable representation of a Schema (`node_modules/effect/src/SchemaRepresentation.ts`, with `toJson`), in which a check carries a persistence identity `{ id, payload }`. **Probe it before writing anything**: does it give equal JSON for two structurally equal Schemas built separately; what does it emit for `Schema.Int`, `NullOr`, optional keys, a tagged union, `Money`, `Text.schema`, and a filter with no identity. Then: the interface of §5.1 item 3 is derived from it, MetaKit's own checks (the no-NUL check, the domain annotations) carry a representation identity so they are portable, and a Schema holding a check or transformation with no identity makes the definition unhashable with a reason naming the field. Do not write a second Schema serializer if the probe shows Effect's suffices; if it does not, record what is missing in §9.3 and decide there.
- **C3. References by hash.** A derived operation gets a definition hash over its parameter and result interfaces, its null rule and its body. A definition that calls it includes that hash (K17). This needs the body to be reachable from the call: today the node holds only the operator's descriptor. Decide in §9.3 whether the descriptor carries a reference to its definition or the hash is computed against a supplied table; the first cannot give two answers for one expression, which is the reason to prefer it. Cycles are refused (derived expansion already detects them). A primitive operation stays a named leaf.
- **C4. Executable and contract hashes** for a transition, a function and a machine, as §5.1 defines them. The bundle of A3 carries the executable hash; `ensures` and claims enter only the contract hash.
- **C5. The manifest and its diff.** A deterministic manifest from a set of named definitions, and a comparison of two manifests reporting renamed, changed, added, removed and affected. `semanticDiff` becomes this comparison: it matches by hash first (T16) and takes references from the definitions instead of hand-written `dependsOn` (T15).
- **C6. Two consumers**, which rule 4.3 requires before this counts as built:
  1. **Proofs that do not rerun.** `Prove.machine` and `Prove.fn` results stored under the evidence key (contract hash, solver identity and version, timeout). A CI run proves only what changed and what is affected by it. A stored "proved" is reused only on an exact key match; a stored "unknown" or timeout is never reused as a pass. Measure the solver time saved on `examples/metakit`.
  2. **Compiled output that does not rebuild.** SQL text per dialect, prepared plans, and the Reffect native artifact (adapter plan D9) keyed by executable hash plus the compiler's identity.
- **C7. Golden hashes.** A committed fixture of a few dozen definitions with their expected hashes, and a test that recomputes them. Any unintended change to the canonical form fails this test. An intended one bumps the format version in the domain tag, which changes every hash at once and visibly, instead of silently reusing stale evidence.

**Later consumers**, each needing its own design note and a named user before it is built:

- **Durable and Sync compatibility:** a journalled operation records the executable hash of the transition it was authored against; on replay a mismatch is a typed refusal or an upcaster, never a silent run of different code. A hash does not replay old semantics by itself: that needs the old definition or a migration (`#579`).
- **Resume across deploys:** a resume envelope carries the machine's hash, so a client holding an older build's envelope takes over in full instead of resuming against changed transitions. Finer than a build id (`210-build-id-DESIGN.md`). Belongs to W7.
- **Definitions by reference on the wire:** a client names a definition by hash and the server resolves it against its own manifest.

*Done when:* that plan's Phase A exit; and for content addressing: one hashing module with no second implementation left; the golden-hash test in CI; a rename of a definition shown as a rename by the manifest diff; a body change to a derived operation changing the hash of every caller in a test; both consumers of C6 running on `examples/metakit` with the time or work saved recorded.

### W5. Two small languages and the flagship slice

*Needs:* W3. *Tier:* Sonnet, with a default-model review of what the exercise exposed.

`#649` §9: "a good public API is best tested by building reusable languages with it".

1. **An integer language** with checked overflow, one reusable function and a JavaScript interpreter: the reviewer's ceremony exercise, compiled, with its line count recorded against W3's budget.
2. **A language that is not expression-shaped** (a route or configuration grammar), to find out where the architecture stops generalising. It decides `syntax.grammar`'s fate (W3). Prefer the language stage 2 needs over an invented one: the successor needs its own router (`docs/direction.md:250`), so the candidate is a typed route language, a union of routes with Schemas for parameters and search and one parser and printer held to agree by a law. Record what it shared with expressions (contracts, laws, refusals) and what it could not (nodes, readers): that is the evidence for §9.3 row 40.
3. **The flagship, non-UI slice** `#645` asks for: a reservation or inventory rule with an invariant, a guarded write and a custom operation; one definition read by evaluation, a SQL lowering, the checker and an agent-readable description, with an explicit list of what each reader does not support.
4. **A third-party fixture** (`#597`, 2026-11-23): a custom operator declared outside the package, used in a child transition's guard, lifted into a parent, compiled for SQLite first without its lowering (the refusal must name the operator, the target and the transition) and then with it.

5. **Phases** (§5.2), in three stages, each usable alone:
   1. **Probe** the two open risks: the inference type test, and what a write under a non-current variant does today. Record both in §9.3.
   2. **Phases over a literal field**: `phase`, `from`, `to` and `choose` in `metakit/machine`, several transitions per message in `Machine`, the generated state diagram, the reachability checks and the phase-by-message table. No kernel change. The example is the dialog of §5.2 with `phase: Schema.Literals([...])` and the draft as an ordinary field. Reachability needs a start, and a machine has none today: `Machine.make` takes `{ state, transitions }`, and `Prove.machine` proves that each step keeps the invariant, not that the first state has it. So "if *I* holds at startup and every guarded transition preserves it" (`docs/blog/2026-11-28-beyond-components.md:127`) has no one checking its first half. Decide §9.3 row 38, then: the start is checked against the state Schema and its invariant where the machine is defined, and "a phase no edge enters" means no edge and not the start.
   3. **Phases with payloads**: the `replace` way of writing, through admission (§4.3), then the tagged-union form of the same dialog, with the phase-scoped invariant proved and the SQL constraint emitted.

   *Tier:* judgement for the API shape and for `replace`; ordinary for the diagram and tables. *Done when:* the §5.2 dialog compiles with no annotations and no casts; the impossible state is a type error to construct; `Prove.machine` proves the phase-scoped invariant; the diagram and table are generated in a test; every reader either reads `replace` or refuses it by name.

6. **Two languages sharing one derived operation** (`#597`, 2026-11-27: a pricing language and a UI or TEA language over one derived operation, each with its own interpreter), and, in the third-party fixture of step 4, **a signature-compatible but non-commutative implementation** whose counterexample blocks a law-driven rewrite (`#597`, 2026-11-23), so evidence tied to an implementation is shown to matter.

Every place one of these needs a cast, a private import or a repeated signature is a defect in the toolkit, filed and fixed, not worked around in the example.

*Done when:* all four exist under `examples/metakit`, compile without casts, and run in CI; the list of what each exposed is written into the inventory.

### W6. Targets

*Needs:* W4. *Tier:* per the adapter plan.

1. **Prepared against interpreted** (`#645`'s open box): cold preparation, warm evaluation, memory. Report before making `prepare` a default anywhere.
2. **The Reffect adapter**: Phase B of the adapter plan.

*Done when:* that plan's B4, with its findings document.

### W7. The successor spike

*Needs:* W1 for step 1; for steps 2 and 3 also W5 step 5 (stage 2) and W12 items 1, 2 and 14 (§7). *Tier:* the default model for the design note; Sonnet for the slice.

The direction (maintainer, 2026-11-28; [`docs/direction.md`](../direction.md)): the successor is its own runtime and renderer on MetaKit and Effect, not an adapter onto Effect UI. This supersedes the 2026-11-26 comments on `#612` and `#644` that made Effect UI the first integration target. Effect UI is the baseline to beat and a source of ideas.

This workstream is the bridge from stage 1 to stage 2: a plan and one measured slice. The rest of stage 2 (`#612` phases P2 to P5) and stage 3 are outside this plan.

1. **Write `docs/design/successor-PLAN.md`** to the standard of this plan. Read `#612`, `#635`, `#637`, `#643` and `#607` whole. Read Effect UI's source at a pinned commit, and check every claim `docs/direction.md` makes about it against that source. Read `packages/successor`, `packages/ssr` and `packages/surface` as the starting material, and the LEDGER's missed gates as the starting evidence. Cover every section of `docs/direction.md`'s stage 2: fine-grained performance, rendering on more than one target (`#637`, and the four meanings of "capability" to rename first), and routing, data and the server (parallel reads, single-flight mutations from declared footprints, streaming, branches). Set measurable gates before any code.
2. **One vertical slice**: the keyed cart of `#612` (or `domains-plus`, where measurements exist; decide in §9.3), with phases (§5.2), binding-level updates, a named derived subtotal maintained incrementally, and a cold resume. The resume envelope carries the machine's definition hash (§5.1; W4's "resume across deploys"), and a page whose hash differs from the build's takes over in full instead of resuming: `docs/direction.md:38`, "a resumed page knows whether its code is still the code it was rendered with". One Message of the slice stays an ordinary TypeScript handler (`Transition.opaque`), so the fallback is measured too (`docs/direction.md:278`).
3. **Measure against the baseline `#643` defines**: the same behaviour in idiomatic Effect UI (`h.lazy`, keyed children), not a weakened one. Report cold start, bytes shipped, update latency, cost of derived values, memory, and type-check time, with counts of view calls, projection evaluations and DOM mutations per update. The speed thesis is fine-grained rendering end to end (`docs/direction.md`, "Performance"): the repository's own measurements of 2026-11-10 found drawing under half of a slow frame and derivation most of the rest, so the grain must reach derived values, and the fixture must include costly ones. Upstream reports 0.7 to 1.1 ms per update on 1,000 rows, so also measure 10,000 and 100,000 rows on a slowed CPU. What the aims add (`metakit-AIMS.md`, aims 4 and 7):
   - **A second baseline: idiomatic Solid.** The goal as last stated is "faster than Solid and more correct than Effect UI" (`docs/blog/2026-11-28-beyond-components.md:25`, `:339`; `#612`, 2026-11-28 19:29, gate E: "idiomatic optimized Solid"). Effect UI alone does not test it.
   - **The count gate, not only counts reported** (`#612` body §10; `docs/direction.md:159`): change one row's quantity among 1,000 and require one text patch, the changed totals, zero sibling-row evaluations and zero root view calls, on a fresh mount and on a cold resume.
   - **The preserved case** (W12 item 3): a transfer between two rows with a displayed total, reporting evaluations of the total. Zero is the claim; Solid re-runs the memo and finds it equal.
   - **A small page**, where an index may cost more than a redraw (`docs/direction.md:160`), and one workload chosen to be unprofitable (`#612` 19:29, gate E).
   - **The two resume bars by name**: under 20 kB of script before the first press and under 200 ms of blocking, both missed by the first attempt (§2.2). `docs/blog/2026-11-28-beyond-components.md:267`: "clearing those budgets on a real page is an early gate". Which gates block a release and which are recorded is §9.3 row 35.
4. **Say what MetaKit still lacks for the successor**, found by building the slice, and feed it back into this plan's ledger.

*Done when:* the plan exists; the slice runs; the measurements are published with their method; each gate is met or recorded as missed with what was decided.

### W8. Documents, skill and release

*Needs:* W3 and W5. *Tier:* Sonnet, with a cold-reader pass by an agent with no context.

1. **Standalone documentation** (`#645`, `#649`): the minimal language, adding a second interpreter, composition, supported targets and their limits, progressive adoption from plain Effect Schema, and a lightweight runnable demo or playground of the smallest language (`#649` acceptance 11). Each to `docs/agents/writing-docs.md`: one page, one job; the first 150 words name the reader's problem; every snippet compiled.
2. **A profile and conformance matrix and a divergence register** (`#649` §5), modelled on Reffect's `native-divergences.md`: per reader, what is equal, what is refused at compile time, what is not yet tested.
3. **The skill**: row and reference updated, version bumped.
4. **Release** under the final name, **after W10**. Extraction to its own repository stays last (`#598`, 2026-11-20), after the import graph is acyclic and the bundle guardrails hold.

### W9. Tooling

*Needs:* W3. *Tier:* Sonnet.

1. **T15**: index functions, operations and languages; derive `dependsOn` from the definitions instead of hand-written strings; settle the path-format probe.
2. **A CLI** over the index (`#646` P0 lists one; nothing claims it).
3. **Vite, editor, DevTools, MCP** only after a consumer inside the repository asks for one. `#646`'s own order is diagnostics-only first.
4. **The rest of `#646`'s P0 and P1, which no step held**: incremental invalidation of the index (a clean rebuild equals an incremental one; a stale snapshot is detected); extraction of definitions from TypeScript source without executing project modules (§3.2 settles "no source transform" for evaluation, not for tooling, so record which reading holds in §9.3); SARIF output and a verification exit policy for the CLI; a tooling extension registry for custom languages; the DevTools protocol; provenance (origin of a reference) kept out of fingerprints, which §5.1 already says for names and positions. Each waits on step 3's rule: a named in-repository consumer.

### W11. Build common things, and fix what building them shows

*Needs:* W1–W9. *Tier:* judgement (choosing what to fix and how); ordinary (each build and each fix). Added by the maintainer, 2026-11-28: "build common things to exercise DX, correctness, design, and use that experience to add missing features, fix bugs, improve design, smooth rough edges."

W5 builds two small languages to test W3's design. W11 builds the software people actually write, with only the published entries and documents, and treats every stumble as a finding.

1. **Pick the builds**, about eight, each small enough to finish in a day and together covering every entry point: a shopping cart with prices, discounts and stock (rules, aggregates, SQL); sign-up and checkout forms with cross-field validation (`Fn` contracts, refusals shown to a person); a role-based permission check served to a page and to a database query (policies, SQL lowering, the prover); an order or ticket workflow with states and allowed moves (machines, transitions, `Prove.machine`); a feature-flag and pricing-rules engine an operator edits at run time (the portable codec, the interpreter, untrusted programs as data); a booking calendar with overlapping intervals (domain Schemas, temporal obligations); a dashboard of derived totals over related rows (relations, the dependency graph, incremental reads); and a small custom language with its own operations (`Operation`, `Language.complete`, `/language/sql`). A ninth, for the fallback (`docs/direction.md:278`: 31 of 39 Messages of `domains-plus` could be declared, and the rest must not be a cliff): one of the builds above with two of its transitions written as ordinary TypeScript (`Transition.opaque`, `Expr.opaque`), logging what each analysis then says and whether the report names what was lost. Record the list with what each must exercise in `docs/design/metakit-DOGFOOD.md`.
2. **Build each one cold**: an agent that has not seen the source, given only the README, the guides and the skill reference, writes it as a runnable example under `examples/metakit/` with tests. It keeps a log as it goes: each place it guessed, read the source, wrote a cast, repeated ceremony, met an error that did not name the thing, the reason and the fix (rule 6), or found something it needed missing.
3. **Probe correctness while building**: for each build, run its rules through every reader it can reach (evaluation, SQL on both dialects, the checker, the prover) on generated inputs, and compare with the reference. A disagreement is a defect, filed in §6 with a probe.
4. **Triage the logs** into one table in `metakit-DOGFOOD.md`: missing feature, defect, design problem, rough edge (ceremony, naming, inference, an unclear error), documentation gap. Each row gets a severity and a fate: fixed (commit), filed (issue), decided (§9.3 row), or rejected (with the reason). A missing feature is built when two builds need it or one needs it and nothing in plain TypeScript or Effect does it (§4.3); otherwise it is recorded with what would make it earn its place.
5. **Fix by the usual recipe** (§0): a design question goes to §9.3 and is decided by §9.1; a defect gets a failing test first; a rough edge is fixed where it is (a better error, a default, an inferred type) rather than documented around. Breaking changes are allowed (0.x), each with a changelog line.
6. **Build again**: after the fixes, a fresh cold agent rebuilds two of the builds from scratch. Compare the logs: casts, guesses, source reads, ceremony lines and unclear errors per build, before and after.

*Done when:* every build runs with tests and no cast; every log row has a fate; the rebuild's counts are lower than the first build's on every measure, or each that is not has a recorded reason; CI is green. W10 then audits the package as it stands.

### W10. The full audit

*Needs:* W1–W9, W11 and W12. *Tier:* judgement. This is the last workstream and gates the release.

Everything before this fixes what was known. W10 looks for what was not, across the whole package as it then stands, in six dimensions. Each has a method that produces evidence, not an opinion.

| Dimension | Question | Method | Passes when |
|---|---|---|---|
| **Soundness** | Can any reader give an answer the reference does not? Can a claim act without evidence? Can a guarantee be lost? | Extend W1's generated agreement test to every reader on its supported fragment: prepared, residualize, judge, PGlite, SQLite, the interval checker, Z3 (a solver "proved" must hold on the generated inputs; "refuted" must replay through the evaluator). Rerun W2's composition table. Fuzz the codec and bundle decoders with malformed input. Re-derive each law-driven rewrite's precondition. Put opaque terms and `Transition.opaque` arms into the generated machines and check each analysis (`Graph.analyze`, `pruneStatic`, `Transition.can`, `Transition.commutes`, the checker, and W12's footprint, impact and reachability once built) widens for them (`#612`, 2026-11-28 15:41: "unknown/opaque information must remain unknown, not be interpreted as an empty footprint"). | Zero disagreements over a recorded seed and count; no rewrite fires without evidence under the default policy; every cell of the composition table passes; no analysis answers for an opaque term as if it read or wrote nothing |
| **Correctness** | Does each function do what its name and doc comment say, on every edge? | Run every mutation spec (`pnpm mutate` per spec, several names per run) and account for each survivor. Run the `semantics.md` test, the corpus, and the examples' unit tests. Trace each public function against the edge list of `CLAUDE.md` ("empty, missing, duplicate, out-of-order, called twice"). | Every survivor has a written reason; every doc-comment claim checked is kept |
| **De-slop** | Is anything dead, duplicated, restated, or wrong while looking finished? | Apply the De-slop list of `CLAUDE.md` file by file: unused exports (an export nothing imports and the inventory does not list as deliberate), wrappers that only forward, options nobody passes, comments that restate, copied helpers, quiet fallbacks, tag comparisons the checker cannot see, `null` or `undefined` for absence. Re-take the inventory's counts and compare. | Each count is at or below its target (below), and each remaining instance has a reason on the line |
| **Type safety** | Does any public type promise what nothing enforces? | List every cast in `src` with its justification; none may sit on a public boundary without a test that would fail if the promise broke. No `any` in emitted declarations (the existing declared-any check). A type test with a positive and a negative case for every export, and a type mutation for each. The T3 pattern (a declared type the body does not satisfy) tried against every constructor that takes a Schema and a body. | No unjustified cast; no export without a type test; no constructor that types an unchecked value as checked |
| **Inference** | Does a call site work without annotations, and does a mistake fail where it was made? | For every public constructor, a test that calls it with no type arguments and no annotations and asserts the inferred type. For each common mistake (wrong path, wrong operand kind, missing implementation, write to an input), a `@ts-expect-error` test on the line of the mistake, not three calls later. Declaration emit across modules for every example (the `#640` class). Type-instantiation counts and check time on the representative files, against W3's budget. | Every constructor infers; every listed mistake errors at its line; counts within budget |
| **Developer experience** | Can someone who has never seen MetaKit build with it from the documents? | A cold run: an agent with no context and only the published documents builds W5's integer language and the flagship slice; every stumble, wrong guess and cast is recorded. Every refusal and thrown error collected into one table and judged against rule 6 (names the thing, the reason, the fix). The ceremony count of the smallest language against its budget. A cold-reader pass on every document. | The cold run finishes with no cast and no question the documents do not answer; every message in the table passes rule 6 |

**Baselines for the de-slop and type-safety counts** (from the 2026-11-28 inventory; W3 sets the targets):

| Signal in `src` | Today |
|---|---|
| Casts of any kind (` as <Type>`) | 892 in 110 files (`fn.ts` 54, `artifact.ts` 35, `machine.ts` 32) |
| `as unknown as` | 53 |
| `as never` | 8 |
| Non-null assertions | about 271 |
| `throw new Error(` | 122 |
| `._tag ===` comparisons | 21 |
| `default:` in a `switch` | 3 |
| `: any` | 2 |
| Source files over 20,000 characters | 17 |

**How it is run.**

1. **Three independent auditors per dimension**, one from each model family (the coordinating Claude session on the default model, Gemini, Codex), each given the code and the dimension's question, and none given this plan's conclusions or each other's findings. Split the package by area so no auditor holds more than it can read whole.
2. **Merge and verify.** Each finding is settled by a failing test, a compile error or a probe before it is believed. A finding two families report independently is prioritised; one that cannot be reproduced is struck with the reason.
3. **Fix** by the recipe in §0, most severe first.
4. **Audit again** the areas that changed. Stop when a round finds no High and no Medium. After three rounds with High or Medium findings still appearing, stop fixing one by one: that pattern means a design problem, not a list of bugs. Record it in §9.3 and decide by §9.1 what to redesign or narrow, then tell the maintainer what was found and decided.
5. **Record** in `docs/design/metakit-AUDIT.md`: the seed and counts of every generated run, every finding with its fate, every survivor's reason, the before and after of each count, and what was not examined.

*Done when:* the last round finds no High or Medium; the audit document is committed; CI is green. Then, and only then, W8 step 4 (release).

### W12. Asks the issues make that no workstream held

*Needs:* W1, W2 and W4 (§7: no new surface before them). *Tier:* judgement. Added 2026-11-28 by the issue audit (`docs/design/metakit-ISSUES.md`), which found these live asks in `#612`, `#635`, `#598`, `#647`, `#648`, `#649` and `docs/direction.md` with no step. Every item starts as a **design note and an admission under §4.3** (every reader's answer, two consumers, cost, what would remove it), never as code. An item may end as *declined, with the evidence that would reopen it*; that is a result. W12 sits beside W5 and W7 in §7 and is audited by W10 for whatever it builds.

1. **Incremental maintenance of derived values, with stated laws.** `docs/direction.md` names it as the fourth thing the successor needs from MetaKit, and the plan held only three. `packages/remote/src/maintained/` and the deltas in `/aggregates` exist and are not general. Design: per-operator delta rules and the algebra each needs (group, monoid, semilattice: `#598` 2026-11-20), the law `maintain(D(M), delta) = D(apply(M, delta))` (`#635`, 2026-11-26), a fallback to recomputing where no law holds, a cost model, and a differential test of every maintained result against a full recompute on the W1 generator. Evidence kinds stay separate (rule 4). Two consumers: Remote's `maintained/` rebuilt on it, and W7's derived subtotal. The design covers three things the later statements add: **structured results**, a filtered, mapped or sorted list whose change is a keyed delta (insert, remove, move, one field), since "reconciliation after full computation … is not IVM" (`#636`) and the 100,000-row case is a list, not a sum; **auxiliary state** (the index a `min` needs after a removal), which enters the equivalence test (`#635`, 2026-11-26); and **a rule generated from the operator's declared algebra**, "not a hand-authored duplicate aggregate" (`#612`, 2026-11-28 19:29, gate C).
2. **Footprints.** A transition's reads and writes as *exact*, *must-read*, *may-read* and *unknown*, usable by `/graph` for dependency indexing without running the transition (`#612` body and 2026-11-28). Check what `can.ts`, `graph.ts` and `machine.ts` already compute, then write what is missing.
3. **Semantic impact of a write on a derived value** (`#612`, 2026-11-28 19:29): classify a write against a derivation as disjoint, preserved, constant, delta, residual, conditional, recompute or unknown, with `preserves`, `delta`, `specialize` and `simplify` as the questions. Also net-zero writes and sequence fusion, which must keep observable commit semantics. It builds on item 1 and on `residualize`. A query over rows is a derived value too, so the same answer is `reaches(write, query)` decided from declarations (`docs/direction.md:241`; today `reaches` has one caller, a diagnostic: `#581`); Remote is the second consumer. **This item does not end as an unmeasured decline**: it is the mechanism the 2026-11-28 post rests "faster than Solid" on (`docs/blog/2026-11-28-beyond-components.md:137-177`, "compiler-proven preservation is next"). *Done when* (`#612` 19:29, gates A and D): for a transfer between two integer fields and a total over both, and for a reorder and a count, the answer is *preserved*, with evidence a reader can check, under exact arithmetic only; an instrumented test shows the preserved value evaluated zero times across the step; a conditional (`flag ? a : b`) whose value is unchanged while its reads change still sees the next write to the newly read path; a float sum and an out-of-range sum answer *recompute* or *unknown*, never *preserved*. If it is built and does not pay on W7's fixture, that measurement is the recorded result.
4. **A transition algebra.** Independent composition (two steps against one pre-state merge disjoint writes, and reject overlapping writes unless an explicit order is given; disjoint writes alone do not prove commutativity, so read and write interference counts), sequential composition, and choice (§5.2's `choose`). Construction-time failure for overlapping writes inside one arm (`#612` body §3). A type test that rejects an overlapping write at its line. Relates to K3, K14 and `Transition.commutes`.
5. **Typestate on `Transition`.** A transition indexed by the phase it leaves and the phase it enters, and a per-phase vocabulary of available intents (`#612`, 2026-11-28 15:05, its stages A and C). It extends W5 step 5 and waits for its stage 2.
6. **Lawful focus.** Whether a writable path needs lens and traversal laws, with absence semantics for optional and keyed focus, and what `Transition.lift` through an `Option` must say (K3, K14, K28). Decide in §9.3 whether a law table is worth it.
7. **Sharing, and `let` only as a derived helper.** The maintainer's direction (2026-11-28): `let` is built from lower-level primitives, never a kernel node, and should rarely be needed, because TypeScript already stores a reference for reuse: `const net = Num.sub(row.balance, row.held)` used three times is one object in three places, so an expression is a DAG and the author names a shared part with a plain `const`. What remains is the readers' cost, not a missing construct: a reader walks a shared node once per use (the guarded expansion of rows 21 and 22 evaluates a body three to five times), SQL repeats its text, and a hash repeats its work. So: (a) readers share by node identity, which row 42 decides from a measurement (a contracted call five deep is 4.9 million nodes as a tree and 442 as a graph): evaluation and judgement read a node object once per environment, SQL states a shared subterm once or refuses past a text budget by name, the solver names it once, and a hash is computed once per node (an evaluation memo is keyed by node and the scope and environment it is read in, never by node identity alone, and a term is never hoisted out of a branch that is not taken, since that would surface its refusal: `#648`, 2026-11-27). It needs no new node, changes no answer and adds no surface, so it does not wait for W4: it lands before A3 and C1, which would otherwise fix a format and a hash that walk the tree. *Done when:* a test builds row 42's term five deep and counts `evalNode` visits at no more than its distinct nodes; its SQL text and its hashing time grow linearly from depth one to five, or SQL refuses by name; the reader-agreement test (W1 step 4) is green on the same seed; an opaque term shared twice runs once; the time for a term with no shared node (W6 step 1's benchmark) is recorded before and after; (b) only if a build in W5 or W11 needs a binder that a `const` cannot express (a value computed from bound variables inside a `Fn`, `Rows` or `Match` scope), add `Expr.let` in the standard library as a derived form over the existing binders (`#648` #4 landed them for `Rows` and `Fn`; a `let` is an applied `Fn`), with hygiene fixtures (`#647` §4). §4.3 applies: no reader learns a new node.
8. **The authoring list of `#647` after P1**: `Syntax.fromSchema`, generator-driven authoring, interpreter visitors and folds, shrinking and generated programs in `testLanguage`, an embed-and-adapt relationship between languages, more example languages (query, workflow). Each is built only if W5's languages need it, else declined with its reason.
9. **A composed lowering pipeline with provenance, and support reports** (`#649` acceptance 5 and 6, its §6): one composed lowering that says which stage refused and where a term came from, and a `supports` report per reader (unsupported, unknown, evidence). W4 A2 is the profile half.
10. **Traces and read traces** (`#648` #9, P2): which branch an evaluation took and which paths it read, for explanation. Budgets landed for `Fn.iterate` only.
11. **Migration as a transition** (`#598`, 2026-11-20): a stored-data migration written as a transition and checked by the prover from the old invariant to the new, and the pre-flight SQL. Needs Entity's upcasters; a design note decides whether it is MetaKit's.
12. **The abstract-interpretation proposals of `#598`'s 2026-11-20 comments**, each built, declined or already present (`abstract/zone.ts` exists): Galois soundness conformance, a bounded fixed-point loop, blame on `Top`, witness shrinking, vacuity cores. §9.3 row 27.

Items 13 to 16 were added by the aims audit (`docs/design/metakit-AIMS.md`), which traced each stated aim of the project to a step and found these with none. Items 17 to 19 are `#648`'s remainder, found by the maintainer's check of that issue against the plan.

13. **Lowering to plain code, as an option** (`metakit-AIMS.md`, aim 6). The aim: "paths become property lookups, transitions become plain functions… A counter never ships a math engine" (`docs/blog/2026-11-28-beyond-components.md:205`); `#649` §7; `#635` ("optional lowering pipeline"); `#612`, 2026-11-28 15:41. The plan held `Interpreter.prepare` and its benchmark (W6 step 1) and nothing past an expression. Design note first: what a pass declares (the profile it accepts, the profile it emits, what it preserves, when it declines), and the harness, which exists in part (W1's agreement test): a lowered step gives `evaluateStep`'s outcome on generated inputs, the value, the refusal and its reason, the writes in order and the emitted records, or the pass is not used. Constraints every source repeats: the reference runs with no build step (rule 10); output is built as data, never by `eval` or string substitution; a production page ships no inspector, solver or unused tree; a pass that cannot show equivalence falls back. Who owns the passes is §9.3 row 36. *Done when:* the note and row 36 are decided; if MetaKit's, one transition with a guard, two writes and an emit lowered to a plain function, held by the harness, with its bytes against the interpreted step recorded beside W3 step 8's cold-step floor.
14. **What can still happen, and what it needs** (`metakit-AIMS.md`, aims 7 and 8). The aim: "the server sends only the state that reachable transitions can read" (`docs/direction.md:35`); code split by Message (`#608`). `Graph.analyze`, `pruneStatic` and `resumePaths` answer for bindings given all transitions. Missing: (a) **the reachable set**, a conservative fixed point from the Messages a page can send, through each transition's emitted records to the Messages they can cause and through phases to the arms that become available (`#612` body §7; `#607`: "a guard, command outcome, or newly mounted slot can introduce a dependency that never appeared in the initial HTML"); an emit says nothing today about what may answer it, so the design decides how that is declared; an unknown widens to every transition; (b) **the slice per reachable transition**: the paths its guard, writes and affected derived values read, which is what must ship for it to finish locally, and the operators it calls, which is its code (rule 14); (c) **the slice a principal may see**: (b) under a policy, with a path a guard reads and the principal may not see reported, never shipped (`#612` body §7: "never embed a private operand in a residual, manifest, attribute, trace, or client chunk"); (d) **closure** (`#636`): whether a derived value can be kept up to date from the slice alone, or the slice widens. *Done when:* for the machine of W5 step 5 and for a keyed list, a test compares the reachable set with the set reached by walking generated message sequences (the analysis is never smaller); a closed dialog's confirm arm is absent from the slice until an arm into it is reachable; an opaque arm widens the slice to its declared reads, or to everything; a private operand in a reachable guard is a named refusal.
15. **Merging under an invariant** (`metakit-AIMS.md`, aim 9). The aim: "whether two edits commute is decided from their declarations" (`docs/direction.md:244`), and beyond commuting, which operations reconcile without coordination and which need one authority (`docs/blog/2026-11-28-beyond-components.md:247-253`; `#612` body §8: "enable offline writes only for operations with a declared conflict policy"). `Transition.commutes` and `/pairs` answer order. They do not answer the post's example: two reservations of the last item commute and together break `stock >= 0`. Design: for a pair of transitions and the machine's invariant, one of *safe together* (each admitted against the same state, both applied, the invariant holds: proved), *needs an order or an authority* (with the state that breaks it), or *unknown* (owed a test, as `/pairs` owes one today). First probe whether `pairs.ts:73` ("a pair on disjoint state … commutes by construction") counts reads as well as writes (`#612` 19:29: "never infer commutativity from disjoint writes"). Consumers: Sync's per-operation conflict policy and `/store`. §9.3 row 39. *Done when:* the two-reservations pair is refuted with its state; two edits of different fields are proved safe; an undecided pair is listed as owed.
16. **Scenarios generated from a machine** (`metakit-AIMS.md`, aim 3). The aim: "deriving statecharts, dependency graphs, and model-based tests" (`docs/blog/2026-11-28-beyond-components.md:306`); `#612`, 2026-11-28 15:05 ("scenario generation from bounded reachable traces"); `#612` body §10 (a full-state reference "over generated reachable traces"). Entity has `Walk` and `Scenario`; nothing generates message sequences from a MetaKit machine's own edges and guards. It needs the start state (W5 step 5, row 38) and is the oracle items 13 and 14 test against, so it comes before them. *Done when:* a seeded generator yields admitted and refused sequences for the §5.2 dialog, covers every edge of its phase-by-message table or names the edge it could not reach, and shrinks a failing sequence.
17. **Structured values** (`#648` P1 #5 and its 2026-11-27 comment): construct and project a product (struct, tuple) and introduce a sum (a tagged variant) over Effect Schema as expressions, the shape Reffect's `Make`/`Get` has, with branch-local narrowed references in `matchTags`; and operations over more than scalars where a build needs them. Related to §5.2's `replace` (row 13): one mechanism, not two. Every reader handles a structured term or refuses it by name.
18. **Short-circuit control flow as derived helpers** (`#648` P1 #6): `and`/`or` keep database (Kleene) logic and evaluate both operands; where an author wants JavaScript-style short circuit, a standard-library constructor derived from `If`/`Match` with an explicit null policy, and a test that a refused operand in the branch not taken does not refuse.
19. **The cross-project fixtures** (`#648`, 2026-11-27): tagged `Match`, structured construction, nested bindings, a shared DAG, a contract-bearing call, and an invalid claimed law, each compared with the reference on every reader it reaches, with negative compile tests. Law-driven normalisation and e-graphs (`#648` P2 #9) are not before W10; reopen when evidence gating and reader parity hold and a build needs a rewrite the current rules cannot do.

*Done when:* each item has a design note, an admission decision in §9.3 and either its code with the usual tests and mutations or a recorded decline. Which items gate what: `docs/direction.md:109` makes item 1 one of the four things the successor needs; W7's slice also needs items 2 and 14 (binding-level updates and a cold resume are in its step 2); item 3 gates the speed claim and has its own "done when" above; item 16 gates the tests of items 13 and 14.

---

## 9. Decisions

### 9.1 How a decision is made

The maintainer's instruction (2026-11-28): whenever this plan needs a decision, record it, and have Fable (the coordinating Claude session on the default model) research it and decide.

1. **Record it first**, as a row in §9.3 with status *open*: the question in one sentence, where it came up (a step, a defect, a builder's report), and what is blocked on it.
2. **A builder never decides.** If Gemini or Codex meets a choice the brief did not settle, it stops and reports the choice; it does not pick one and carry on. Say this in every brief.
3. **Fable researches**: reads the source and the designs in §3.2 (a settled decision is not reopened without new evidence), probes what can be probed, and looks up what the databases, Effect or the upstream project actually do. A decision made from memory of how a library behaves is not researched.
4. **Fable decides and writes it down** in the same row: the decision, the alternatives rejected and why, the evidence (file and line, a probe's output, a source link), and what would change it. Then the work continues. No list of options is handed back.
5. **A decision that shapes a published API** also gets a line in the changelog and, where it is large, a design note.

Two things stay with the maintainer, because they cannot be undone or are his to own: anything published or sent outside this repository (an npm publish, a post on another project, a deploy), and anything he has already decided. Those are confirmed with him, not decided for him.

### 9.2 Decided

| Decision | Reason |
|---|---|
| **The package is published as `@doeixd/metakit`** (maintainer, 2026-11-28: "might have to be"). The name is free on npm; `metakit` is another project's. Treat it as the working name: the rename is one mechanical commit in W0 step 7, across 16 packages' `package.json` and every `from 'metakit…'` import, and the publish itself waits for W10 and the maintainer's go-ahead | `metakit` is taken; a scope the maintainer owns needs nothing claimed |
| **`NUL` and `NaN` (K6): follow what Postgres and SQLite do**, then make `semantics.md` say exactly that. W1 step 2 probes both databases for a NUL in a `CASE` label and for null-safe equality over NaN, and records the outputs here before changing code | §3.2: "the meaning SQL has wins" is a settled decision, and K6 is an instance of it |
| **The successor (`#612`) is its own runtime on MetaKit and Effect, not an Effect UI adapter** (maintainer, 2026-11-28; `docs/direction.md`). The order is MetaKit, then the successor, then Foldkit Plus rebuilt on it. This reverses the 2026-11-26 comments on `#612` and `#644`, and an earlier row of this table that followed them | Foldkit became Effect UI and the maintainer does not want to build on that implementation. A transition as data, not as a function, is the decision the rest follows from |
| Fix before build: W1 and W2 precede any new surface | §3.4: five review rounds, each finding Critical or High items after the feature landed |
| The corpus is written after the kernel defects are fixed | It freezes answers another repository copies |
| Checked is the default; trusted is opt-in by name (W2) | A guarantee that must be opted into is lost in composition |
| `Fn` and `Operation.derived` converge (W3) | Today contracts and identity are mutually exclusive |
| Definition-time errors throw; data-dependent failures are typed (rule 11) | The current mix (T14) makes callers guess |
| `syntax.grammar` needs a second consumer or leaves | Rule 4.3 |
| The older MetaKit plans are closed as history | Their status tables contradict each other |

### 9.3 Register

Decisions the plan already knows it will need. Each is decided by §9.1 when its workstream reaches it; add rows as questions arise.

| # | Question | Arises in | Status |
|---|---|---|---|
| 1 | Is the unchecked form ever the default? (A symbolic `Fn` call carrying its precondition; rewrites requiring evidence.) The plan's leaning is checked by default; the cost on call-site ergonomics and on existing callers is not yet measured | W2 step 2 (T2, T8) | open |
| 2 | How `Fn` and `Operation.derived` converge: one constructor, or a derived operation that accepts a function with contracts | W3 step 2 | **decided 2026-11-28 (Fable): a derived operation is a name given to a function, and the function is the only home of the contract.** `Operation.derived({ id, version, definition, args: p => [p.balance, p.amount], nulls?, claims?, foreign? })`. `definition` is any `Fn`, with its `where`, `ensures` and intermediate obligations; its parameter Schemas are the argument Schemas and its `.returns(schema)` is the result Schema, so `returns` leaves the spec and a function without one throws at definition (rule 11). `args` replaces `paramOrder` and names the parameters by reference (rule 22). A call keeps every contract: `implementation` runs `definition.runChecked` against the evaluating table, and `expandDerived` inlines the function's own guarded call (row 21) under the strict-null wrapper, leaving the call unexpanded where that guard cannot be stated and never throwing for a literal a call would refuse (`derivedOperation.test.ts:27-39`). The second argument and result guard (`operation.ts:939-957`) is deleted, so a call and its expansion refuse from one mechanism, which is T1's root. `Fn` and `Operation.define` keep their shapes. T14, implied: `nulls` is optional and `'strict'` in `define` as in `derived` (211 uses of `'strict'` against 37 of `'own'`); `Claims` compares Schemas by `Type`, since a function's type keeps `Schema.Codec<R>` only. Rejected: one constructor, an `Fn` with an optional id or `define` with an optional body (a primitive operation has no body, every combinator result at `fn.ts:1259-1647` has no id, so it would be two optional halves; a function with identity puts a `Call` where §3.2 settled that `Fn` inlines and adds no operator; `Fn` takes any Schema by name, an operation scalars by position, `operation.ts:252-256`); `define` with positional `where`, `ensures` and `body` (a second contract implementation beside `fn.ts:763-866`, `878-985` and `Prove.fn`); keeping the refusal at `operation.ts:732-740` (identity or contracts, §9.2); `paramOrder` strings (rule 22; `inventory.md:759`) or the declaration order of `Fn.params` (TypeScript sees no tuple in key order, and integer-like keys reorder); `returns` in both places (they can disagree). Probe: today `derived` throws "definition cannot carry where/ensures/obligations"; a prototype over `Fn.params({ balance, amount }).where(balance >= amount).returns(Bounded).ensures(result <= balance)` gives, for `balance 10, amount 30`, `failed: probe.transfer@1: [metakit/fn] where contract failed` through the checked run and `unmatched: no case names "fn: where"` through the guarded call, both give 70 for `100, 30`, and the guarded call lowers to SQLite as nested `CASE WHEN … END` with no `ELSE`; a custom filter cannot be stated by the guard and is still refused by `runChecked`; `args: p => [p.balance, p.amount]` infers `readonly [typeof Bounded, typeof Schema.Int]`, rejects a third argument and `p.amont` on their lines; `typeof Bounded` and `typeof Schema.Int` are one type, and `Claims<[Bounded, Bounded], Schema.Codec<number>>` refuses `commutative` until the comparison is by `Type`. Cost: a checked call is 2.85µs against 1.46µs; the expansion repeats the body once per result rule and per `ensures` (five times in the probe); ten test files and two skill references change (`derived` has no importer outside tests, `inventory.md:692`). T-ceremony: a derived operation loses `returns` and no longer needs an unnamed twin to hold its contract. Would change it: row 10 deciding a hash replaces `id@version` (then a name is metadata on the function and `derived` keeps only `args`, `nulls` and `claims`); a measured hot path, as row 21. |
| 3 | Does `Language` earn its place over a plain object of operations once T6 and T11 are fixed | W3 step 2 | **decided 2026-11-28 (Fable): yes, as an optional vocabulary that builds no table.** `Operation.implementations(name, ...bindings)` is the one way to build a table; `language.implement` and `language.implementSome` are removed. The exhaustive check is what `Language` earns, and it becomes a check of a table: a table's type says what it binds (`OperationImplementations<K>`, `K` the `id@version` of each binding), and `Language.complete(language, table)` returns the table unchanged, fails to compile naming each missing `id@version`, and throws the same at definition (rule 11). A partial table is one not passed to `complete`. A derived operation is bound by listing `Op.implementation`; `Operation.implement(op, fn)` refuses a derived operation by type and by throwing, which keeps T6 (`operation.ts:568-584` has no such guard today). T14, implied: the value is data (`families`, `operations`, the default lowerings of T11) and what works on it is a function taking the language first, as `compose` and `restrict` are: `Language.complete`, `Language.describe`, and the lowering check and law obligations behind the imports W3 step 4 gives them, each the same shape as `complete`, so `/language` reaches neither SQL lowering nor `temporal`. Nothing requires a `Language`: every reader takes a table and `Artifact.registry` takes operations. Rejected: a plain object instead (nothing refuses a duplicate `id@version`, `language.ts:161-173` at `0bbf6050a`; `Artifact.registry`, `dualLanguage`, `testLanguage`, `restrict` and `describe` take the value; rule 5's "valid in a language" needs one); `language.implement` as the builder with `Operation.implementations` unexported (a `Language` for one operation; `/language` on every page that evaluates a custom operation; 32 files outside MetaKit's source call `implementations`, 10 call a language's `.implement`; its record keys are four of the 107 string-named slots, `inventory.md:745-748`, where a binding names its operation by value); both, as today (T6 was two builders disagreeing about a derived operation); a record builder over a plain object in `/operation` (string keys again, and a second table shape); a run-time check only (a missing implementation is already `unsupported`, but only on the path evaluated). Probe (`tsc -b`, scratch `test-d`): a table of `int.add` passed to `complete` for a language of three fails on the argument's line with `missing the following properties … "int.mul@1", "int.neg@1"`; the whole table compiles; a table typed without its bindings is refused. T-ceremony, now compiled (the ledger guessed nine statements): the smallest three-operation language is 5 imports, 7 statements and 27 lines with `Language.make` and `.implement`; 4 imports, 6 statements and 28 lines after, 25 once `nulls` defaults (row 2). `Language.make`, the family level twice and the `/language` import go; `Operation.implement(…)` per operation arrives. Cost: one type parameter on `OperationImplementations`; the flags example, nine test files and the guides that show `.implement` change. Would change it: W5's two languages showing the record's contextual typing is missed (then the record form replaces the list, keyed by references, still one builder); `syntax` leaving under row 4, which leaves `Artifact.registry` as the only taker and reopens the plain list. |
| 4 | Does `syntax.grammar` stay | W5 step 2 decides by use | open |
| 5 | Which files split where, and the byte, instantiation and ceremony budgets | W3 steps 5 and 8 | open |
| 6 | What `T1`'s fix is: leave a checked call unexpanded, or return its refinements beside the expansion | W2 | open |
| 7 | Whether a builder may commit for single-file steps, after the first delegated steps show how each agent behaves | §8.0, after W0 | open |
| 8 | Is Effect's `SchemaRepresentation` enough to be a Schema's identity, or what must MetaKit add | W4 step C2, after its probe | open |
| 9 | How a call reaches its derived operation's body for hashing: the descriptor carries the definition, or a table is supplied. Leaning: the descriptor | W4 step C3 | open |
| 10 | Whether a derived operation still needs a hand-written `version` once it is named by its content. Leaning: keep `id@version` as the name people read and the wire reference; the hash decides sameness | W4 step C3 | open |
| 11 | Where stored evidence lives for C6: a committed file, the CI cache, or both | W4 step C6 | open |
| 12 | Phases: the names (`from`/`to`/`choose`, `replace`), and whether the builder is a callback on `Machine.make` or a separate constructor | W5 step 5 | open |
| 13 | Whether `replace` is a new way of writing or `Transition.set` accepting a record of field expressions when its target is a struct. Leaning: a new way, since its commute and idempotence properties differ from a scalar `set` | W5 step 5, stage 3 | open |
| 14 | Whether an optional Effect UI interoperability adapter is worth keeping, now that the successor is its own runtime | W7 step 1 | open |
| 17 | The successor's first application: the keyed cart of `#612`, or `domains-plus` where measurements exist | W7 step 2 | open |
| 18 | The successor's name and package names (`foldkit-successor` is a placeholder) | W7 step 1 | **decided 2026-11-28 (maintainer): MetaKit UI.** Package names follow it in W7 step 1. |
| 15 | Where a variant's typed reference comes from: an accessor derived from the phase path (`phase.Closed`), or the variant's own Schema value passed as the reference. Leaning: the derived accessor, as `msg.Increment` is in `#612`; one way, not both | W5 step 5 | open |
| 16 | Arm selection in `#612`: declaration order with each arm excluding its predecessors (disjoint by construction), or unordered arms whose disjointness the prover must show. Leaning: the first, with the prover reporting an arm that can never fire | W5 step 5, W7 | open |
| 19 | K6: screen, or narrow the document? | W1 step 2 | **decided 2026-11-28 (Fable): screen.** Probe (PGlite 0.5.11, `node:sqlite`): Postgres errors on a NUL in any text parameter or `CASE` label, SQLite stores and matches it; Postgres has `NaN = NaN` and `NaN IS NOT DISTINCT FROM NaN` true, NaN above every number and distinct from NULL; SQLite binds NaN as NULL (`NaN IS NULL` is 1, `NaN = NaN` is NULL). The databases part, so MetaKit refuses: `Match` refuses a subject holding a NUL (`unportable`), a NUL case label throws at build, and `eq.is`, `eq.isNot`, `eq.in` refuse NaN (`non-finite`) as `eq.equals`, `eq.among` and `ord.*` do. Rejected: narrowing the document, which leaves evaluation answering where Postgres cannot, and disagreeing with `abstract/values.ts` `refusesNaN` and `sqlLowering.ts` `literal`. A NaN `Match` subject is not screened (labels are text; both databases take `ELSE`). Would change it: dropping a dialect. |
| 20 | K4: the shape of `Transition.Refused` | W1 (K4), adapter step A1 | **decided 2026-11-28 (Fable):** `Refused` holds `why: Transition.Why`, a `Data.TaggedEnum` of `Input`, `Supplied`, `UnknownMessage{tag}`, `Guard{answer: false \| null}`, `GuardRefused{refusal}`, `Evaluation{refusal}` (the first collected) and `Unwritable{target, detail}`; `reason` and `message` are getters derived from it with today's wording. Callers branch with `Transition.Why.$match`. Rejected: A1's `cause: 'input' \| …` plus `Option<Refusal>` (a string literal invites `===` branching; `cause` shadows `Error.cause`; an `Option` that is some for one cause is a fact the union already states); folding a refusing guard into `Guard` (discards the refusal, the defect itself). Would change it: a consumer that needs which write or emit refused. |
| 21 | Is the unchecked form ever the default? (T2, T8, T13) | W2 step 2 | **decided 2026-11-28 (Fable): no.** An absent rewrite policy applies no claim; the opt-out is the value `Expr.RewritePolicy.trusted`, and `RewritePolicy.verified(evidence)` needs evidence for the exact descriptor, bound implementation and claim, which `checkOperation` now returns (`tested`) for claims that held; public `foreignEvidence` is removed. A symbolic `Fn` call returns its body under a refusing guard (a `Match` with no fallback: `unmatched`, naming the contract) for parameter Schemas, `where`, `returns` and `ensures`; literal arguments are decoded where the call is built; `f.bare(args)` is the unguarded body. `Interpreter.runFn` always checks; its `checked` option is removed. This reverses the default W1's K2 kept (it was documented, not decided). Probe: guarded call refuses `9000+9000`, SQL writes `CASE` without `ELSE`; `runChecked` 7.3µs against 6.9µs; a guarded two-rule result evaluates the body three times (82µs against 7.2µs). Rejected: #648's opt-in checked path (lost in composition, defect class 5); a null-returning guard (null is not a refusal); a new refusing node (§4.3: existing nodes do it). Would change it: a measured hot path, which justifies a binding node or proof-carrying removal of the result guard. |
| 22 | T1: how an expansion keeps the call's refusals | W2 | **decided 2026-11-28 (Fable): expand under the row-21 guard; leave unexpanded what it cannot state.** Each argument's and the result's Schema rules (`Expr.rulesOf`) guard the inlined body with a `Match` that has no fallback; an `isInt` check is discharged by `isIntegerTerm`; a call with any other unread check stays a call, which SQL refuses by name. No kernel addition. Probe: call refuses `Op(9000, 9000)`, old expansion gives 18000, guarded expansion refuses and both dialects write `CASE` without `ELSE`. Rejected: never expanding a checked operation (every contracted operation loses SQL and proofs); refinements beside the expansion (wrong under `coalesce`, an untaken branch and `any`/`every`); a `Refuse` node (36 files match on node kinds). Cost: the body once per result rule plus once, bounded by `maxNodes`. Would change it: as row 21. |
| 23 | T4: how the caller's implementations reach child evaluation in `Machine.each` | W2 | **decided 2026-11-28 (Fable): `Opaque.run(env, foreign)`.** Every reader that runs an opaque passes the table it holds (six call sites); `Machine.each` hands it to the child guard, emits and step. The rewrite policy needs no route: evaluation rewrites nothing. A refused child guard is returned, not read as no match. Rejected: an `Each` node kind (§4.3; every reader); closing over options at dispatch (`Transition.step` and `can` on a lifted transition never pass through dispatch). Would change it: a second thing an opaque needs, which makes the parameter a record. |
| 24 | How SQL keeps rule 1 where an operator reads NULL as a value (W2 review finding 1) | W2 | **decided 2026-11-28 (Fable): refuse by name, by polarity.** Lowering carries how a result is observed (`truth`, `falsity`, `value`); an operand that may refuse (`!cannotRefuse`) under a position that reads its NULL is `SqlUnsupportedError`: `null.coalesce`, `null.isNull`, `eq.is`, `eq.isNot`, `eq.in`; `bool.or` outside `falsity`, `bool.and` outside `truth`; the subject of a `Match` with a fallback; an `any`/`every` test outside `truth`; the test and value of every other fold. A contract guard lowers as `CASE WHEN cond THEN body END`, its condition in `truth`. Probe (`node:sqlite`, `n*n` refused at 1e8): `or(big, n>0)`, `not and(big, n<0)`, `coalesce(big, true)` and a fallback `Match` select the row; `and(big, n<0)`, `not or`, `when(big, …)` do not. Rejected: documenting the exceptions (a reader answering where the reference refuses); a (value, refused) pair for every term (every operator, both dialects, both renderers). Would change it: a real filter blocked, which justifies a refusal predicate at absorbing positions only. The `SET` position is K21 (#675). |
| 24a | Decision 24 blocked real filters | W2 | **amended 2026-11-28 (coordinator, by row 24's own "would change it").** Building row 24 refused `or(tag == 'x', rank == 2)` over a plain `Schema.String` and `Schema.Number` (decision 19: NUL text on SQLite, NaN on Postgres may refuse), which is the commonest filter there is (`packages/entity/src/conformance` and four `remote-drizzle` test files). So: where SQL can state when an operand is refused, lowering computes that condition (`refusedSql(node)`: a NUL text column on SQLite, a NaN number column on Postgres, an operand or result past ±(2^53−1), a contract guard's failed condition, propagated through strict operators) and wraps the absorbing operator as `CASE WHEN <refused> THEN NULL ELSE <expr> END`, so the NULL above it is a refusal again; only where no such condition exists (a custom operation, an opaque term) does row 24's refusal by name stand. The polarity exemptions stay (no wrap needed under `and` in `truth`, `or` in `falsity`). |
| 25 | Does an expression ever read a clock (`time.today`, `time.now`, which `#601` lists)? §1 says no clock inside an operation, and calendar arithmetic exists on dates; so the question is whether "today" is an operator, or always a value the caller supplies as a field. Evidence to weigh (aims audit, aim 10): prediction, branching and replay need a step to be a function of its inputs, and `#612` (2026-11-23 14:15) says "time, randomness and external results enter as recorded inputs"; Remote already captures a write's time once and sends that number (`ops-4-captured-now-DESIGN.md`). Blocks closing `#601` | `#601` audit, W12 | open |
| 26 | Is incremental maintenance a kernel concern (delta rules beside the operators' reader tables) or a standard-library one (`/aggregates` extended, with laws declared per operation); and does Remote's `maintained/` move onto it | W12 step 1 | open |
| 27 | Which of `#598`'s 2026-11-20 abstract-interpretation proposals are built, declined or already present (Galois soundness conformance, a bounded fixed-point loop, group and semilattice tags on aggregates, blame on `Top`, witness shrinking, vacuity cores) | W12 step 12 | open |
| 28 | Do overlapping writes inside one transition fail at construction (`#612` body §3), or only where a guard cannot separate them; and what is the sequencing form (`#612`, 2026-11-28) | W12 step 4 | open |
| 29 | Do the tooling items of `#646` that read TypeScript source (extraction without executing modules) conflict with §3.2's "no source transform", which concerns evaluation only | W9 step 4 | open |
| 30 | How a `Rows` node carries its reading, now that the installer goes. `Rows` stays a node kind: §3.2 and `metakit-kernel-convergence-DESIGN.md:172`, `:599` settle that a `Call` cannot ask a test of each element and a call taking a function is opaque to readers, and nothing new reopens it. Open is the form. Leaning: the node holds a fold descriptor with its evaluation and its partial judgement, as a `Call` holds its `Op` (`node.ts:164`), so nothing is installed and a page pays only for folds it builds. To measure before deciding: the bytes a transition's list fold then carries for judgement it never runs (today `loadRowsEvaluation` leaves `partialRows` out, `ops/rowsLoad.ts:33-34`); whether the portable codec can rebuild the descriptor on decode (`artifact.ts:993` calls `loadRows` there today) | W3 step B3 | **decided 2026-11-28 (Fable): the node holds its reading, both halves, as a `Call` holds its `Op`.** `Node.Rows` gains a required field `reading: Node.RowsReading`, a record of `evaluate(rows, source, env, at, foreign)` and `judge(rows, partialEnv, reader, lookup, foreign)`: the signatures `ops/rowsReading.ts:16-22` and `partialRows` (`ops/partialRows.ts:62-68`) have today, with the `RowsReader` type moving to `node.ts`. `ops/rowsReading.ts` becomes one constant and one constructor with no `let`: `rowsReading` (`evaluate` from `ops/rowsLoad.ts:12-31`, `judge: partialRows`) and `rows(parts)`, which is `Node.Rows({ ...parts, reading: rowsReading })`. `ops/rowsLoad.ts` is deleted, and `/build` exports `rows` where it exported `loadRows`. `evalNode` (`ops/eval.ts:190`), `judge` (`ops/judge.ts:277`) and `residualizeNode` (`ops/residualize.ts:31`) call `rows.reading`, so a term built by one copy of the package is read by another. Every constructor calls `rows`: `ops/arr.ts:389`, `relation.ts:190`, `foldChecks.ts:66`, the codec's decode (`artifact.ts:1103`) and entity's `expr/relation.ts:102`; `expr.ts:791` and `can.ts:26` only lose their call. A node made from a node keeps that node's `reading`: `Node.mapRows` copies it, and so do `abstract/lists.ts:67` and entity's `expr/operator.ts:265`, which build a `Rows` today with no load at all. `Node.Rows({...})` without `reading` does not compile, so B3's hand-built node passes `rowsReading`. `Node.key` and the wire leave the field out: encode names each field it writes (`artifact.ts:567-578`) and decode rebuilds through `rows`, whose modules `/artifact` imports already (`artifact.ts:17`). Static readers read the fields as before. Rejected: the readers importing `ops/rows` and `ops/partialRows` themselves (no state and the smallest change, but a page that judges an `eq` then carries both, +4,465 B minified and +1,569 B gzip on `judgeNode`, which `scripts/test/publishedBuild.test.ts:339-365` and B3's done-when forbid); `evaluate` on the node and `judge` imported by `ops/judge.ts` (the same cost on every judging page); `evaluate` alone on a list fold, as `loadRowsEvaluation` gives today (two kinds of `Rows` node, and the probe shows it is already a defect); a descriptor per fold in place of the `fold` string (rule 14's end state, but 61 reads of the string in `src`, every reader table is keyed by it, and which folds remain is row 31's; `reading` is per node, so B5 can hand each fold its own with no change of shape); a private installer (rule 9). Probe (a test importing `node`, `ops/eval`, `ops/judge` and `ops/arr` alone): a hand-built `Node.Rows` evaluated first throws "a Rows node was read before its reading was loaded"; the same node evaluates to 2 once `Arr.any` has built another; that `Arr.any` node through `judgeNode` over a known list throws the same error, because a list fold loads evaluation only (`ops/arr.ts:388`) and `/build`'s `judgeNode` loads nothing. So the answer depends on what was built earlier, and one public path is broken today. `Data.taggedEnum`'s constructor keeps an extra field, `Node.mapRows` drops it (`node.ts:459-475`), and `Node.key` is unchanged by it. Bytes (esbuild 0.28.2, minified then gzip -9, `effect` external): `evalNode` and one operator 6,873 and 2,954; with `Arr.any` as today 13,410 and 5,383; with `partialRows` kept 17,345 and 6,826; `judgeNode` and one operator 27,276 and 9,570; `judgeNode`, `Arr.any` and both halves 34,972 and 12,229. Cost: a page that folds a list and never judges carries the judgement, +3,935 B minified and +1,443 B gzip, of which `partialRows` is 1,451 B and 2,455 B is the `opLaws` table that `foldLaws` reads two rows of (`ops/laws.ts:106-119`). A page that also judges (`Transition.can`, `Expr.judge`) pays nothing new, nor does one with related rows, which loads both today (`relation.ts:189`). Three test files drop `loadRows()`; entity changes two files. Would change it: a page ceiling in `scripts/test` tripped by the 1.4 kB (then `foldLaws` states its two absorbing values without importing `opLaws`, which leaves 1,451 B, before any ceiling moves); B5 splitting `ops/rows.ts` by fold (each fold's constructor then passes its own `reading`); a third kernel reader that must run a fold (it joins `RowsReading`). |
| 31 | The minimal set: which of the 50 operators, 10 folds and 12 ways of writing are primitive, and whether folds reduce to fewer (`every` from `any`, `count` and `sum` from `reduce`) without losing the prover's any-number-of-rows result for sums (`#598`, 2026-11-20: sums and counts are a group, `min`/`max`/`every` are not). Of the seven node kinds, `Lit`, `Path` and `Call` are the formation rules themselves and `Rows` and `Opaque` are settled (§3.2, row 32), which leaves whether `If` is a `Match` on a boolean (`#680` §3: one branching idea): on paper both give null for a null subject and pass a refusal on (`ops/eval.ts:60-90`), and they differ in the refusal for an ill-typed subject, in the SQL written and in what the checker learns from a condition. The answer is B5's table; no number is set in advance | W3 step B5. Blocks W4 A3, A4, C7 (operator ids enter the bundle, the corpus and the hashes) | open |
| 32 | Is `Opaque` a kernel node kind, or code an adapter owns. For kernel: `#598` (2026-11-20, "`Opaque` remains first-class") and `#648` ("an explicit opaque boundary"); `Node` is a closed union every reader matches exhaustively, so no layer outside can add a kind; it is what keeps rule 2's `Unknown` honest. Against: its `run` needed a second parameter within a week (row 23), and a custom operation with no lowering is refused by name by the same readers. The narrower question: can `Opaque` become a `Call` of a custom operation over its declared reads, leaving six kinds (the convergence design, `:230`, rejected the reverse direction: an operator as an `Opaque` loses its arguments and its wire name). Leaning: stays, until a probe shows `Transition.opaque` and the store's revision write (same note, `:258`) can be said as calls | W3 step B1 | **decided 2026-11-28 (Fable): `Opaque` stays a kernel node kind and `Transition.opaque` a kernel constructor; seven kinds.** `Node.Opaque` (`node.ts:380-385`), `Expr.opaque` (`expr.ts:418`) and `Transition.opaque` keep their shapes, and `inventory.md` lists `transitionOpaque.ts` as `kernel`. It is the kernel's one statement of "code no reader sees into", and it passes §4.3. Every reader answers it: evaluation runs it (`ops/eval.ts:185`); judgement runs it once its declared reads are known and leaves it open otherwise (`ops/judge.ts:264-275`); the checker drops the fact by name (`abstract/state.ts:460`); SQL refuses it by name (`sqlLowering.ts:1589`), as the codec does (`artifact.ts:530`); a fold body refuses it where it is built (`ops/arr.ts:362`). It has consumers in four packages: `machine.ts:268`, `:409`, `:445`, `:481`; `transitionLift.ts:88`; entity's `expr/primitive.ts:113` and `writeTransition.ts:202`, `:284`; `guard/src/check.ts:29`; seven `Transition.opaque` steps in `mixins-ui`. Rejected: `Opaque` as a `Call` of a custom operation over its declared reads, which would leave six kinds. A `ForeignOp` is the opposite contract: named, versioned and without an evaluator, "since a page and a server may hold different implementations" (`node.ts:219-223`), with scalar arguments and a scalar result. An opaque term is anonymous, holds its function and returns whatever a path holds. Probe: a foreign call whose implementation returns a struct is refused `ill-typed: expected a text, got object`, where the opaque term gives the struct; one that throws is refused `failed`, where an opaque term's throw propagates, which `Transition.opaque` relies on for a write its `writes` do not name (`transitionOpaque.ts:120-127`, rule 11); with no table it is refused `unsupported`, so every lift (`machine.ts` builds its opaque terms per lifted child) and every store's revision write would mint an `id@version` and thread a table to each `step`, or register one (rule 9); judged over a fully known environment, an opaque term with no declared reads stays `Unknown` ("residual contains opaque term"), where a call runs as soon as its arguments are known. Making the call fit needs a fourth value kind in every reader's `kindOf`, a mode that throws and an evaluator on `ForeignOp`: `Opaque` again, inside the one descriptor the codec and the hash treat as portable by name (§5.1). Also rejected: an adapter owning it (`Node` is a closed union matched exhaustively in 32 source files, so nothing outside the kernel can add a kind); opaque only as a way of writing (`Expr.opaque` is a condition and a value outside any write: `guard/src/check.ts:29`, entity's `expr/primitive.ts:113`); `transitionOpaque.ts` in the standard library (the second probe shows it could be, but it is a constructor of a primitive, re-exported at `transition.ts:49`, and a kernel module would then import a layer above it). Second probe (the boundary test with row 32's file counted outside the kernel): no new violation and no stale line, so `transitionOpaque.ts` imports public kernel names only and needs nothing from B4. `run`'s second parameter (row 23) is the table any reader that runs a term holds, not a sign of a wrong home. Cost: none in code; W4's `metakit/expr@1` has seven kinds, one of which never encodes. Would change it: a custom operation gaining structured results and a held evaluator for another reason (W12 item 17), which reopens the reduction; MetaKit UI's opaque arm (`#612` body §3) needing a footprint the node cannot state. |
| 33 | Is the interval and zone checker (`abstract/**`) kernel or a reader built on the base. It is exported from the kernel's entry today (`index.ts:27-29`) and `#598` (2026-11-20) put `eval` and `abstract` together as "Page / Core"; but it is a reader like SQL and the solver, `Transition.can` and `judge` do not need it, and it imports eight private kernel names (§5.0). Decides whether B2 treats `abstract/**` as inside the door, and where `/policy`'s `ordered` comes from | W3 step B1 | **decided 2026-11-28 (Fable): a reader built on the base, not kernel.** The sixteen modules of `abstract/` leave the kernel list and get an entry of their own, `@doeixd/metakit/abstract`, exporting `Abstract`, `Interval`, `Zone` and `ZERO`; `index.ts:27-29` stops exporting them, so the kernel's entry holds the primitives, the operators and the property tables. The checker sits in §5's third row beside `/prove`, and stays safe for a page that asks for it. What other entries take from it becomes public on `Abstract` (`abstract/check.ts`): `ordered` and `Slice` (`/policy`, `prove/*`), `SAFE` (`transitionCommutes.ts:26`) and `noCandidate` (`prove/lower.ts:4`), beside `AbstractState`, `abstractOps`, `collectFields` and `FieldInfo`, which it exports already. That settles B4's `/policy` row. In B2's test, `pendingKernelRows` keeps `'32'` and loses `'33'` (then the inventory says `kernel` for `transitionOpaque.ts`, lists `abstract/` outside the base, and the set goes); the allowlist gains the eleven lines below, each with its B4 item, and loses twelve. Evidence: no kernel module imports `abstract/**`. Its importers are `conformance.ts:14-15`, `policy.ts:14-15`, `prove.ts:13`, seven files of `prove/`, `transitionCommutes.ts:26-27` (for `/pairs`) and the re-exports; `evalNode`, the step, `judgeNode`, `residualizeNode` and `Transition.can` run without it, and `scripts/test/publishedBuild.test.ts:245-250` already keeps `abstract/` off a dependent's page. `#598` (2026-11-20) lists "Page / Core: `eval` + `abstract`" among "environment-split packages" that each implement `Record<OpId, …>`: where a reader may run, and a reader's table, not the calculus. Rule 1 names two reference readers, and an analysis that "may only weaken toward `Unknown`" is by that rule not one of them. Probe (the boundary test with row 33's files counted outside the kernel): eleven new violations over eight names, `present`, `isFiniteNumber`, `isText` (`ops/kind`), `isInteger`, `textChecksOf` (`ops/textChecks`), `isShift`, `roundHalfEvenBig` (`ops/mulScaled`) and `applyForeign` (`ops/eval`), in `abstract/fields`, `fits`, `lists`, `mulScaled` and `rowOf`. Each name is already a B4 row for `/fn`, `sqlLowering`, `prove/shape`, `domain/fixed` or `/interpreter`, so the checker needs nothing of the base that the other readers do not. Twelve allowlist lines go stale: the two module-state lines of `abstract/` (that check is the kernel's) and the ten imports of `abstract/unordered`, `fields` and `support`, which the test sees only where the target is a kernel module or an entry's file. Rejected: kernel (a static reader inside the door that neither reference reader nor partial evaluation calls: 133 kB of source in sixteen files, its eleven private imports never counted, and its table `abstractOps` inside while SQL's and the solver's are outside); outside the kernel but still exported from `.` (a kernel entry importing a layer above it, and the test's `markPublic` would count the checker's names as the base's); folded into `/prove` (`/policy`, `/pairs` and three packages use the checker with no solver). Cost: `Abstract` changes entry in `entity/src/pairCheck.ts:12`, `remote/src/maintained/coverage.ts:10`, `sync/src/metakit.ts:7` and MetaKit's documents; one `package.json` export; one inventory section. Would change it: a kernel reader coming to need an interval (a `Transition.can` that answers from bounds), which moves that code into the kernel by B4's rule and leaves the door as it is. |
| 34 | The shapes of what B4 makes public: the facts about a term (one function returning a record, or one predicate per fact; today about a dozen loose predicates across `ops/kind`, `ops/integerTerm` and `ops/textChecks`), and the name of `Fn`'s call form for stored arguments (`f.stored` is a placeholder; it sits beside `f(args)` and `f.bare(args)`, row 21). Each is a published API: type tests and Jev | W3 step B4 | open |
| 35 | What the speed aim is measured on. Settled by the sources: the baselines are idiomatic Effect UI and idiomatic Solid (`docs/blog/2026-11-28-beyond-components.md:25`, `:339`), and no number is claimed before it is measured (`#643`). Open (`docs/direction.md:323`): the fixtures, and which gates block the slice (the count gate, the two resume bars) and which are only recorded | W7 steps 1 and 3 | open |
| 36 | Who owns lowering to plain code: MetaKit, as one more reader with a target, like SQL; or MetaKit UI's build. And one plan representation or several (`#612`, 2026-11-28 15:41, leaves it open; `#635`: "prefer incremental work in those owners over a separate compiler framework"; §3.2 settles "no source transform" for evaluation). Whatever is decided, the pass contract and the equivalence harness are MetaKit's: the reference is | W12 item 13 | open |
| 37 | If the cold-step floor (W3 step 8) is above the 20 kB resume bar: does a step run on a cold page without `effect/Schema`'s decoder (a lowered step that trusts a state the server validated; a narrower check built from the Schema), does the first press go to the server while the code loads, or is the bar wrong for a page that validates. Rule 7 keeps Effect Schema the type authority; the question is what must load before the first press | W3 step 8, W12 items 13–14, W7 step 3 | open |
| 38 | Where a machine's start is declared: an option of `Machine.make`, a value supplied to `Prove.machine` and the reachability checks, or the state Schema's own default. Today none exists (`machine.ts`, `prove/machine.ts`), so the first half of the induction and "reachable from the start" are unchecked. A model with no start stays a valid machine | W5 step 5 (stage 2), W12 item 16 | open |
| 39 | Is safety under merge decided per pair by the prover from the invariant, or declared per operation as a conflict policy and then checked; and is it MetaKit's (`/pairs`) or Sync's with MetaKit supplying the proof | W12 item 15 | open |
| 40 | Does a language of another shape (a view vocabulary with its lowerings, `#637`; a route language) use the operation and `Language` machinery, or its own representation sharing only contracts, laws and refusals. Rule 8 leans to the second; `#637`'s open decision 2 asks "how much of lowering can be represented using current MetaKit algebra APIs vs. a thin view-specific structural IR". W5 step 2's route language is the evidence | W5 step 2, W12 item 9 | open |
| 41 | What a bound reference is. Today it is a `Path` whose head is the binder's name among `Env`'s fields, kept apart by three mechanisms (§5.0, "One binder, three mechanisms"). `#680` §3 asks for a lexical binder identity apart from external paths, with canonical scope indices on the wire and no process symbol serialized; Reffect's kernel does this with symbol identities. Candidates: (A) the fold holds an identity and a bound path names it, so nothing is renamed when terms compose and no field name is reserved; `Node.key`, the hash and the wire write the binder as its level, by traversal; (B) the node holds the level itself, so structural equality is free and a term moved under another fold is shifted, as `freshenRows` renames today; (C) names stay, made unique by the builder. Leaning: (A), because it is the only one that deletes all three mechanisms and the reserved field name, and (C) keeps a second namespace inside the first. To measure before deciding: what `Node.key` costs when it must number binders (it is structural today, and equal folds built apart are equal for free); how the 48 reads in 16 files change, SQL's alias and the checker's row slice among them; that an environment extended under an identity cannot be reached by any path a Schema field can spell | W3 step B3(b); before W4 A3 and C7 (the binder's wire form enters the bundle and the hash) | open |
| 42 | How a term used more than once is read once. `#680` §3 and its acceptance ask for a shared term graph and an acyclic named definition measured against substitution, and warn against a `Let` or a named call added for looks | W12 item 7; rows 21 and 22 ("would change it: a measured hot path") | **decided 2026-11-28 (Fable): readers share by node identity; no `Let` kind, no named-call kind.** A term is already a graph: a builder that uses a value twice holds one object twice. Evaluation and judgement keep, per evaluation, the outcome of a node object in the environment it was read in, filled only when the node is reached, so an untaken branch is still never evaluated; SQL states a shared subterm once or refuses past a budget by name; a hash is computed per node object. The acyclic named definition exists and stays the one way to name one: a call of a derived operation (row 2) is one node per use, and evaluation runs its body once through the checked run. Probe (a temporary test over `Fn`, `Num`, `Ord` and `Expr.evalResult`; `f` adds 1 to a bounded integer; composed `f({ x: f({ x: … }) })`): with `returns` alone, depths 1 to 5 walk 99, 1,177, 13,035, 143,473 and 1,578,291 nodes and hold 79, 152, 225, 298 and 371 distinct objects; with `where`, `returns` and `ensures`, 119, 1,771, 24,899, 348,691 and 4,881,779 against 94, 181, 268, 355 and 442; `f.bare` is 3 to 11; evaluation at depth 5 takes 188 ms and 546 ms. Three deep is past the codec's `maxNodes` of 2,048 if it counts by walking (`artifact.ts:39`, `:343-348`; not probed). Rejected: a `Let` node (a kind every reader must learn, 36 files match on kinds, and rows 21 and 22 refused a new node for the same job; the maintainer's direction of 2026-11-28 is that `let` is a helper); a named call edge in the kernel (a second way to say what a derived operation's `Call` says); stating the guard so the body appears once (a `returns` or `ensures` rule reads the result, so the body is written twice at least and the factor per level stays above one); leaving it to `maxNodes` (a contracted call three deep is ordinary code). Cost: a map per evaluation, unmeasured on a term with no sharing; item 7's done-when records it. Would change it: that cost showing on the benchmark of W6 step 1 (then only a node built by a guarded call is remembered); SQL unable to state a shared subterm in one dialect (then expansion stops at a budget and the call stays a call, which SQL refuses by name, row 22); a build in W5 or W11 needing a binder a `const` cannot say (item 7(b)) |
| 43 | Does the portable form carry sharing: a table of nodes referred to by index, or a tree. A tree makes row 42's term exponential on the wire and against the decode limits, and makes "hash a node once" impossible for whoever recomputes a hash from the bytes (C1 writes the rules for them). Leaning: a node table in topological order, which is still one term and not a second AST (rule 8). To probe: whether `encodeExpr` refuses the three-deep term today; the size of both forms for the corpus's ordinary terms | W4 A3, C1 | open |

---

## 10. What each issue needs to close

| Issue | Closes when |
|---|---|
| `#648` | W1 and W2 done; decision 2 (its #7) built; its #6 (control flow versus logical operations) is K5 and K6 plus the `semantics.md` test and W12 item 18; #4's sharing and binder names are W12 item 7 and W3 B3(b); #5's structured values are W12 item 17; #8 is W3 and W4's profile; #9 is K7, W4 and W12 item 10; P0 #2's escape hatches are W3 B1; the cross-project fixtures are W12 item 19 |
| `#645` | W4 (codec fixes, bundles, corpus), W5 step 3 (the slice), W6 step 1 (benchmarks), W8 step 1 (documentation) |
| `#579` | Its WP3 (fingerprints), WP4's `diff` and WP5 (a manifest and one real consumer) are W4 steps C1–C7. WP1, WP2 and the rest of WP4 (shared facts, Block composition, graph queries) are not in this plan |
| `#647` | W3 (alignment, `grammar`'s fate) and W5 (the test languages) |
| `#646` | W9 |
| `#649` | W3 (P0, P1), W4 and W8 step 2 (P2), W6 (P3), W5 and W8 (P4) |
| `#597` | W5 step 4 (the third-party fixture) and W3 (algebra as a plain family) |
| `#598` | It is the umbrella; close it last, when the others have |
| `#612`, `#635`, `#637`, `#643` | Stage 2 (`docs/direction.md`). W7 writes their plan and one measured slice; they are not closed by this plan |
| `#644` | No longer the path. Close it, or narrow it to an optional interoperability adapter (§9.3 row 14). The maintainer's to post |
| `#673` | The tracking issue of this plan and of W0. Closes when W0's "done when" holds (CI green, one operator count held by a test, every old plan marked, every High and Medium defect filed) and W0 step 7 (the rename) is in; the plan itself stays open work in W1 onward |
| `#650`–`#657`, `#661`–`#670`, `#672`, `#674`, `#676`–`#678` | Each is one ledger entry (K1–K8, T1–T12, K19, K20, K22–K24). Per §8's status tables the fix landed with a test and a killed mutation: close each after reading its commit (the Id beside each issue in §6 names its row) |
| `#658`, `#659`, `#660` | K16, K17, K18: W4 steps C1–C3, with their golden-hash test (C7) |
| `#675` | K21: W6 (writes must not store a value evaluation refuses) |
| `#671` | The Low entries: K10–K15 are fixed (`a22d54725`); K25–K28, T14–T19 stay. Closes when each is fixed, struck or moved to a W3/W4/W12 step |
| `#645` (addition) | Its acceptance 4 (declaration emit of composed languages) is W3 step 10 |
| `#612`, `#635`, `#636`, `#637`, `#643` | As above; the stage-1 asks they make are W12 (items 1–6, 9, 10) and W5 step 5; their runtime asks are stage 2 |
| `#598` | Its live stage-1 asks are W3 step 11, W12 items 11–12, W8 step 4; close last |
| `#597` | Adds W5 step 6 (two languages sharing a derived operation; a non-commutative implementation blocks a rewrite) |
| `#601` | The operations it lists exist; closes when §9.3 row 25 (the clock) is decided |
| `#646`, `#647`, `#648`, `#649` | Their remainders beyond the rows above are W9 step 4, W12 items 7–10, and W8 step 1 (a demo) |
| `#649`, `#598`, `#648` (the base) | `#649` P0's "one-page kernel/derived-layer boundaries" and its acceptance 1 (canonical primitives named) are W3 step B1; acceptance 2 (languages on public APIs with no custom global state) and §9's "ordinary definitions using the same public toolkit" are B2–B4, then shown by W5. `#598`'s "tiny, decidable calculus" and `#648`'s "keep the kernel small" are §5.0, B3 and B5 |
| `#680` | Its calculus is §5.0's four formation rules. Its one-page spec, inventory mapping and derivation catalog are W3 step B6; its binding model and scope tests are row 41 and B3(b); its shared graph and named definition measured against substitution are row 42 and W12 item 7(a), with the wire's half in row 43; its derivability test is §4.3 with the four classes; its one branching idea is row 31 (`If` against `Match`); its three small languages are W5 steps 1, 3 and 5; its Reffect adapter is W6; structured values and short circuit are W12 items 17 and 18. Not taken, each with its reason where named: a transition as a derived contract (§5.0); a `Let` or a named-call node (row 42); an `Algebra` or `Law` value of its own (row 3 keeps `Language` as the optional vocabulary; rule 4 and the property tables hold evidence apart from claims). Closes when B6's done-when holds and rows 41 to 43 are decided and built |
| `#607`, `#608`, `#612`, `#635`, `#636`, `#643` (stage-1 parts found by the aims audit) | Not closed by this plan. What they need from MetaKit beyond W12 items 1–6: the reachable set and the slice (`#607`, `#608`, `#612` body §7, `#636`'s closure) is W12 item 14; lowering and its equivalence test (`#635`, `#612` 15:41) is item 13; merge safety (`#612` body §8) is item 15; generated scenarios and a start state (`#612` 15:05) are item 16 and W5 step 5; the Solid baseline and the count gate (`#643`, `#612` 19:29) are W7 step 3 |
| `#600`, `#580`, `#581`, `#606`, `#607`, `#679`, `#480`, `#634`, `#376`, `#148`, `#149` | Not MetaKit's: Entity, Remote, Surface, mixins or the successor runtime (stage 2). `#600` has MetaKit items already landed (its prover pass); the rest is Entity and Remote. The plan does not close them |

---

## 11. Sources

- **Design notes read whole** (by research agents, each reporting line ranges): `metakit-unification-PLAN.md`, `-LEDGER.md`, `-HANDOFF.md`, `metakit-phases-2-6-PLAN.md`, `metakit-kernel-convergence-DESIGN.md`, `metakit-phase-6-DESIGN.md`, `478-479-483-185-64-expr-contracts-DESIGN.md`, `601-expression-standard-library-DESIGN.md`, `metakit-checked-operations-DESIGN.md`, `metakit-declared-update-DESIGN.md`, `metakit-fn-PLAN.md`, `effect-integration-PLAN.md`, the five `*-REVIEW.md` files, `metakit-next-slice-PLAN.md`, and `packages/metakit/README.md` and `docs/`.
- **Issues read whole, body and comments:** open `#597`, `#598`, `#612`, `#635`, `#637`, `#643`–`#649`; closed `#611`, `#613`–`#633`, `#638`–`#642`; referenced `#479`, `#480`, `#579`, `#580`, `#600`, `#601`, `#607`, `#629`, `#634`, `#636`; PR `#610`.
- **Code:** a package inventory (entries, exports, closures, consumers, tests, mutation specs) by reading and grep; two independent reviews, one of the kernel and one of the toolkit layer, each tracing its findings in the source. The entries marked **Read** in §6 were re-read for this plan.
- **Issue audit (2026-11-28, after the work of W1 and W2):** every issue about MetaKit, open and closed, and every comment on one, read against this plan; the table is `docs/design/metakit-ISSUES.md`. It added K25–K28, T18, T19, W3 steps 10–11, W5 step 6, W9 step 4, W12, §9.3 rows 25–29 and the §10 rows after `#644`.
- **The base (2026-11-28, at `f61149cdc`):** §5.0, rule 23, W3 steps B1–B5, P14, P15 and §9.3 rows 30–34 were written from `#597`, `#598`, `#612`, `#645`, `#647`, `#648` and `#649` with their comments, the three MetaKit posts in `docs/blog/`, `metakit-kernel-convergence-DESIGN.md`, `packages/metakit/docs/inventory.md`, and `src/node.ts`, `build.ts`, `index.ts`, `ops/table.ts`, `ops/eval.ts`, `ops/rowsLoad.ts`, `ops/rowsReading.ts`, `transition.ts` read directly. The count of private imports is a regular-expression scan of import statements, not a compiler's; the derivable-operator candidates are definitions on paper. Nothing was run against the package.
- **Aims audit (2026-11-28, at `617b4144a`):** every statement of where the project ends up (`docs/direction.md`, the posts in `docs/blog/`, `packages/metakit/docs/`, and `#597`, `#598`, `#607`, `#608`, `#612`, `#635`–`#637`, `#643`, `#644` with their comments) traced to a step; the threads and verdicts are `docs/design/metakit-AIMS.md`. It added W12 items 13–16 and extended items 1 and 3, the cold-step floor in W3 step 8, the start state in W5 step 5, the route language in W5 step 2, W7's "needs" and its step 2 and 3 additions, a ninth build in W11, a row in W10's soundness method, the §7 lines on W7 and item 3, §9.3 rows 35–40 and evidence on row 25, and one §10 row. Code was read only for what exists (`machine.ts`, `prove/machine.ts`, `pairs.ts`, `transition.ts`, `interpreter.ts`, by search); nothing was run.
- **`#680` (2026-11-28, at `dfeb5dc9b`):** the issue read whole (no comments), against §5.0, §4.3, W3, W4, W12 and rows 21, 22, 30 to 33. It added the formation rules and two entries to §5.0, the classes of §4.3, B3(b)'s tests, node kinds in B5, step B6, W12 item 7's done-when, rows 41 to 43 and a line in row 31. Read: `node.ts`, `ops/eval.ts:60-90`, `ops/arr.ts:312-350`, `fn.ts:336`, `artifact.ts:1213-1217`, `:339-348`. Run: one temporary test, the growth probe of row 42, since deleted. Reffect's kernel was not re-read; the issue's account of it is taken as stated.
- **Not done (of the first writing):** no test, build, typecheck or probe was run. The inventory's closure sizes include type-only imports and overstate what a bundle keeps. Reffect was read at `origin/master` `c3be420`; Effect UI's documentation was read in part for `docs/direction.md`; its source was not read (W7 step 1).
