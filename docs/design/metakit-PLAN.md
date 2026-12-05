# MetaKit: the plan

**Status:** Written 2026-11-28 from the source at `3694c771f`, every MetaKit design note in `docs/design/`, every open and closed MetaKit issue, and two independent code reviews. §2, §3 and §6 describe the package as it stood that day; §6 says, per defect, whether it was confirmed by reading the code or still needed a probe. What has been done since is in each workstream's status notes; the table under §8 has one line per workstream.

**Where MetaKit sits:** [`docs/direction.md`](../direction.md). MetaKit is stage 1 of three: MetaKit, then a successor to Foldkit and Effect UI built on it, then Foldkit Plus rebuilt on that successor.

**This file is the map, and the one part to read whole.** It holds how to use the plan, the rules, the order, who does the work and how a decision is made. The workstreams, the decisions, the defect ledger, the architecture and the history are files under [`metakit/`](./metakit/), listed in "Where each part lives". Step-level detail for the portable contract and the Reffect adapter is in [`598-612-metakit-reffect-adapter-PLAN.md`](./598-612-metakit-reffect-adapter-PLAN.md). The older plans (`metakit-unification-PLAN.md`, `metakit-phases-2-6-PLAN.md`, `metakit-next-slice-PLAN.md`, `metakit-fn-PLAN.md`) are history: §3 says what they decided and what they left behind. Where an older plan and this one disagree, this one is the current intent.

---

## 0. How to use this plan

- **To pick work:** read §7 (order) and the table under §8, and take the first workstream whose "needs" are met.
- **To do a step:** read §4 (the rules), then the workstream's file, then the ledger entries and the decision rows it names. Read those files, not the whole folder: a step names what it needs.
- **To fix a defect in §6:** write the failing test first, from the entry's input. If the test passes, the defect is not real: say so in the ledger and stop. Then make the smallest fix, add a mutation that the test kills, add the changelog line, and file or update the GitHub issue (a defect in our package is an issue, per `CLAUDE.md`).
- **To add anything new** (an operator, a node kind, an export, an entry point): it must pass §4.3 first.
- **Who does the work:** §8.0. Implementation is delegated to the `agy` and `codex` command-line agents; the coordinating session writes briefs, verifies and reviews.
- **Reviews:** [`metakit/reviews.md`](./metakit/reviews.md) names each kind of review (bout, mutations, Jev, cold reader, design review, reader review, security review, the close, the audit), when it applies and where its rule is written, and lists the reviews owed for work already built. A step's or an item's *Reviewed* line is a clause of its done-when.
- **The plan ends with a full audit** (W10) before anything is released.
- Every rule of the repository's `CLAUDE.md` applies. The traps files to read before touching MetaKit: `traps-types.md`, `traps-effect-4.md`, `traps-tests-general.md`, `traps-tests-mutation.md`, `traps-data-and-sql.md`, `traps-bundling-and-builds.md`, `traps-claims.md`.

---

## Where each part lives

The plan was one file until 2026-12-04. Its section numbers, rule numbers, row numbers, step numbers and defect names are unchanged, so a reference written before the split still finds its place through this table.

| Part | File |
|---|---|
| §0 how to use the plan, §1 what MetaKit is for, §4 the rules, §7 the order, §8.0 who does the work, §9.1 and §9.2 how decisions are made | this file |
| §2 where it stood on 2026-11-28, §3 history, §10 what each issue needs to close, §11 sources | [`metakit/history.md`](./metakit/history.md) |
| §5 architecture: the base (§5.0), identity (§5.1), phases (§5.2) | [`metakit/architecture.md`](./metakit/architecture.md) |
| §6 the defect ledger (K, T and P entries) | [`metakit/ledger.md`](./metakit/ledger.md) |
| §8 a workstream (W0 to W12) | [`metakit/workstreams/`](./metakit/workstreams/), one file each; the table under §8 |
| §9.3 a decision ("row n") | [`metakit/decisions/`](./metakit/decisions/README.md), one file each, with an index |
| the kinds of review, and the reviews owed | [`metakit/reviews.md`](./metakit/reviews.md) |

---

## 1. What MetaKit is for

A rule written as a JavaScript closure can only be run. To use it in a database constraint, a form, an agent's tool list or a proof, someone rewrites it, and the copies drift. MetaKit keeps a rule as data: an expression tree over Effect Schema, and a state change as a guard plus writes. One declaration is then read by many consumers.

The issues describe four end states. They are layered, and each rests on the one before:

1. **One rule, many readers.** Evaluation, partial evaluation, SQL, an interval checker, a solver, forms, JSON Schema. Each reader gives the reference evaluator's answer or refuses by name. (`#598`, `#645`, `packages/metakit/docs/why-metakit.md`.)
2. **A toolkit for small typed languages.** A language author states the terms, the operations, what they mean and what is known about them, and inherits evaluation, analysis and tooling. (`#647`, `#649`.)
3. **A portable semantic contract.** A definition can leave the process as versioned data, be fingerprinted, and be run by another implementation (SQL, native Rust through Reffect) to the extent that target's semantics justify. A definition is named by a hash of its content, so a rename costs nothing, an unchanged definition is never re-proved or recompiled, and a change marks exactly what depends on it (§5.1). (`#579`, `#645`, `#649` §8.)
4. **The base of a successor to Foldkit and Effect UI**, with its own runtime: transitions, machines, dependency graphs, incremental maintenance and resumable rendering built on the single-step core. This is the project's stage 2, and Foldkit Plus is then rebuilt on it (`docs/direction.md`; `#612`, `#635`, `#637`, `#643`). Its design ([`metakit-ui-DESIGN.md`](./metakit-ui-DESIGN.md), 2026-12-05, a proposal until rows 144 to 152 are decided) says what that base must be: an application is one value whose type is the tree of its machines' named states; a derived value is read as a stored field is; a version is an earlier version and the transitions since; work that takes time is a named state with what answers it named; and the whole application is data a function can plan, run three ways and print as modules. So MetaKit must be able to say each of those as a definition every reader reads, with nothing opaque added by its own composition (W12 items 43 to 52).

The issues pull in two directions on what MetaKit is: "a tiny, decidable calculus, not a general-purpose language workbench" (`#597`, `#598`, 2026-11-20) and "an elegant, general toolkit for crafting TypeScript DSLs" (`#647`, `#649`, 2026-11-27). This plan resolves it by layering, not by choosing:

- **The kernel is the calculus.** Small, closed, decidable, and what every reader implements. It is one primitive over Effect Schema, the expression (a path is one), and two shapes around it: the transition, built from expressions, and the verdict, a reader's answer about them (§5.0).
- **Everything else is built from the kernel's public API**, the same API a third-party author gets (`#649` §9): MetaKit's own standard library, its readers and its targets included. If a piece needs a private hook, the kernel's API is missing something; fix that instead (rule 23). This is the simplification the maintainer asked for (2026-11-28: "simplify and make the metakit implementation build on this elegant base"). It is not true of the code today (§5.0, "Where the code is larger than the base"), and W3 steps B1–B5 make it true and keep it true by a test.
- **Success is measured at the bottom**: "the simplest MetaKit language is genuinely simple" (`#649`). Today it takes five imports and nine statements (§6, T-ceremony), and some of those lines exist only because the API demands them.

What MetaKit is not, and stays not: a general programming language (no user function bodies with recursion, loops, I/O, randomness or a clock inside an operation), an effect runtime (Effect owns time, concurrency and I/O), a compiler you must run, or a global registry.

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
26. **Values never import readers** (row 141). A module that defines what a program is made of (a node, a path, an expression's constructors, an operator's descriptor, a transition, a machine) imports no module that reads one (evaluate, judge, specialise, prove, lower, print, hash, encode). Readers import values. Measured on 2026-12-04 (W12 item 41, part (a)): this is not what makes pages large today, since the page bundler already drops an unused reader; it is held as a rule of the graph and is what a chunk per Message needs. So building a term reaches no reader, a definition's reach is what it is made of, and a chunk can be cut at any definition. The import graph test holds it. *Decided 2026-12-05 (W12 item 41 b), where rules 26 and 27 met:* a value may carry its own implementation as a plain function (an operator's `impl`, rule 27), but it never carries a call into a reader module. Running a value is a reader function that takes the value, as `Transition.step(t, …)` already is and as Effect writes `Schema.decodeUnknownSync(schema)`: `Machine.update(machine, state, message)`, `Machine.dispatch(machine, …)`, `Fn.run(fn, args)`, `Policy.allow(policy, rule, env)`, `Rows.evaluate(aggregate, rows)`. A method on the value that runs it is the second way to do the same thing, and it is removed (built the same day: the debt list went from 8 edges to 1). The one edge left is `operationDerived → fnRun`: a derived operation's implementation is its definition's checked run, because a foreign implementation's `run` is handed no evaluator. It goes when `ForeignImplementation.run` is handed one, which reaches `applyForeign`'s callers and the `reduce` fold's judging path, where no concrete evaluator exists yet. A constructor's free checks (rule 28) read a term's shape and its Schemas without evaluating, so `cannotRefuse`, `integerTerm` and the keyed pin are values. A builder's error names the read or the part it refuses rather than printing the term.
27. **What is known about an operator travels with the operator.** Its implementation, kind, laws, lowering and solver sort are fields of its descriptor or modules beside it, each imported by the reader that wants that fact. No module a page can reach lists every operator; a table of all of them is assembled by a reader that needs them all, where it runs.
28. **Checking a definition is a reader.** A constructor does the checks that cost nothing and throws on those (rule 11). Walking a definition's Schemas to validate it is a function that tests, `Language.make`, `Conformance` and the tooling call, and a production page does not import it.
29. **A namespace is a module, never an object literal, and has an entry of its own** (row 141, as revised). Measured: every bundler tried keeps all the members of an object literal when one is read (`Guards`, `Condition`, `Core`, `Judge` in the foldkit packages), and esbuild, which bundles Workers, keeps a whole namespace read through a root barrel (`Expr.lit` from the root: 395,551 bytes against 15,826). A group of functions is a module of named exports, published at a subpath (`@doeixd/metakit/expr`) and imported as Effect's are (`import * as Expr from`), which every bundler tried cuts to the member read. Packages of this repository import by subpath. The shape, as built in foldkit-guard, form, entity, remote, remote-domain, sync and ssr on 2026-12-04: the members in a module of their own, the namespace re-exported from it with `export * as`, the package built one file per module (`unbundle`) so the module survives in `dist`, an entry whose own module would otherwise add the members as extra names kept as a thin file of re-exports, and the `tsdown` declaration hook that writes back a namespace sharing its name with a type. `pnpm namespaces:check` holds it, with a list of debt that may only shrink.

**A budget is of a use, with its modules named** (row 141; W12 item 41). Each use a page makes (read a path, evaluate a comparison, step a transition, judge a guard, define and call an operation, step a built definition) has a fixture, built by the page bundler and by the Worker bundler, a ceiling in bytes read from CI's build, and the list of modules it may keep, so a module that arrives in a use's closure fails by name before a byte is counted. The ceilings per entry point stay as a second, coarser net. A ceiling is raised only with the growth attributed to modules the use runs, and lowered when a use shrinks.

**A page pays only for what it runs; the examples' budgets wait** (the maintainer, 2026-12-05: "put the demos to the side until metakit UI and everything is fully built … don't care about going over … But also we should keep in mind good architectural principles … bundle sizes and tree shaking as we develop … and as we refactor the fold kit plus packages"). The examples run on upstream Foldkit, which stage 3 removes, so their first-load, Worker and CPU budgets report and do not fail until MetaKit UI runs them (`EXAMPLE_BUDGETS=enforce` turns them back on). MetaKit's own guards stay enforced: the use fixtures and per-entry ceilings above, the published-build checks that keep readers off a page, entry closures, rule 26's import graph and rule 29's namespace check. Every new module and every Foldkit Plus package refactored in stage 3 is held to rules 26 to 29 from its first commit. The habit behind them: a cost a feature adds lands only on a page that uses the feature, by carrying the code with the value that needs it (`Machine.states` carries its own lowering) rather than adding it to a module every page imports; a raised ceiling names what grew and why it could not travel with its value.

### 4.5 Process

18. Every behaviour has a mutation that a test kills.
19. Every sentence in `docs/semantics.md` has a test that would fail if the sentence were false (W1).
20. A phase ends with an independent review on the most capable model, given the diff and not the conclusions. **A review of readers is by another model family (§8.0) and takes one reader per run**: one row of the inventory's list of answering readers, with that reader's source and the reference. The reviewer writes each probe to a file before running it and logs each result as it gets it. A run that was cut off is no verdict, as rule 25 says of CI: the coordinator reruns the probes it left, and the reader is reviewed again until a run finishes (row 79).
21. A gate that is missed is recorded as missed, with what was decided because of it.
24. **A reader that answers is held to the reference by a test that can fail, before anything relies on its answer.** A reader answers when it returns `True`, a `False` with a witness, or a value. Each such reader has a generated test that compares it with rule 1's reference on adversarial inputs: null, NaN, `-0`, a NUL byte, the ends of the safe range, a list holding any of these, operands known in part, and a value its Schema rejects. A `True` is checked by evaluating the predicate on every generated environment the reader was asked about. A `True` about a transition is checked by running `evaluateStep` and decoding what it wrote against the state Schema. A witness is checked by replaying it. The generator also draws the shapes of row 78, which are those values in pairs, in places evaluation does not read, and under names the target uses itself; every test takes them from one table and fails when it drew one of them zero times. A wrong answer found any other way (a review, a build, a user) is first added as a shape that the generated test fails on, and then fixed: a hand-written case alone does not close it. What a reader declines is counted as well: where the reference shows a goal false on a generated environment and the reader answers `Unknown`, that is one more against a ceiling the test holds (row 80). The inventory lists every answering reader beside the test that holds it. A reader with no test is a defect as severe as a wrong answer, because nothing would show one. A review's approval, Jev's included, is not this test (W1 step 7; row 68).
25. **"CI green" names a commit and a run that finished on it.** A cancelled run is no verdict, and neither is a green run of an older commit. §8.0 says how a run gets to finish.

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
- **W1 steps 7 to 9 before W4's A4 and before W7's slice.** The corpus records what the readers answer, and the slice's claim is that its transitions are checked. Neither may rest on a reader that no test holds (rule 24). W3's close and W7's plan do not wait for them.
- **W1 steps 10 and 11 before W4's A4 too.** The corpus would record a reader that had stopped deciding as `Unknown`, and nothing would show it (row 80).
- **W12 item 22 before Guard's rules are rebuilt on `/policy`** (row 83). That rebuild needs no successor, so it is not held for stage 3; moving enforcement out of Guard is.
- **W2 before W3.** Fix what is wrong before deciding what to merge or remove; some fixes change which abstraction earns its place.
- **W5 is the test of W3.** If two small languages still need private hooks or casts, W3 is not done.
- **Inside W3: step 2, then B1–B6, then steps 5 and 6.** B2 (the boundary test) lands first, with today's violations listed, so the rebuild is measured as it goes. Row 41 is decided before B3(b) is built. Splitting files (step 5) before the imports are final would split them twice.
- **W3 step B5 before W4's A3, A4 and C7.** The bundle format, the corpus and the golden hashes each record operator ids and node kinds, and the corpus is copied by another repository. Removing a derivable operator after they are written changes every one of them. So does the binder's wire form (row 41) and whether a bundle carries sharing (row 43): both are decided before A3. W4's other steps (A1, A2, C1, C2) do not wait.
- **W7 builds on the base as B1 names it.** The spike may start after W1, but it imports the kernel's public entries only; a private import it needs is a row for B4.
- **W7's plan can start after W1; its slice cannot.** Step 1 (the successor plan) needs a sound kernel, not the toolkit (`docs/direction.md:304`: "the plan can be written at once"). Step 2 asks for phases, binding-level updates, a subtotal maintained incrementally and a cold resume, which are W5 step 5 (stage 2) and W12 items 1, 2 and 14, and those need W2 to W4. The earlier wording, "W7 can start after W1; independent of W4–W6", was true of step 1 only (`metakit-AIMS.md`, aim 18).
- **W12 item 3 before any claim of speed.** The post of 2026-11-28 rests "faster than Solid" on a write proved to leave a derived value unchanged (`docs/blog/2026-11-28-beyond-components.md:137-177`). W7 step 3 may measure without it, and may not report the claim as met without it.
- **W1 steps 7 to 9 and W12 items 2 and 20 before item 21 answers *preserved*.** A change plan (item 21) lets a runtime leave a derived value untouched on a reader's word, and a wrong one leaves a stale value on screen with nothing to show it. So the prover's `True` about a transition is held by a test first (rule 24), and the footprints and the receipt a plan reads exist first. Item 21 is built with item 3, not after it. Running a plan is MetaKit UI's and waits for W7's slice (row 74).
- **K29 before anything reads `Transition.commutes` as proof** (W5 step 6, W12 item 15, Sync's conflict policy). **W12 item 20 before items 13 and 14(b)**: a pass lowers, and a page ships, what is left after specialising, so the order is specialise, then take the reads, then lower (`#681` §4).
- **T21, K30 and K31 (`#702` to `#704`) before W4's A4; W12 item 23's parts (a) and (b) beside item 7(a).** The corpus records what a composed call answers, and T21 is a wrong answer. Parts (a) and (b) add no surface and change no answer but those of the three defects, so like item 7(a) they do not wait for W4. Part (c) needs items 2, 14 and 20.
- **T22 (`#706`) before W12 items 1 and 24, and before Remote's `maintained/` moves onto MetaKit (row 26).** The maintenance law says a kept value equals the value evaluated afresh, and an aggregate has two evaluators that differ on a refused row and on NaN (row 92). A delta rule tested against the wrong one is held to nothing. T22's fix adds no surface, so it does not wait for W4. Item 24's part (c), the probe of an outside engine, is research in an example and may run now; its operators are new surface and wait for W1, W2 and W4.
- **K32 (`#730`) before W12 item 21.** A change plan asks the prover about every transition against every derived value, each under a budget, and `#730` is a call the budget did not bound. The issue's case is rerun under a deadline first (ledger, K32). **P18 before W3 closes** (row 132): the bundle gate's saving is attributed to modules before the rule that explains it is relied on.
- **W12 item 38 (the hash per node, row 140) before anything else that records a hash.** Every golden hash, the corpus and every stored proof key change once when it lands, and each one written before it is written twice. So it comes before a new corpus or golden file, before item 21's stored plans and before W6. Item 37's first family and row 139 are designed with it in view, since all three reshape `operationDefine.ts` and the artifact code.
- **`#727`, `#728` and `#729` before W12 item 25; item 25 before W8 step 5 and before W11.** Item 25 gives the list functions those three add a second form and reads their prover and SQL lowerings in its done-when, so it is built on them and not beside them. Its part (a), probes and counts, adds nothing and may run now. W11's builds are written with records, so they come after; the skill teaches the functions once they exist (W8 step 5), and one interim line goes in now (W8 step 6). `rec.get` is a new operator id: it enters the corpus and the golden hashes by row 110's procedure, as `rec.make` did. Item 26's inventory follows item 25; its slice, Entity's expressions on `Rec`, is stage 3's and moves with the first slice of row 84, not before (row 119).
- **W12 items 27 to 35 (the directions of 2026-12-01), in this order.** *First, beside item 25(a), because they add no answer:* item 29's parts (a) to (c) (values from the Schema), so every later item's shapes are drawn from a Schema and not added to six files by hand; and item 28's part (a) (what `Sql.toCheck` leaves out). *Then, before item 25(b) publishes `Rec`:* item 27 (`Opt` and `absenceOf`), since `Rec.get` of an optional field reads as row 122 says and the name `Null` must not be taught and then removed; and item 28 (the checks' table), since each term it adds lowers a ceiling the record sweeps would otherwise record. These three remove whole classes of defect and of `Unknown`, which is why they come before new surface. *With item 25:* item 35 (`For`) after 25(b) and (c), inside item 25's done-when for tic-tac-toe, and before W8 step 5 and W11. *After item 25:* item 31 (the held forms; it moves item 27's `Option` onto the table), then item 30 (sets on that table; its part (c), the declared key, before item 24(b), whose operators take it); item 32 (it needs `Rec.make` of a member); item 34 after 25(c), whose two forms its combinators take, and its part (e) with item 24's order; item 33 last of them, since it reads the held forms, the checks' table and item 29's use of `examples`. *Against the corpus:* none of the nine changes what a call inside the profile `metakit/safe-int-k3@1` answers; item 28 turns `Unknown`s into answers, which the corpus does not record; if a rebuilt corpus differs, row 103's procedure applies and the difference is read before it is written. Row 129 is a decision with one small build (item 34(e)). W8 step 7 follows the items it teaches, each line with its own.
- **W12 items 55 to 58 (`#747`, row 155), in this order.** *Item 55 (a key is a value of a Schema) after item 34(e) and (f)*, whose module it widens, and with item 30, which reads the same declared key; its part (a), probes and an inventory, adds nothing and may run now. *Item 56 (a keyed list by a structured key) after item 55's parts (b) and (c), and before item 24(b)*, whose operators take the declared key, so they are written once over a key of any admitted shape. It changes the interface hash of every state Schema with a keyed list, so it comes before a further golden file or corpus that holds one, and row 103's procedure applies. *Item 57 (a region is a test on a key) with items 3 and 21, after item 20*: it is the first step of their decider and the place for a list's membership that entry 7 of "What is next" names, and an answer of *apart* is relied on only once identity law 10's test holds it (rule 24). *Item 58's inventory after item 55; its slice in stage 3* with row 84's first slice (row 156, decided). The defect the probe found in Remote's `stableStringify` does not wait for any of them.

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

Both were checked to exist on this machine (`agy` 1.5.18, `codex-cli` 0.160.0) and to list these models. Where both are out of usage, a Claude subagent builds under the same brief (W2's status).

**Division of labour.**

- **The coordinating Claude session** decides (the **judgement** tier: T1, T2, T3, T8, K6, W3's overlaps, every design note), writes each brief, reads each diff, runs the deciding checks, commits, reads CI and closes issues. It does not hand a decision to a builder.
- **Gemini and Codex build** the **mechanical** and **ordinary** tiers: a defect fix with its test and mutation, a file split, a document correction, a corpus generator.
- **A builder's work is reviewed by the other family.** What Gemini built, Codex reviews (`codex exec review`, or a review brief), and the reverse; the coordinator reads both. A model reviewing its own output tends to confirm it. A review of readers takes one reader per run and leaves its probes in files, because a long run is cut off (rule 20, row 79).
- **Alternate them** on comparable steps and note in the ledger which built what, so by W3 there is evidence of which is better at which kind of step.

**What every brief must carry**, because these agents run with all permissions in the shared tree and start with no context:

- The step from this plan, pasted, with the files it may touch and the files it must not (always: `examples/metakit/src/forma/`, the lockfile, `packages/plus` generated entries, tsconfig paths, anything another running agent was given).
- The git rules of `CLAUDE.md`, pasted, not referenced: no worktrees (never `codex --worktree`), no branches, no `git stash`, no `git checkout -- <file>`, no `git add -A`, no force push; stage and commit in one command with explicit paths. **A builder commits only as the end of the command that runs its checks** (row 7): `pnpm exec tsc -b <project> && npx vitest run <file> && git diff -- <paths> && git commit -m "…" -- <paths>`, written out in the brief with the step's own paths, so a failed check cannot be followed by a commit. A step whose paths another session also holds is left uncommitted and reported.
- The inner loop only: the one project's `pnpm exec tsc -b packages/metakit` and the one test file, from the repository root. Not the whole suite, not a build, not e2e. **One exception: a step that changes an exported type** (a signature, a Schema's type parameters, a return type) puts the root `pnpm typecheck` in its commit command in place of the one project's, because the sixteen dependents are what such a change breaks (`2eabc7b25` passed `tsc -b packages/metakit` and broke `ssr`, `bundle`, `agent`, `successor` and domains-plus).
- "Write the failing test first. If it passes, stop and report: the defect may not be real."
- "Do not weaken an assertion, raise a budget, add a cast, or widen a type to make a check pass. If you cannot finish, say what blocked you."
- The traps files to read for the area (§0).
- What to report: files changed, the test's name, the command run and its last lines, anything it could not do.

**Limits.**

- **One builder at a time while memory is tight**, or two only on disjoint files with each told what the other holds. Never two running typechecks or test suites at once.
- **Never give a builder Wrangler, a publish, a GitHub write (issue, comment, PR), or a secret.** `--dangerously-skip-permissions` and Codex's full-access mode mean nothing stops them; the brief is the only fence, so keep those actions with the coordinator.
- **A builder's report is a claim.** The coordinator reads the diff (`git show --stat <hash>` for a builder's commit) and re-runs the deciding command where the report does not quote its last lines. A step is not done because an agent said so.
- **A workstream closes on a run that finished** (rule 25). CI cancels a pull request's running job on every push (`.github/workflows/ci.yml:9-11`), and builders push every few minutes: of the last 200 runs on `ui-polish`, 155 were cancelled and 6 passed, and the last green commit is `8ad49af47` (2026-11-29). So before a status note says "CI green", and at least once a day, the coordinator holds every push until the head commit's run finishes, reads it, and has red fixed before anything else is pushed. Builders keep committing during the hold.
- **Their code leaves this machine** for Google's and OpenAI's services. That is the maintainer's choice for this repository; do not include secrets or `.env` contents in a brief.

### The workstreams

The state column was written on 2026-12-04 from each file's status notes and from the tree; nothing was run for it. When a workstream's state changes, add a dated status note to its file and change its line here.

**What is next, in order** (coordinator, 2026-12-04, updated 2026-12-05; §7 gives the reasons for each "before"). Replace this list when it is worked through.

1. **Close W3, then W1.** Done on 2026-12-04 and 05: the five oversized files split and a size test with no exception; comment labels rewritten and `pnpm comments:check` in CI; `base-boundary.test.ts` green; row 132's three conditions met (row 132 says how). What W3 still needs is the outside review of each answering reader, of which one in 25 is recorded. W1 needs K35 (the decline ceilings as row 80 reads); K25 and K28 are fixed, and every sentence of `semantics.md` has a test.
2. **W12 item 41's open parts.** Built on 2026-12-05: (f) with its build step (`loadables()` of `@doeixd/metakit/vite`); (j) for cms (its start chunk keeps no MetaKit); the namespace debt of the six UI packages; (b) (rule 26 as a test, 49 edges to 1, running a value a reader function) and (g)'s third number. Left: (b)'s last edge (`operationDerived → fnRun`, which needs a foreign implementation handed an evaluator); a page profile wider than the corpus (folds, foreign operations); the rest of the namespace debt; the judge's three keepers on a page. Item 40's generic `over` is built; a decoded artifact holding two instantiations of one generic operation is not.
3. **W12 item 38 (g)** is built (2026-12-05): a decoded artifact's carried Schema interfaces, transition interfaces and foreign meanings are checked against the receiver's. Item 38 is left with its review.
4. **Beside it, on other files: the unmet clauses of the items that already have code**, the ones a correctness claim rests on first: item 30 (the prover assumes a declared key that no test holds), item 27 (the boundary test, the absence table, `Null` removed), item 28 (the boundary test, raw check ids outside the table), K35 (the decline ceilings). Then items 25, 29, 31, 33, 34 and 35, and a changelog entry for each of items 25 and 27 to 35. This is ordinary work for the builders of §8.0.
5. **W12 item 39's three probes**, the cost of a keyed write on a large list first: if a step is linear in the list, the successor's first gate fails whatever the renderer does. Measured on 2026-12-05 (linear, 350–480 ms at 100,000 rows) and answered by item 42, built the same day: a keyed list held as a table (`Arr.keyed`, `Keyed`) steps a one-row write in 6–11 µs at 1,000 and 100,000 rows alike. Left of item 42: the judge on a partly known keyed list (waits on item 14) and the prover's model of key uniqueness.
6. **The chain the successor's slice waits on**: item 2 (footprints), item 20 (a term under what is known), then items 3 and 21 with items 1 and 24, and item 14. K32 is settled before item 21. Item 2 is built (2026-12-05): `Transition.footprint` classes each read `must` or `may`, names the row a key finds, and `Graph.disjoint` is item 21's first step; next is item 20. Items 36, 37 and the rest of 40 fit beside these where their files are free.
7. **W7 step 1: the MetaKit UI design, adopted.** [`metakit-ui-DESIGN.md`](./metakit-ui-DESIGN.md) (2026-12-05) is the document step 1 asked for, and replaces the sketch as the statement of stage 2. The maintainer decided rows 144 to 152 on 2026-12-05, adopting each recommendation, and then rows 14, 17, 35, 36 and 39 from the sketch, so every row the design depends on is decided. W7's file holds what else the step owes (the reading the design did not do, a cold reader, pinned baselines). **The design's open parts are specified** (the same day, at his request) on four detail pages linked from it: derived members and change plans; work in flight, effects, resume and history; the view core; devtools. They sharpen the done-whens of items 43, 46, 47, 48, 49 and 51, add gates G32 and G33, and propose two rows, which the maintainer then decided, adopting each recommendation: 153 (a production page journals nothing unless the application turns it on, then everything but `Schema.Redacted` fields) and 154 (Remote's `maintained/` rules and indexes move into MetaKit as item 24's). He also adopted row 37's amendment. What the pages found for MetaKit to do first: a place for a list's membership in the footprints (item 3), `derive` in stages (item 43), and a small bounded keyed list held as an array on a page (item 48), without which the keyed cart's step alone outweighs Marko 6's whole cart.
8. **The four W12 items that repair surface MetaKit already publishes** (row 151, decided 2026-12-05; items 44, 45(d), 52(a) and 50(b) are being built now): item 44 (a placed machine keeps its named states, a state holds a child, and `Machine.each` builds no opaque node), item 45(d) (one writer per part of the model), item 52(a) (a machine's Messages as a Schema) and item 50(b) (the judge uses a known phase). The design's examples cannot be checked by compiling until they exist. The other items of 43 to 52 (43, 46 to 49 and 51) are next, now that rows 144 to 150 are decided: design notes and probes first, then code, each admitted under §4.3.
9. **W12 item 13 and gate G28's first measurement**, built on 2026-12-05: `Compile` of `@doeixd/metakit/compile` lowers a transition, a machine or an expression to a plain step, `loadables()` puts it on a page as its printed module, and a test holds it to `Transition.step`. The counter's step is 1,016 bytes of Brotli and the cart's 1,713, with no Effect (as it is: 30,985 and 34,032; Solid's whole counter 2,831, Marko's whole cart 2,807). Row 37 carries an amendment from it, adopted 2026-12-05. Left: the view and its bindings (MetaKit UI), after which G28's comparison with Solid and Marko is taken whole; a keyed list on the page held as a persistent table, since an array makes a large list's write linear; the operators, folds and `Option` that do not lower yet; and item 44's `Machine.each` without opaque nodes, which would make `Node.Opaque.stands` unneeded.
10. **What the back-burner target notes found that does not wait for a target** (2026-12-05, at the maintainer's request; the [Nix](./metakit-nix-DESIGN.md) and [Alchemy](./metakit-alchemy-DESIGN.md) targets themselves stay on the back burner, and each note marks what moved). Normal priority, each where its neighbours already are. *With entry 4's item 30, and first of these, since it is a correctness gap:* any `patch` into a keyed list is undecided by the prover, so an edit that breaks a row's own rule steps to a state its Schema refuses and nothing says so (item 30's sharpened done-when). *With entry 8, as surface the adopted design reads:* item 46(g), `Machine.stepObserved` reports the value at each written place, built ahead of the journal since it needs no other item; item 53, one arm's Message and each emitted record as a Schema of their own, which item 46's entry and item 50(d)'s events decode; and item 52(c)'s sharpened clause, a root's stable declared name apart from any hash. *With entry 9's `loadables()`:* item 54, the lowered output kept under the `evidenceKey` the prover and stored SQL already use. *Before W6 step 2 builds a host:* W6 step 3, the contract a target keeps, written once from the three readers that lower today.
11. **One way to name a row** (`#747`, judged 2026-12-05 by row 155; [`metakit-identity-DESIGN.md`](./metakit-identity-DESIGN.md)). Normal priority, each beside its neighbours. A row's key becomes a value of an Effect Schema (a scalar, a tuple, a struct, a reference to another root's key) whose equality, order, hash and encoding are functions of that Schema, held by twelve identity laws that each name the test that is their gate. *With entry 4's item 30:* item 55, part (a) first (it probes what `Arr.keyed` does with an absent key against SQL's unique constraint, which may be a wrong answer today). *After it, before item 24(b):* item 56, the inventory example keyed by tenant, warehouse and product, in the evaluator, the lowered step, the footprints and SQL. *With entry 6's items 3 and 21:* item 57, rows known apart by a test on their key, and a list's membership as a place. *Now, as a defect:* Remote's `stableStringify` gives NaN, `Infinity` and `null` one text, so two query inputs can share a cache entry; it is filed and fixed with a failing test first. *Decided:* row 156 (2026-12-05, adopting the recommendation) keeps the stage order, so Entity and Remote get item 58's inventory now and change with stage 3's first slice.
12. **The reviews owed** ([`reviews.md`](./metakit/reviews.md), "Owed"), beside entries 4 to 11 and not after them, since nothing built is counted as done without its review. Each runs one reader or one area per run (rule 20), by the family that did not build it. *First, the large changes of 2026-12-04 and 05:* the rule 26 migration (item 41 (b)); item 13's `Compile` and the `/compile` and `/lowered` entries; item 42 and the keyed table the lowered step shares; item 44 with `Machine.states`; item 2's footprints; then the rest of the list. *For W3, then W1, to close (entry 1):* a reader review of each of the 24 answering readers that have none, one per run, its date and commit in the inventory's column. *Before W7's slice starts, and so before it builds views:* the cold reader of the MetaKit UI design and of each of its four detail pages, which W7 step 1 owes, and then an independent design review of the five, given the pages and the source and not their conclusions. *Where W10 sits:* after W11, which waits on W1 to W9; nothing in this list reaches it, and each review here is one W10 does not have to repeat.

| Workstream | State |
|---|---|
| [W0. Truth and stability](./metakit/workstreams/W0.md) | Built, done-when unverified (audited 2026-12-04). Every step has its artifact; the CI clause is unverified and the file has no status note of its own. |
| [W1. Kernel correctness](./metakit/workstreams/W1.md) | In progress (audited 2026-12-04). Eleven of eleven steps have their artifacts: step 10's ceilings name every decline's kind and hold each count from both sides (K35, `3ec6ffc26`). Open: the per-reader outside reviews (one reader of 25 has one), rule 19 beyond two sections of `semantics.md`, K33's fix. |
| [W2. Toolkit soundness](./metakit/workstreams/W2.md) | Built, done-when unverified (audited 2026-12-04). Every step has its artifact and a review is recorded. Weak: T10 has a run-time test where a type test was asked; the second review round's fixes were confirmed by the probe that found them; "CI green" names a commit with no run. |
| [W3. Simplify: the inventory and what it removes](./metakit/workstreams/W3.md) | In progress (audited 2026-12-04). Not met: five source files are over the size rule and comments again name issues and rows (both regressed after the table was written; nothing gates either), 24 of 26 readers have no finished outside review, the boundary test may be red, and no CI run has finished. Row 132's three conditions are also open. |
| [W4. The portable contract](./metakit/workstreams/W4.md) | Built, done-when unverified (audited 2026-12-04). C1 to C7 and A1 to A6 each have code and tests. No review by another family is recorded, three sampled sentences of the hash rules have no test, and `bundle.ts` is over twice the size rule. Row 140 changes the hash format this workstream wrote (W12 item 38). |
| [W5. Two small languages and the flagship slice](./metakit/workstreams/W5.md) | Built, done-when unverified (audited 2026-12-04). The four programs exist with no cast and no private import, and phases are built with type tests. No review is recorded. Of the issues it filed, seven are still open. |
| [W6. Targets](./metakit/workstreams/W6.md) | Not started. Step 3 (the target contract, written once) added 2026-12-05. |
| [W7. The successor spike](./metakit/workstreams/W7.md) | The design exists (2026-12-05, [`metakit-ui-DESIGN.md`](./metakit-ui-DESIGN.md)) and rows 144 to 152 are decided; it replaces the sketch (2026-12-04, [`successor-SKETCH.md`](./successor-SKETCH.md)) as the statement of stage 2 and is the document step 1 asked for. Every row it depends on is decided (2026-12-05), and its open parts are specified on four detail pages. Step 1 is open on the reading the design did not do, the cold reader and the pinned baselines; rows 153 and 154 are decided (2026-12-05). No code. |
| [W8. Documents, skill and release](./metakit/workstreams/W8.md) | No status note. |
| [W9. Tooling](./metakit/workstreams/W9.md) | No status note. |
| [W11. Build common things, and fix what building them shows](./metakit/workstreams/W11.md) | Not started. `docs/design/metakit-DOGFOOD.md` does not exist. |
| [W10. The full audit](./metakit/workstreams/W10.md) | Not started. `docs/design/metakit-AUDIT.md` does not exist. |
| [W12. Asks the issues make that no workstream held](./metakit/workstreams/W12.md) | Items 53 and 54, then 55 to 58 (`#747`, row 155), added 2026-12-05. Audited 2026-12-04 by reading: of 37 items none is done, 23 have no code, and items 25 and 27 to 35 have code that fails clauses of its done-when. The index lists each item's state and the unmet clauses that matter most. |

---

## 9. Decisions

### 9.1 How a decision is made

The maintainer's instruction (2026-11-28): whenever this plan needs a decision, record it, and have Fable (the coordinating Claude session on the default model) research it and decide.

1. **Record it first**, as a row in §9.3 with status *open*: the question in one sentence, where it came up (a step, a defect, a builder's report), and what is blocked on it.
2. **A builder never decides.** If Gemini or Codex meets a choice the brief did not settle, it stops and reports the choice; it does not pick one and carry on. Say this in every brief.
3. **Fable researches**: reads the source and the designs in §3.2 (a settled decision is not reopened by restating an option it rejected; it is reopened by new evidence, or by a design shown to be better by the measures of `AGENTS.md`, "What a delegated judgement aims for", whatever it breaks), probes what can be probed, and looks up what the databases, Effect or the upstream project actually do. A decision made from memory of how a library behaves is not researched.
4. **Fable decides and writes it down** in the same row: the decision, the alternatives rejected and why, the evidence (file and line, a probe's output, a source link), and what would change it. Then the work continues. No list of options is handed back.
5. **A decision that shapes a published API** also gets a line in the changelog and, where it is large, a design note.
6. **A decision that shapes a published API, a guarantee or a stored format is reviewed before code relies on it**: a design review ([`reviews.md`](./metakit/reviews.md)) by the other model family or the most capable model, given the row and the source, not the conclusions. What it finds is answered in the row.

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

The register is [`metakit/decisions/`](./metakit/decisions/README.md): 151 rows, one file each, with an index of every question and its outcome. A new decision is a new numbered file and a line in that index.
