# Which entry to import

`@doeixd/metakit` is split into entries (subpaths such as `@doeixd/metakit/sql`), so a page loads only the **readers** (evaluators, compilers, and provers) it imports. This page says what the entries most applications use hold and where each one runs: in the browser, on the server, at build time, or only in development and CI. [The generated list](./inventory.generated.md) names every entry and every export.

## Write rules and state changes

- **`@doeixd/metakit`** (browser and server): `Path`, `Expr`, `Transition` (including signature-first `Transition.contract(...).requires(...).emits(...).ensures(...).withHistory(...).implement(...)`) and `Verdict`, and the 51 core operators (`Bool`, `Eq`, `Opt`, `Ord`, `Num`, `Str`, `Arr` and their derived helpers). It also holds the folds over a list (`Arr.any`, `Arr.sum`, …) and what each operator, fold and way of writing keeps (`opProperties`, `foldProperties`, `writeProperties`). A path to an `Option` field reads as its value or null.
- **`@doeixd/metakit/fn`** (browser and server): `Fn.make` and `Fn.params` define callable expression functions, with optional rules on their input and output.
- **`@doeixd/metakit/relation`** (browser and server): questions asked of the rows of another kind that point at a row (`Relation.any`, `every`, `count`, `sum`, `min`, `max`, `reduce`), with `Relation.withRows` for typed evaluation in memory. SQL writes each as a correlated subquery.
- **`@doeixd/metakit/domain`** (browser and server): currency-safe `Money`, fixed-scale `Decimal`, timezone-free `CalendarDay`, `OrderedEnum`, `Text` (text holding no NUL, which the static checker and solver can prove rules over), and `Domain.domainOf`. `Decimal.mul` and `Money.mul` round half-even in integers; evaluation, SQL on SQLite and Postgres, the static checker and solver, and `Rows.sum` read them, and a product past the safe integer range is refused. [Model domain types and row aggregates](./domain-types.md) shows them in use.
- **`@doeixd/metakit/aggregates`** (browser and server): `Rows.sum` (of integers) and `Rows.count`, kept up to date by constant-time changes, and `Rows.min`, `Rows.max`, `Rows.every` and `Rows.any`, which rescan when the extreme row is deleted. It imports no SQL.

## Group state changes into a machine

- **`@doeixd/metakit/machine`** (browser and server): a machine is named transitions over one state. `Machine.dispatch(machine, state, message)` steps it, and `Machine.update` also returns the records a step emits. `Machine.intent(machine.transitions.Withdraw).can(partial)` and `Machine.affordances(machine, state)` ask what a partial state allows. `lift` and `compose` build a parent machine from child machines.
  - **Phases.** `Machine.phases(State, state => state.phase)` names the values of a string-literal field, or the variants of a union of `Schema.TaggedStruct`s, as phases (`phase.Editing`). `from(phase.Editing).to(phase.Closed)` and `.choose([...])` build the transitions between them, and `within(phase.Confirming, …)` scopes a rule to one phase. `Machine.diagram`, `Machine.reachability` and `Machine.phaseTable` draw the state diagram, list the phases the start cannot reach or never leaves, and say what each message does in each phase.
- **`@doeixd/metakit/history`** (browser and server): typed, portable histories (`History.author`, `History.authorContract`, `History.recording`, `History.verify`, `History.verifyContract`, `History.decode`, `History.schema`, `History.runner`) for authored tests, recorded runs, generated sequences, and prover witnesses.
- **`@doeixd/metakit/migration`** (browser and server): declarative `From -> To` and `Machine -> Machine` migrations (`Migration.make`, `carry`, `reversible`, `chain`, `compose`, `machine`, `keep`, `retire`, `upcast`, `run`, `can`, `runReversible`, `rollback`).
- **`@doeixd/metakit/journal`** (browser and server): append-only history journals (`Journal.open`, `append`, `checkpoint`, `compact`, `replay`, `verify`, `migrate`, `memoryStore`, `redactedPlanOf`). **`@doeixd/metakit/journal/visible`** (browser and server): optimistic client visible models (`Visible.make`, `enqueue`, `rebase`, `drop`).
- **`@doeixd/metakit/interpreter`** (browser and server): `Interpreter` runs `evalExpr` and `step` in Effect, and `withForeign` supplies implementations of custom operations. `load` makes a transition your build wrote (`Artifact.encodeLoadable`) steppable on a page holding only the operators you pass it.

## Inspect, check and analyze rules

- **`@doeixd/metakit/inspect`** (browser and server): form `fieldSpecs` and an enriched `toJsonSchema`, read from the Schema's rules.
- **`@doeixd/metakit/abstract`** (browser and server): the interval and zone checker (`Abstract`, with its `Interval` and `Zone` domains, where `Zone` tracks relational bounds like `a - b <= c`). It answers `True`, `False` or `Unknown` from the bounds of each field, with no solver to start.
- **`@doeixd/metakit/policy`** (browser and server): named authorization rules over `{ row, principal, next?, input? }` (`Policy.make`, `Policy.onNext`, `Policy.compose`, `Policy.restrict`), runtime evaluation (`Policy.allow`, `Policy.can`, `Policy.decide`), scoped related-row folds (`Policy.readable`, `Policy.allRows`), and the synchronous `checkImplication` and `checkConsistent`.
- **`@doeixd/metakit/graph`** (build, server rendering and query planning): `Graph.analyze` (`affectedBy`, `deadBindings`), `Graph.pruneStatic` for smaller server-rendered payloads, and footprint readers (`footprints`, `readsOf`, `ofState`, `disjoint`). Its narrower entries are `graph/match` (`pathsOverlap`, `affectedTags`), `graph/prune`, and **`@doeixd/metakit/graph/readiness`** (which exports `queryReadiness`). [Prune SSR payloads and gate dependent queries](./resumability-and-queries.md) shows them.

## Turn rules into SQL or JavaScript

- **`@doeixd/metakit/sql`** (server): `Sql.toCheck`, `Sql.toWhere`, `Sql.toValue` and `Sql.toUpdate` as text for Postgres and SQLite. A predicate selects the exact rows `Expr.eval` evaluates to `true`, matching its `null` handling. Rows related to a row are read from the tables you give as `relations`, and a list held in a column is refused by name.
- **`@doeixd/metakit/sql/stored`** (server and build): `toCheck`, `toWhere`, `toValue` and `toUpdate` of `/sql`, kept in an `Artifact.EvidenceStore`. A statement compiled before for an unchanged definition, dialect, options and compiler is read back instead of compiled again.
- **`@doeixd/metakit/drizzle`** (server, with the optional `drizzle-orm`): `Drizzle.toCheck`, `Drizzle.toWhere` and `Drizzle.toUpdate`, the same lowering (translation to a target language) as Drizzle `SQL` over a Drizzle table.
- **`@doeixd/metakit/aggregates/sql`** (server): `RowsSql.toSql(aggregate, options)` writes an aggregate as SQL, with its value and whether `evaluate` refuses.
- **`@doeixd/metakit/compile`** (build, browser and server): `Compile.expr`, `Compile.transition` and `Compile.machine` each give a definition back as a plain function over plain objects, and `Compile.source` prints it as an ES module that imports no Effect, Schema or evaluator. A part no plain code is written for throws `LowerUnsupportedError` (from `@doeixd/metakit/pass`). [Run one rule as JavaScript, SQL and a proof](./targets.md) lists the three targets and how each refuses.

## Prove and test

- **`@doeixd/metakit/prove`** (development and CI, with the optional `z3-solver`): `Prove.invariant`, `Prove.transition`, `Prove.policy` and `Prove.machine` (pinning known fields to constants, `allowUnknown`, replayed counterexamples). With an `Artifact.EvidenceStore` provided, only what changed is proved again. [Verify a state machine in CI](./proving-transitions.md) covers it.
- **`@doeixd/metakit/pairs`** (development and CI): `Pairs.pairs` lists each pair of transitions whose reads and writes overlap, with `Pairs.commutes`' answer. `Pairs.walkPair` runs both orders from generated states and compares them, and `Pairs.settle` walks every pair and returns the result as evidence. `idempotent` checks whether repeating a transition with the same input changes nothing more.
- **`@doeixd/metakit/temporal`** (development and CI): `Temporal.requirements` (what each rule needs of its store), `Temporal.obligations` (the pairs of transitions whose order a proof leaves open), `Temporal.walk`, which runs a scenario's steps in seeded orders, and `Temporal.report(evidence)`, which lists what is open, discharged and decided.
- **`@doeixd/metakit/store`** (server): what a store guarantees of concurrent writes (`StoreCapabilities`), and `Store.mount`, which throws where a store is set up to hold a rule it cannot. **`@doeixd/metakit/store/check`** (development and CI) races writers with `checkStore` and `checkStoreEffect` to test a store's declared isolation and locks. [Check what a proof of one step cannot](./stores-and-order.md) covers both.
- **`@doeixd/metakit/conformance`** (development and CI): holds every reader to the reference evaluator. `checkOpSoundness` checks each of the 51 operators across evaluation, partial evaluation, `Expr.judge` (three-valued boolean classification) and the interval and zone checker. It covers null, absent keys, NaN, the ends of the safe integer range and text holding a NUL. `checkOpLowerings` holds the Postgres and SQLite lowerings and the Z3 solver to the same answers through runners you pass. `checkResidualizeSoundness` does the same for an expression of yours, over values sampled from its Schema.

## Write your own language

- **`@doeixd/metakit/operation`** (browser and server): declare a custom operation with `Operation.define`, bind JavaScript to it with `Operation.implement`, and name a checked function built with `Fn` with `Operation.derived`. **`@doeixd/metakit/operation/sql`** (server) holds the SQL lowerings for custom operations (`lowering`, `lowerings`, `piece`).
- **`@doeixd/metakit/language`** (browser and server): `Language.compose(a, b)` merges two sets of operations and throws on a conflict, `Language.complete` checks that a JavaScript table implements every operation, and `Language.readiness(expr, target)` reports what a target supports. **`@doeixd/metakit/language/sql`** (server) checks that every operation in a language has a lowering for the chosen SQL dialect.
- **`@doeixd/metakit/kit`** (browser and server): typed references, builders whose value carries its reader, staged builders, pipeable combinators (`dual`, `dualLanguage`) and the utility types a language's API needs.
- **`@doeixd/metakit/syntax`** (browser and server): the pipeable calls of the kit and `testLanguage`, which checks a whole language in one test.
- **`@doeixd/metakit/build`** (browser and server): functions over nodes for a language with its own constructors, named operator descriptors for `call`, and `RewritePolicy`, which says when a reader may use a custom operation's declared laws.

[Write your own typed language](../../../docs/guides/write-a-language.md) uses these from the first operation to SQL.

## Keep definitions by their content

- **`@doeixd/metakit/artifact`** (browser and server): `encodeExpr` and `decodeExpr` turn an expression into portable data and back, and `encodeLoadable` packages a compiled transition for `Interpreter.load`. `fingerprint` hashes a definition with the Schema each path reads, and `EvidenceStore` caches proofs and compiled SQL by content hash; [Content hashes](./semantics.md#5-content-hashes) writes out the rules so you can recompute a hash elsewhere.
- **`@doeixd/metakit/tooling`** (development and build): `SemanticIndex` indexes `Kit.Ref`-named definitions (`Definition.expr`, `.transition`, `.transitionContract`, `.fn`, `.operation`, `.machine`, `.migration`, `.relation`, `.policy`, `.kept`, `.language`, each taking `(ref, options?)`), `context(index, ref)` summarizes dependencies, dependents, facts, and diagnostics, `obligations(indexOrEntries, options?)` lists 7-state `ClaimStatus` obligations, `manifest` lists definitions by hash, and `semanticDiff` of two manifests shows what was renamed, what changed, and what each change affects.
- **`@doeixd/metakit/tooling/verify`** (development and CI): `verify(index, options?)` and `verifyById(index, id, options?)` run `Prove.*`, `History.verify*`, and `Temporal.discharge` over a `SemanticIndex` under clamped timeouts with witness redaction scrubbing, plus `diffDirection`.

## Next

- What does keeping rules as data make possible, and what is built today? [Why keep rules as data](./why-metakit.md).
- How do I write a state change and prove it? [Write a rule once and run it in JS, SQL, forms and proofs](./getting-started.md).
