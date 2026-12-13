# MetaKit Core Semantics & Reader Capability Matrix

Every MetaKit expression (`Expr<Env, A>`) is a pure, terminating AST over 51 closed-set core operators (`Node.CoreOpId`), optional versioned foreign operations (`Node.ForeignOp`), conditionals (`If`, `Match`), list/relation folds (`Rows`), and an explicit escape hatch (`Opaque`).

## 1. Value Domain & Observable Outcomes

Evaluation of a node against an environment produces one of four outcomes:

1. **Concrete value** — number, boolean, string, array, or plain object.
2. **`null`** — absence (including `Option.none()` and missing/undefined optional keys read through a `Path`).
3. **`Refusal`** — evaluation declined to answer (`unsafe-integer`, `non-finite`, `ill-typed`, `unmatched`, `unportable`, `unsupported`, `failed`, and `duplicate-key` where a write would give two rows of a keyed list one key).
4. **`Unknown`** _(static/partial readers only)_ — insufficient information to decide. **`Unknown` is never `null` and never a concrete value.** Such a reader answers a predicate with a `Verdict`, which says whether it holds, not what it evaluates to: `True` where it holds in every environment asked about, `False` where the reader knows one where it is false, null or refused (`Expr.judge` carries the refusal as the `False`'s witness), and `Unknown` only where it cannot tell.

### Precedence & Evaluation Order

- **Refusal decides before `null`:** for any strict operator (`nulls: 'strict'`), if any operand evaluates to a `Refusal`, or triggers the operator's `refuses` screen (e.g. `NaN` in ordering/equality, NUL byte `\u0000` in text/equality), the call returns that `Refusal` even if another operand is `null`.
- **Null propagation:** for strict operators, if no operand is refused and any operand is `null`, the result is `null`.
- **Own-null operators (`nulls: 'own'`):** Kleene three-valued logic (`bool.and`, `bool.or`), null-safe equality (`eq.is`; `Eq.isNot` is `Bool.not(Eq.is(…))`), `null.isNull`, `null.coalesce`, and SQL-compatible membership (`eq.in`, `eq.among`) handle `null` explicitly. All of them except `null.coalesce` still propagate refusals. `null.coalesce` answers its first operand where it has a value, whatever the fallback is, as SQL's `coalesce` does, so `coalesce(1, <refused>)` is `1`. (Evaluation may still compute the fallback: an `Opaque` fallback's host function can run.) The list folds `any` and `every` also settle past a refused element, as SQL's `EXISTS` does: `any` is `true` once one element's test is `true`, and `every` is `false` once one is `false`, whichever other element is refused.
- **Short-circuiting:** `If` evaluates `cond` first; if `cond` is `true` only `then` is evaluated, if `false` only `otherwise` is evaluated, if `null` the result is `null`, if refused the refusal is returned. `Match` evaluates `on` once, then only the matching branch (or `otherwise`).
- **Predicates:** a rule or guard holds **only** when it evaluates to `true`. `false`, `null`, and `Refusal` do not hold.
- **Text normalization:** strings are compared after replacing lone UTF-16 surrogates with `U+FFFD` (`Node.wellFormed`), matching Postgres and SQLite drivers. Text holding `\u0000` is refused (`unportable`) by every equality (`eq.is`, `eq.in`, `eq.equals`, `eq.among`, and so `Eq.isNot`) in any operand or candidate, and by a `Match` in its subject, before null decides: Postgres cannot hold such text and SQLite can. A `Match` case label holding `\u0000` is an error where the expression is built.
- **Numbers:** integer arithmetic refuses results outside `Number.MIN_SAFE_INTEGER..Number.MAX_SAFE_INTEGER` (`unsafe-integer`). Ordering (`ord.lt`, `ord.lte`, `ord.gt`, `ord.gte`) and every equality (`eq.is`, `eq.in`, `eq.equals`, `eq.among`, and so `Eq.isNot`) refuse `NaN` in any operand or candidate (`non-finite`), before null decides: Postgres holds NaN equal to itself and above every number, and SQLite stores it as NULL. One exception to both screens: `eq.among` against a null list is null and against no candidate is `false`, whatever the value, as SQL writes `FALSE` for an empty `IN` without sending the value.
  A `-0` read from the environment reads as `0`, as arithmetic results do.
- **SQL and refusal:** SQL has no refusal, so a lowered term is `NULL` where evaluation refuses. That is an answer only where the NULL is not used as a value: a `WHERE` or a `CHECK`, which keep a row only on true, and a `SELECT` value its caller reads as null or refused. Where SQL would go on to use the NULL (an aggregate skips it, an `UPDATE` stores it, an operation that handles null itself reads it), the lowering writes the test of refusal beside the value and decides by it: the row is not updated, the aggregate says `refused`, the call is `NULL`. Where it cannot write that test it does not lower the term (`SqlUnsupportedError`).
- **Writing absence:** a step that writes null onto a key the state does not hold leaves the key out, since it reads as null already (`Transition.set`, a list patch). A `Transition.opaque` body that leaves out a key it declares written deletes that key; it is not written as null.
- **Writing under a union:** a write to a field that only some members of a union of structs declare goes only where the member the state holds there declares it. `phase.draft` written on `{ _tag: 'Closed' }`, where only `Editing` has a `draft`, refuses the step (`Unwritable`, naming the field, the variants that declare it and the variant held). The member held is told by its tag: a field every member declares as a literal of its own (`_tag` where several would do). Where no such field tells the members apart, the write refuses whatever the state holds. The member is the one held before the step, so a tag written in the same step does not admit a field of the new variant; changing the variant is a write of the whole union, `Transition.replace(state.phase, Editing, { draft: state.saved })`, which builds the variant from the member's Schema (its tag from it) and an expression per field, and leaves none of the old variant's fields. So a write of the tag alone goes only where it writes the tag held: `phase._tag := 'Editing'` on `{ _tag: 'Closed' }` refuses the step (`Unwritable`, naming the union and both tags), since it would leave `Editing` without its `draft`, and `phase._tag := 'Closed'` on `{ _tag: 'Editing', draft: 'x' }` refuses too, since it would leave a `draft` that `Closed` does not declare and that a Schema refusing excess keys rejects. Neither clears or fills a field: the step writes what it is given. The typed accessor cannot name such a field (`state.phase.draft` is a type error), but data from the wire can. Every reader follows the step: `Sql.toUpdate` leaves a row whose tag column names another variant (or, for a write of the tag, another tag than the one written) as it was, `Prove.transition` takes the refusal as no counterexample, and a guard on the tag (`Eq.is(state.phase._tag, 'Editing')`) compares a text field, which SQL lowers and the prover reads.

### No value

A term has one absence, `null`. A field holds no value in one of four ways, and every one of them reads as `null` through a `Path`: an `Option.none()`, a `null`, a key left out, and a held `undefined`. The Schema decides which of the four a field can hold; they differ only in what a write of `null` stores. `absenceOf(ast)` answers both questions for every reader, so no reader keeps its own test (`Option.isOption` on a held value is the one reading that is about a value and not a Schema, and `test/absence-boundary.test.ts` lists where it stays and why). `S` is any Schema that holds a value.

| Field Schema                        | none | null | key left out | held `undefined` | A write of `null` stores              |
| ----------------------------------- | ---- | ---- | ------------ | ---------------- | ------------------------------------- |
| `S`                                 | no   | no   | no           | no               | refused                               |
| `Schema.NullOr(S)`                  | no   | yes  | no           | no               | `null`                                |
| `Schema.optionalKey(S)`             | no   | no   | yes          | no               | the key left out; refused where held  |
| `Schema.optional(S)`                | no   | no   | yes          | yes              | refused                               |
| `Schema.Option(S)`                  | yes  | no   | no           | no               | a none                                |
| `Schema.OptionFromNullOr(S)`        | yes  | no   | no           | no               | a none                                |
| `Schema.optional(Schema.NullOr(S))` | no   | yes  | yes          | yes              | `null`                                |
| `Schema.optional(Schema.Option(S))` | yes  | no   | yes          | yes              | refused                               |
| `Schema.optionalKey(Schema.Option(S))` | yes | no  | yes          | no               | a none                                |

Two forms are refused where the accessor is built, since a none and the value inside it would read alike: an `Option` of an `Option`, and an `Option` of a value that may be `null` or `undefined` (`Schema.Option(Schema.NullOr(S))`).

`Opt` is the vocabulary over a value that may be `null`, named as Effect's `Option` is, and adds no operator: `Opt.isNone(x)` and `Opt.isSome(x)` are `null.isNull` and its negation, `Opt.getOrElse(x, fallback)` is `null.coalesce`, and `Opt.map`, `Opt.match` and `Opt.filter` are conditionals over them. Each agrees with Effect's function of the same name on `Option.fromNullOr(x)` (`test/opt.test.ts` draws each); where they part is that a term has no some-of-null and no nested `Option`, so `flatMap` is `map` and is not exported twice:

- `Opt.isNone(x)` is `Option.isNone(Option.fromNullOr(x))`, and `Opt.isSome(x)` its negation. Neither is ever `null`.
- `Opt.getOrElse(x, f)` is `Option.getOrElse(Option.fromNullOr(x), () => f)`.
- `Opt.map(x, g)` is `Option.getOrNull(Option.map(Option.fromNullOr(x), g))`, for a `g` that gives no `null`.
- `Opt.match(x, { onNone, onSome })` is `Option.match(Option.fromNullOr(x), { onNone, onSome })`.
- `Opt.filter(x, p)` is `Option.getOrNull(Option.filter(Option.fromNullOr(x), p))`, a `p` that gives `null` counting as false.
- A refusal in `x` is the answer of each, before `null` decides, and a branch not taken is not evaluated.

## 2. Five-Reader Capability & Evidence Matrix

| Feature / Node                                                      | JS Reference (`Expr.evaluate`)                                                 | Partial Eval / Judge (`Expr.judge`)                                  | PostgreSQL (`Sql.toCheck` / `toWhere`)                                           | SQLite (`Sql.toCheck` / `toWhere`)                                     | Tier 3 / Z3 (`Abstract` / `Prove`)                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Core scalar ops (`Bool`, `Eq`, `Null`, `Ord`, `Num`, `Str`, `Time`) | Exact                                                                          | Exact when known, else residual / `Unknown`                          | Equivalent SQL (safe-int / dialect caveats noted below)                          | Equivalent SQL (with SQLite NULL/text guards)                          | Sound approximation (exact on linear/QF_NIA/QF_SLIA/QF_S fragments; `Unknown` on timeout/unsupported) |
| `Arr` & `Sets` ops                                                  | Exact                                                                          | Exact when known, else residual / `Unknown`                          | Supported subset lowered; unsupported refused loudly                             | Supported subset lowered; unsupported refused loudly                   | Sets via native Z3 `SMTSet`; array folds bounded/sound                                                |
| `If` & `Match`                                                      | Exact (short-circuiting)                                                       | Exact when branch decided; residualized otherwise                    | `CASE WHEN ... THEN ... END`                                                     | `CASE WHEN ... THEN ... END`                                           | Encoded as SMT `ite`                                                                                  |
| `Rows` (list & nested folds)                                        | Exact                                                                          | Partial when list/element known; residualized otherwise              | Supported folds lowered (correlated/exists where supported); unsupported refused | Supported folds lowered; unsupported refused                           | Sound over-approximation / Z3 encoding where supported; `Unknown` otherwise                           |
| `ForeignOp` (`id@version`)                                          | Runs caller-supplied `ForeignImplementations`; `unsupported` refusal if absent | Runs only when args known & impl supplied; else residual / `Unknown` | Runs caller-supplied `ForeignLowerings` for dialect; refused if absent           | Runs caller-supplied `ForeignLowerings` for dialect; refused if absent | Uses declared algebraic `claims` / `Unknown` unless lowered                                           |
| `Opaque`                                                            | Executes JS closure                                                            | Runs if declared `reads` are all known; else `Unknown`               | **Refused** (not portable)                                                       | **Refused** (not portable)                                             | Soundly `Unknown`                                                                                     |
| Portable codec (`@doeixd/metakit/artifact`)                         | Round-trips all non-`Opaque` nodes                                             | Identical post-decode                                                | Identical post-decode                                                            | Identical post-decode                                                  | Identical post-decode                                                                                 |

> **Sound approximation vs. equivalence:** SQL `CHECK` constraints pass when a row is valid and reject when the predicate is `FALSE` (`IS TRUE` / null-aware guards for `Schema.optional` and `Schema.NullOr`). Z3 proofs establish validity under the declared Schema constraints and timeout; a solver timeout or `Unknown` is **neither** a proof nor a counterexample.

## 3. Portable Artifact Versioning Policy (`@doeixd/metakit/artifact`)

- **Wire version (`CODEC_VERSION = 2`):** Every encoded artifact carries `codecVersion: 2`. An artifact is its node table, `{ codecVersion, nodes }`: each distinct node once, every node after its children, the root last (§5, "A node's hash"). Decoders reject unknown versions with `ArtifactDecodeError` (`phase: 'version'`). An additive change that every reader of the current version still decodes keeps the version; a breaking wire change bumps `CODEC_VERSION`, and an artifact of an older version is refused, not migrated: an artifact names a definition by what it says, so re-encode the definition.
- **Core operators (`Node.CoreOpId`):** Closed set of 51 operators. Existing core operator semantics do not change incompatibly; new behavior gets a new operator ID.
- **Foreign operations (`id@version`):** Identified by `(id, version)` where `version` is a positive integer. Breaking signature or behavioral changes must increment `version`. Registries reject conflicting registrations for the same `id@version` (`DuplicateOperationError`).
- **Bundles:** a rule written for a reader outside JavaScript, in one profile (`metakit/safe-int-k3@1`), with the values it reads as typed slots and each subterm stated once, is a bundle (`encodeExprBundle`, `encodeTransitionBundle`, `decodeBundle`). Its format is [`bundles.md`](./bundles.md).
- **Untrusted wire inputs:** Always decode with `limits` (default `maxDepth: 64`, `maxNodes: 2048`) and an explicit `allowlist` (e.g. `{ foreign: [] }` for core-only untrusted inputs). `Opaque` nodes and non-JSON-safe literals (`NaN`, `Infinity`, `-0`, functions, symbols, class instances) are always rejected. What an artifact carries about its environment is a claim the decoder checks once the artifact's shape has passed: each path's `read` must be the interface of the Schema the decoder's `env` gives that path (or, inside a `Match` case on a union's tag, of the field of the variant the case selects), and each foreign call's `calls` must be what the registered operation of that name means; either refuses with `ArtifactClaimError` (`fact: 'read'` or `'calls'`), naming the path or the operation. A `read` of `null`, a path written with no Schema, claims nothing and is read at the decoder's Schema.

## 4. The calculus on one page

This section says what a term is, how one is built, and what evaluating each part of it does. A term is a tree of nodes (`Node.Node`) that several readers read: among them evaluation, partial evaluation (evaluating with part of the environment known) and the list of paths a term reads. The outcomes it names (a value, null, a refusal) are those of §1.

### The judgement

`Expr<Env, A>` states a judgement: under an environment of type `Env`, this term has a value in `A`. The environment is the record a term reads, typed by a `Schema.Struct`. Evaluating the term against such a record gives a value in `A`, null, or a refusal.

A term over `Env` is also a term over any record with more fields, and a term with a value in `A` is also one with a value in any wider type.

### One primitive and two shapes

The expression is the one primitive. A `Path`, a typed reference to a field of the environment, is itself an expression. Two shapes are built around it, and neither adds another kind of term:

- A **transition** (`Transition.make`) is one guarded step: a guard expression, writes that each pair a target path with the expression for its next value, and emitted records whose fields are expressions.
- A **verdict** (`Verdict`) is what a reader that does not run a term gives back when asked whether a predicate holds: `True`, it holds in every environment the reader was asked about; `False`, the reader knows one where it does not, because it is false, null or refused there, with a witness, its evidence, where the reader has one (the judge's refusal, the prover's counterexample); or `Unknown` with a reason, where it cannot tell. The Tier 3 checker answers `False` only where the predicate is false in every environment it admits, and `Unknown` for one that may be null or refused.

### Four formation rules

A term is built from seven node kinds, and six of them follow four rules:

| Rule              | Node kinds            | Built by                                                                     |
| ----------------- | --------------------- | ---------------------------------------------------------------------------- |
| Introduce a value | `Lit`                 | `Expr.lit`                                                                   |
| Refer             | `Path`                | `Path.forEnv`, `Path.from`, a fold's element                                 |
| Apply             | `Call`                | a core operator (`Num.add`), a custom operation (`Operation.define`)         |
| Choose or bind    | `If`, `Match`; `Rows` | `Expr.when`, `Expr.match`, `Expr.matchOrElse`; `Arr.any` and the other folds |

The fourth rule decides which part of a term is evaluated, and in what scope: a choice evaluates at most one branch, and a fold evaluates its body once per element. The seventh kind, `Opaque`, follows no rule: it is where the calculus stops (below).

**Choice has two forms.** Each chooses on a subject: `If` on its condition, `Match` on its `on`. In both, the subject is evaluated once, a refused subject passes its refusal on, and at most one branch is evaluated. `If` chooses on a boolean between two branches, and a null condition gives null. `Match` chooses on a text among one branch per value: a null subject takes the fallback (the branch for every value no case names) where there is one, and gives null where there is none.

### Each node kind: its type and its evaluation

Evaluation here is the reference evaluator: `Expr.evalResult` returns a refusal as a failure, and `Expr.evaluate` throws it.

**`Lit`.** `Expr.lit(value)` reads nothing, so its environment type is `unknown`, and evaluation gives the value. A literal is a number, a boolean, a string, null, or an array or plain object of these. A literal holding anything else, at any depth (a bigint, a symbol, a function, a `Date`, a `Map`, a `Set`, an `Option` or any other class instance), throws where it is built; encode a time as integer milliseconds and a collection as an array or object.

**`Path`.** A path to a field whose Schema type is `T` is an `Expr<Env, T>`. Evaluation reads the field. A step that is missing, `undefined` or `Option.none()` reads as null.

**`Call`.** The operator's signature types the arguments, and the result type gains null where an argument may be null.

- Evaluation is strict: every argument is evaluated, left to right, whatever an earlier one gave, and then the operator runs.
- The first refused argument decides the result.
- With no refusal, the operator's null rule applies: a strict operator gives null for any null argument, and an own-null operator (§1) handles null itself.
- A custom operation, one you define with `Operation.define`, runs the implementation the caller passes (`foreign`), and a refused argument decides before it runs, even where the operation handles null itself.
- A derived operation (`Operation.derived`), run through its implementation, refuses with the reason its body refused with (`unsafe-integer`), as its expansion does; this holds for a refusal in its `where`, an obligation or `ensures` too. A contract that did not hold names itself in the detail, and the reason says which mechanism refused: `unmatched` from the expansion's guard, `ill-typed` from the call's own argument and result checks, `failed` from the implementation's `where` and `ensures`. A custom operation you write refuses by throwing, and that is `failed`.

**`If`.** The condition is `boolean | null`, and the result has either branch's type, plus null where the condition may be null. Evaluation evaluates the condition, then only the branch it chooses: `then` for true, `otherwise` for false. A null condition gives null, a refused one passes its refusal on, and any other value is refused as `ill-typed`.

**`Match`.** The subject is text. `Expr.match` takes one case for each value of a string-literal union and no other, checked by the types and again where it is built. `Expr.matchOrElse` takes some of the cases and a fallback. Evaluation evaluates the subject once, then only the case whose label equals it, or else the fallback. A value that no case names, with no fallback, is refused as `unmatched`.

**`Rows`.** A fold (`Arr.any`, `every`, `count`, `sum`, `min`, `max`, `keep`, `reduce`) asks a question of each element of a list. Its body, the term that asks it, is given a path to the element, typed by the list's element Schema.

- Evaluation evaluates the list first: a null list gives null, and a refused one passes its refusal on.
- Then it evaluates the body for each element in list order, with that element bound.
- An element passes only where its test is `true`.
- Over an empty list, `any` is false, `every` true, `count` and `sum` 0, and `min` and `max` null.
- A refused answer refuses every fold that needs it, except that `any` and `every` settle past it (§1).
- The folds are the ten the kernel has (`Node.rowsFolds`), a closed set, each read only as the kernel built it. A fold named outside it, which only a cast can build, or one under a kernel name that the kernel did not build (a copy of a kernel fold with another reading), is refused at once where the node is defined (`Node.Rows` throws), and, for a node built around the constructor, by every reader with the one answer of `Node.unknownFold`: evaluation, `judgeNode` and `residualizeNode` give a refusal (`unsupported`, `rows.<id>`) and run no reading of the fold's own; `Artifact.encodeExpr` and the fingerprint fail with `UnsupportedNodeError` (`nodeTag: 'Rows'`); `Node.key` throws; and SQL lowers nothing of it.

### Short circuit: `andThen` and `orElse`

`Bool.and` and `Bool.or` are the database's (§1): both operands are evaluated, so a refusal in either refuses the term, even where the other operand already decides it. For JavaScript's `&&` and `||` over booleans, `Expr.andThen(left, right, nulls)` and `Expr.orElse(left, right, nulls)` build an `If`, so only the operand its branch reads is evaluated. They are not functions: a call evaluates every argument.

- `andThen` is `If(left, right, false)`: `right` is evaluated only where `left` is true, and a refusal in it is the term's only there. `orElse` is `If(left, true, right)`, with `right` read only where `left` is false.
- A refused `left` refuses the term.
- `nulls` says what a null `left` counts as, and is one of `Expr.NullAs.Null()` (the result is null and `right` is not evaluated, as `If` gives), `Expr.NullAs.False()` or `Expr.NullAs.True()` (the result is what that boolean gives). There is no default.
- Both operands are `boolean | null`; a number or text operand is a type error. A null `right` is the result where it is read, and the result type has null where it may be.
- Every reader answers as `If` does: evaluation, the interpreter, `Compile`, SQL (`CASE WHEN`) and the solver (`ite`).

### Iteration known when the term is built: `For`

`For` runs its body once per position of a shape the author can count in the source (a constant table, a fixed `Schema.Tuple`, `For.range` of two literal integers, the fields of a struct through `For.fields`) while the term is built, and combines the bodies with the ordinary operators. It adds no node kind: every reader sees the expansion, which is the term an author would write by hand, with the same key and hash.

- `For.every` is the conjunction of the bodies by `bool.and` (`true` over none), `For.any` the disjunction by `bool.or` (`false`), `For.count` a sum of `If(body, 1, 0)`, `For.sum` a sum by `num.add` (`0`), `For.first` the first non-null body by `null.coalesce` (`null`), `For.tuple` the bodies appended in order to the empty list, and `For.fold(source, operation, body)` the bodies combined by an operation that claims associativity and an identity on both sides (its identity over none). Each combination is balanced, in the source's order.
- Over a tuple that may be null, the result is null where the tuple is.
- **Against the folds.** `Arr.every` and `Arr.any` settle past a refused element and count a null test as not passing (§1; "Each node kind" above); `For.every` and `For.any` are strict and three-valued, as `bool.and` and `bool.or` are. The two therefore give the same answer wherever no body can refuse (the kernel's `cannotRefuse` fact) and no body is null, and may part elsewhere: `For.every` refuses where one body refuses and another is false, and is null where a body is null and none is false, where `Arr.every` is `false` in both. A position of a tuple is read by `arr.at` at a literal index, which refuses only an index that is not a safe integer, so a body over a tuple whose elements hold no NaN and no NUL text is inside the fact (tic-tac-toe's board). Use `For` for a shape you can count in the source, a fold for a list whose length is data.
- A source whose length is data (a `Schema.Array`, a tuple's rest, a range with a computed end) is a type error and a throw where the term is built, naming the fold to use. An expansion past K7's bound on nodes throws naming the source.
- Where the expansion came from (the source, the combination, the operation and each position's term) is kept beside the term, outside `Node.key`, every hash, the codec and a bundle. `Expr.show` and the texts built from it print the term as the iteration; `rewriteReads` carries it to the term it returns, and any other pass that rebuilds the term drops it, so the printer shows the expansion, which is still true.

### Scope: what a reference refers to

A binder gives a value a name inside part of a term. The calculus has one: a fold binds each element in turn for its body, and so does a list write that takes a body (`Transition.removeWhere`, `Transition.patchWhere`). A function (`Fn.make`) binds nothing when a term is read: calling it substitutes the arguments into its body where the call is built.

- A reference to the element names its fold, not a field, so a field of any name, `each` included, reads as that field inside a fold.
- A reference belongs to the nearest enclosing fold that binds it: a finished fold placed inside another keeps its own element, and an inner body may read an outer element.
- A path to the element used after its body is built throws where it is used.
- A definition (`Fn.make`, `Transition.make`) that keeps a term reading an element outside its fold throws.
- Two folds built apart over the same list with the same body have one key (`Node.key`, the text that identifies a term), though each holds a binder of its own.
- A body holds no `Opaque` term: building one throws.

### Where the calculus stops

- `Expr.opaque(options, run)` holds a JavaScript function. Evaluation runs it with the environment. `Expr.judge` runs it only where every path it declares in `reads` is known, and is unknown otherwise. The portable codec (`encodeExpr`, which writes a term as data) refuses to encode it.
- A custom operation with no implementation passed is refused as `unsupported` by evaluation, and is unknown to `Expr.judge`.

## 5. Content hashes

A hash names a definition by what it says, so you can tell whether two definitions are the same one, or whether stored evidence about one still applies, without comparing them by hand. `Artifact.fingerprint` hashes an expression; `Artifact.transitionHashes`, `Artifact.fnHashes`, `Artifact.operationHashes` and `Artifact.machineHashes` give a transition, a function, a derived operation and a machine two hashes each (below); `Artifact.operationFingerprint` is a derived operation's first one; `Artifact.schemaFingerprint` hashes a Schema's interface; and `Artifact.evidenceKey` hashes a fingerprint together with who checked it and under what. All of them go through `Artifact.Hash.digest`, and this section is enough to recompute any of them outside this repository.

### The bytes that are hashed

A hash is `sha256:` followed by the 64 lowercase hex digits of the SHA-256 of the UTF-8 bytes of the canonical JSON of a two-element list: the domain tag, then the payload. An evidence key puts `ev:` in front.

```text
sha256( utf8( canonical( ["metakit/expr@4", payload] ) ) )
```

The domain tag (`Artifact.Hash.domains`) is `metakit/<kind>@<version>`:

| Tag                             | Payload                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metakit/expr@4`                | One node of an expression: its entry in the node table (below), with each child's index replaced by that child's hash. An expression's hash is its root node's                                                                                                                                                                                                                                                                                                                                                      |
| `metakit/transition@5`          | A transition's executable hash, `{ when, writes, emits, input, supplied }`: `when` is the guard's node hash; each write is `{ target, way, value }` with `target` the state path's segments, `way` the shape of the write (`set`, `add`, `append`, …) and `value` its node hash; each emit is `{ tag, when, fields }` with `fields` a list of `[name, hash]`; an absent emit guard is `null`; `input` and `supplied` are the interfaces of the transition's input and supplied Schemas, or `null` where it has none |
| `metakit/transition-contract@2` | `{ executable, ensures, state, input, supplied }`, described below                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `metakit/operation@2`           | `{ params, result, nulls, where, obligations, body }` of a derived operation, described below                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `metakit/operation-contract@2`  | `{ executable, ensures, obligations, claims }`, described below                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `metakit/fn@2`                  | `{ params, result, where, obligations, body }` of a function, described below                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `metakit/fn-contract@2`         | `{ executable, ensures, obligations }`, described below                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `metakit/machine@2`             | `{ arms }`, described below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `metakit/machine-contract@2`    | `{ executable, arms, state, start }`, described below                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `metakit/signature@1`           | `{ args, result }` of a primitive operation, described below                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `metakit/schema@2`              | A Schema's interface, described below                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `metakit/evidence@2`            | `{ fingerprint, reader: { id, version }, profile, schemaFingerprint, foreignIdentities, assumptions }`; `foreignIdentities` maps `id@version` to the implementation's identity; an absent option is left out                                                                                                                                                                                                                                                                                                        |

### A node's hash

If an expression were hashed as one text, a subterm used twice would be written twice, and a function with contracts called inside another three deep would be thousands of nodes long. So each node is hashed alone: **a node's hash is the hash of its kind and its own fields, with each child written as that child's hash.** A subterm used twice is hashed once, and the size bound counts each distinct node once.

The node's payload is its entry in the node table, the form `encodeExpr` writes (`Artifact.ArtifactEntry`): `{"_tag":"Lit","value":…}`; `{"_tag":"Path","segments":[…],"bound":d,"read":…}`, `bound` only for a read of a fold's element; `{"_tag":"Call","op":{…},"args":[…]}`, with `calls` for a foreign operation; `{"_tag":"If","cond":…,"then":…,"otherwise":…}`; `{"_tag":"Match","on":…,"cases":[[label, …]],"otherwise":…}`; and `{"_tag":"Rows","fold":…,"over":{"_tag":"List","list":…},"where":…,"value":…,"set":[[field, …]],"op":{…},"calls":…}`, with `Related` for a relation's rows and the optional keys present only when the fold has them. In the table each child is the index of an earlier entry; in the payload hashed it is that entry's hash, `sha256:<hex>`.

- **Identity is of the encoding, not of the object.** Two separately built copies of a term have one hash, and a term built with shared objects hashes as one built without them.
- **A closed subterm has one hash wherever it sits; an open one has its distance.** A bound read names its fold by distance (`bound`, 0 for the nearest), so a subterm that reads no fold outside itself is written alike at any depth, and one object used at two distances from the fold it reads is two entries and two hashes.
- **The bound counts entries.** A term is refused for size (`ArtifactLimitError`, `nodes`) as soon as its distinct entries, each literal counted once with each value inside it, pass `maxNodes`, before the rest is encoded; its depth is the height of the tree the table stands for.
- An expression and a transition still never share a hash, since their tags differ, and no term reaches itself, since a child is hashed before its parent.

### What a definition reads

Without the types it reads, one tree over an integer field and the same tree over a text field would share a hash. So a path's node holds `read`: the interface of the Schema that path reads, or `null` for a path that carries none (one built with `Path.of<T>()`). A field the definition does not read never enters its hash. An artifact carries each path's `read`, so the artifact `encodeExpr` writes has the expression's own fingerprint, and a definition whose path reads a Schema with no interface has no artifact either.

`evidenceKey`'s `schemaFingerprint` is for more of a target's Schema than the paths read, such as a table's whole row for compiled SQL. Compute it with `Artifact.schemaFingerprint(schema)`.

### What a definition calls

A call names its operation by `id@version`, which says nothing about what the operation does. If only the name were hashed, a changed body would keep every caller's hash, and two operations of one name over different types would share one. So the node of a call of a foreign operation, and of a fold with an operation, holds `calls`:

- for a derived operation (`Operation.derived`, an operation defined by a function), its definition hash;
- for a primitive operation (`Operation.define`) that declares its Schemas, the hash of its signature (tag `metakit/signature@1`), `{ args, result }`: the interfaces of its argument Schemas in order and of its result Schema (`null` where it declares none);
- `null` for an operation that declares neither.

A call of a core operator holds no `calls`: its meaning is fixed by its id (§3).

A derived operation's definition hash (`Artifact.operationFingerprint(op)`, tag `metakit/operation@2`) covers what decides a call's outcome, `{ params, result, nulls, where, obligations, body }`:

- `params`: a list of `[name, interface]`, one per parameter in the order a call passes its arguments.
- `result`: the interface of the result Schema.
- `nulls`: `"strict"` or `"own"`.
- `where`: one entry per `where` clause of the function, in order, since a call fails where one does not hold.
- `obligations`: one entry per check a composed function (`Fn.compose`, `Fn.map`, `Fn.and`, …) makes of an intermediate value, in order: `{ when, expr, schema }`, where `when` is the guard (`null` for none), `expr` the value checked, and `schema` the interface it must satisfy (`null` for none). A call fails where one does not hold.
- `body`: the function's body.

Each expression (`where`'s entries, an obligation's `when` and `expr`, and `body`) is its root node's hash, so a call inside a body holds the hash of what it calls in turn. The operation's `id`, `version`, claims, `ensures` and the labels of its checks are not covered: renaming an operation keeps its hash, and `ensures` is a promise about the result, which fails only where the function is wrong. A caller still writes `id@version` in its artifact, so a caller's hash changes when the version does.

The descriptor every call holds carries the definition, so one expression has one hash wherever it is hashed. A definition that reaches itself through these references has none (below).

### Executable and contract hashes

Compiled output, such as a statement's SQL, depends only on what runs; a proof also depends on what is claimed. If both were keyed by one hash, adding a postcondition would recompile everything, or a stored proof would be reused for a changed postcondition. So a transition, a function, a derived operation and a machine each have two hashes, `{ executable, contract }`:

- The **executable hash** covers what a reader runs. Key compiled output by it.
- The **contract hash** covers the executable hash, as a string in its payload, and what is claimed about the definition and assumed when proving it. Key a proof by it.

An expression claims nothing, so it has only its `metakit/expr@4` hash. Each payload:

- **Transition.** The executable hash is `metakit/transition@5`, in the table above: no step evaluates `ensures`, so it is not covered, and a bundle's `fingerprint` is this hash. A step refuses an input or a supplied value that is not of its Schema, so the executable hash holds those two interfaces: two transitions that differ only in an input check have two hashes. The contract, `metakit/transition-contract@2`, is `{ executable, ensures, state, input, supplied }`: `ensures` is the expression's node hash, or `null`; `state`, `input` and `supplied` are the interfaces of the transition's three Schemas, or `null` where it has none. The Schemas are there because a proof assumes the state, the input and the supplied values are values of them.
- **Function.** The executable hash, `metakit/fn@2`, is `{ params, result, where, obligations, body }`, written as a derived operation's (above) with two differences: `params` is sorted by name, since a function's caller names its arguments, and `result` is `null` for a function with no `.returns(schema)`. The contract, `metakit/fn-contract@2`, is `{ executable, ensures, obligations }`: `ensures` has one node hash per `ensures` clause, in order, and `obligations` one list per intermediate check of a composed function, holding that check's `ensures`.
- **Derived operation.** The executable hash is `metakit/operation@2` (above), which a call holds. The contract, `metakit/operation-contract@2`, is `{ executable, ensures, obligations, claims }`: `ensures` and `obligations` as a function's, and `claims` the operation's declared claims as `Operation.describe` writes them (`identity`, `absorbing`, `idempotent`, `commutative`, `associative`, `invertible` with its inverse as `"self"` or `id@version`, `monotone`, `total`), an absent claim left out.
- **Machine.** The executable hash, `metakit/machine@2`, is `{ arms }`: a list of `[tag, hash]`, the transition's executable hash for each message tag, sorted by tag. A tag is hashed, since a message names its transition by it. The contract, `metakit/machine-contract@2`, is `{ executable, arms, state, start }`: `arms` holds each tag with the transition's contract hash, sorted by tag; `state` is the interface of the machine's state Schema, whose checks are its invariant; and `start` is the start state as `Schema.toCodecJson` of the state Schema's decoded side encodes it, or `null` for a machine with none.

### The interface of a Schema

`Artifact.schemaInterface(schema)` writes what a definition reading a value of the Schema relies on. It starts from Effect's `SchemaRepresentation.toRepresentation` of the Schema's decoded side (`SchemaAST.toType`), since a definition reads decoded values: `Schema.NumberFromString` has the interface of `Schema.Number`. Every node becomes an object holding `_tag` (Effect's tag), `checks` (a list) and `domain`. A node or a check holds `domain` where its annotations hold `metakit/domain` metadata: `Money`'s currency and scale, `Decimal`'s scale, a `Currency` or `OrderedEnum`'s values (Effect puts an annotation given to a checked Schema such as `Schema.Int` on its last check, so `Money`'s sits on the `isInt` check). Each tag adds:

| `_tag`                                                                                                           | Adds                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `Null`, `Undefined`, `Void`, `Never`, `Unknown`, `Any`, `Number`, `Boolean`, `BigInt`, `Symbol`, `ObjectKeyword` | nothing                                                                                                                      |
| `String`                                                                                                         | `content: { mediaType, schema }` where Effect gives one                                                                      |
| `Literal`                                                                                                        | `literal`: the value, or `{ bigint: "<digits>" }` for a bigint                                                               |
| `UniqueSymbol`                                                                                                   | `key`: its `Symbol.keyFor` key                                                                                               |
| `Enum`                                                                                                           | `values`: the members' values, without their names                                                                           |
| `TemplateLiteral`                                                                                                | `parts`                                                                                                                      |
| `Arrays`                                                                                                         | `elements: [{ isOptional, type }]` and `rest`                                                                                |
| `Objects`                                                                                                        | `properties: [{ name, type, isOptional }]` sorted by name in UTF-16 code units, and `indexSignatures: [{ parameter, type }]` |
| `Union`                                                                                                          | `types` in order, and `mode` where the union sets one                                                                        |
| `Declaration`                                                                                                    | `id` and `payload` (its representation identity) and `typeParameters`                                                        |
| `Recursive`                                                                                                      | `depth`: a reference met again while it is being expanded, counted from the innermost (0)                                    |

A `Reference` is replaced by what it names and a `Suspend` by its body, so identifiers never enter the interface. A check with a representation identity is `{ id, payload, schemas, domain }` (`schemas` only where Effect lists some). An `Expr.refine` rule is `{ rule, domain }` with `rule` the rule's portable artifact. A check group with no identity is `{ group, domain }` with `group` its checks. Everything else in an annotation (`title`, `description`, `expected`, `examples`, `identifier`, …), mutability and field order is left out, so two Schemas that differ only there have one interface.

MetaKit's own checks carry a representation identity: `Text.schema` is `metakit/text/noNul`, `Text.wellFormed` adds `metakit/text/wellFormed`, `Ordinal.schema` is `metakit/ordinal`, and `Id.make` is `metakit/id` with payload `{ entity, minLength, maxLength, prefix }` beside `metakit/text/wellFormed`, or, for a structured key, `metakit/id` with payload `{ entity }` on the key's Schema.

The tag is hashed with the payload, so an expression and a transition never share a hash. When the rules for a kind change, its version goes up and every hash of that kind changes at once, instead of an old hash silently matching a new meaning.

### Canonical JSON

- No whitespace anywhere.
- An object's keys are sorted by UTF-16 code units (JavaScript's default `sort`, and RFC 8785's order). A key whose value is `undefined` is left out.
- A list keeps its order.
- `null`, `true` and `false` as JSON writes them.
- A number as ECMAScript's `Number.prototype.toString` writes it, which is what `JSON.stringify` and RFC 8785 use: `1`, `0.1`, `1e+21`, `5e-7`.
- A string as `JSON.stringify` writes it: `"` and `\` escaped, `\b \f \n \r \t` as those escapes, other characters below U+0020 as `\u00xx`, a lone surrogate as `\udxxx` (lowercase hex), and every other character as itself in UTF-8. Escaping lone surrogates keeps `"\ud800"` apart from the replacement character U+FFFD, which a UTF-8 encoder would otherwise merge; RFC 8785 refuses such strings instead.

### When there is no hash

A value has no hash, and the call fails with `Artifact.Hash.Unhashable`, in four cases only:

- `reason: 'opaque'`: the definition holds an `Opaque` node, a JavaScript function with no content to hash.
- `reason: 'leaf'`: it holds a value canonical JSON cannot write: `NaN`, an infinity, `-0`, a bigint, a function, a symbol, `undefined` in a list, or a class instance such as a `Date`.
- `reason: 'unidentified'`: it reads a Schema holding a check with no representation identity (a bare `Schema.makeFilter`), a declaration with none (a `Schema.Class`), a unique symbol not made with `Symbol.for`, or a key that is not a string. `detail` names the field, such as `a check with no representation identity at row.price (expected: a positive number)`. Give such a filter an identity with its `representation` annotation, `{ id, payload }`, as Effect's own checks have.
- `reason: 'cycle'`: it calls a derived operation whose definition calls itself, directly or through others, so the hash would have no end. `detail` names the chain, such as `a definition calls itself: a@1 -> b@1 -> a@1`. `Operation.derived` cannot build one, since a body can only call an operation that already exists; a descriptor built by hand can.

A definition that holds one of these anywhere, including in the body of an operation it calls, has no hash.

Every other failure is its own error. An expression past the codec's limits (`Artifact.DEFAULT_LIMITS`) fails with `ArtifactLimitError`, not "no hash". `SemanticIndex` and `Interpreter.prepare` show "no hash" as `Option.none()` and pass any other error on.

A hash is not an authorization token, a proof of correctness, or a cache key for a result, which also depends on the data it ran over.

### The manifest

`Tooling.manifest(entries)` describes a set of named definitions, built with `Tooling.Definition.expr`, `.transition`, `.fn`, `.operation` and `.machine`, as one value you can write to a file and compare with the one from another build:

| Field         | What it holds                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `format`      | `"metakit/manifest@2"`                                                                                                   |
| `definitions` | One entry per definition, sorted by contract hash: `kind`, `hash` (executable), `contract`, `references` and `canonical` |
| `names`       | `[name, contract]` pairs, sorted by name. Two names may give one hash                                                    |
| `unhashable`  | `{ name, reason, detail }` for each named definition with no hash, sorted by name                                        |

`canonical` holds two strings, `executable` and `contract`: the canonical JSON of `["<tag>", payload]` that each hash is the SHA-256 of, so you can check an entry without MetaKit; and `nodes`, that text for each node of the definition's expressions, children before parents, so every node hash a payload holds can be checked too (a machine has none of its own). An expression's `contract` is its `hash`, and its two texts are one. `references` lists, sorted, the contract hash of every definition whose hash this one's payloads hold: each derived operation it calls (a machine's are its transitions'), and a machine's transitions. Every such definition is in `definitions` too; one that no entry names is named `id@version` for an operation and `<machine>.<tag>` for a machine's transition. The references come from the definitions; `dependsOn` is not read.

`Tooling.semanticDiff(before, after)` compares two manifests. It matches by contract hash first: a hash whose name is gone from `after` and appears under a name new to `after` is `renamed`, and a hash under the same name on both sides is `unchanged`. A name on both sides with another hash is `affected` where only the hashes of what it refers to moved (its canonical texts, its nodes' included, are equal once every hash in them is replaced by one marker: a hash there names a node, whose own text is compared too, or a definition it refers to), and `changed` otherwise, so a changed operation shows every definition that calls it, directly or through others, as `affected`. A name on one side only is `added` or `removed`, and a name with no hash on either side is `unhashable`.

### Kept evidence

`Artifact.EvidenceStore` is an Effect service over a `KeyValueStore` (`layerMemory`, `layerFileSystem(directory)`, or `layer` over one in context). Its keys are `evidenceKey`s; what reads it and what each key covers:

| Reader                       | `fingerprint`                                                                                        | `reader`                                             | `profile`                              | Also in the key                                                                                                                                                                                                           | What is kept                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `Prove.machine`, per arm     | the transition's contract hash                                                                       | `@doeixd/metakit/prove`, `<package version>+prove@1` | `<solver>/<encoding>@<solver version>` | the machine's state Schema; `timeoutMs`; the evaluator's version (`Expr.EVALUATION_VERSION`)                                                                                                                              | a `True` and the tier and solver that proved it |
| `Prove.fn`                   | the function's contract hash                                                                         | as above                                             | as above                               | `timeoutMs`; the evaluator's version                                                                                                                                                                                      | as above                                        |
| `@doeixd/metakit/sql/stored` | an expression's fingerprint, a transition's executable hash, or a Schema's fingerprint for `toCheck` | `@doeixd/metakit/sql`, `<package version>+sql@1`     | the dialect                            | the statement kind and its options as canonical JSON (`table`, the input, `whereId`, `rowPrefix`, `env`, `relations`); each lowering's identity from `loweringIdentities`; for `toUpdate`, the state Schema's fingerprint | the statement's text and parameters             |

A key matches only when every part of it is the same, so a changed definition, Schema, solver, compiler, dialect or option is never served what was kept for another. Nothing else is kept: an `Unknown` (a timeout included), a refutation and a SQL refusal are worked out again on every run. A proof needs a solver backend that names its `version`; without one, or for a definition with no hash, `Prove.*` proves and keeps nothing. `sql/stored` fails with `Unhashable` instead, and throws where a lowering in `foreign` has no identity. A stored value that does not decode is a miss and is written again; a store that fails to read or write is a defect.

A prepared plan (`Interpreter.prepare`) is not kept. It is a tree of closures bound to the backend's implementations, which a string store cannot hold, and `prepare` already computes its evidence key: on `examples/metakit`'s 24 guard and write expressions a `prepare` took 0.65 ms, of which hashing the expression alone took 0.33 ms, so a plan read back by its key would save at most the rest.

### Keys and addresses

A hash names what a definition does. A key names a row, and an address names where that row sits; neither is a hash, and editing a definition changes neither (`@doeixd/metakit/key`, `@doeixd/metakit/address`).

- A key Schema is text holding no NUL and no lone surrogate (`Text.wellFormed`, `Id.make`), a safe integer, a boolean, a literal of these, a union of one kind of these, a brand of any, or a fixed tuple or a struct of key Schemas. `Key.admit` refuses every other Schema with each refused part and its reason.
- Two keys are equal exactly where `Eq.is` is true of them, and order by their parts in declared order: text by code point, numbers by value, `false` before `true`.
- A key's one text (`Key.encode`) is the canonical JSON above of the key's JSON encoding (`Schema.toCodecJson`), with `-0` written as `0`: `["t1","1/2,\"3\"",7]` for a tuple, `{"at":{"tenant":"t1","warehouse":"b\u0001"},"open":false}` for a struct.
- A key's text segments (`Key.encodeSegments`) are its scalar parts in declared order, each as `Schema.toCodecStringTree` writes it: `["t1","1/2,\"3\"","7"]`.
- Each decoder accepts only what its encoder writes: `1.0`, `-0`, `01`, spacing, an escape the encoder does not use and a field the Schema lacks are refused, never read as a key another text names.
- An address's text (`Address.text`) is the canonical JSON of a list: the root's declared name, then each field's name and `{"key": …}` holding each key's JSON, as `["inventory",{"key":{"sku":"p:1","tenant":"t1","warehouse":"boston/2"}},"qty"]`.

### The golden hashes

`packages/metakit/test/fixtures/golden.ts` holds 35 definitions (Schemas, expressions, derived operations, functions, transitions, machines) and `golden-hashes.ts` their hashes; `c7-golden.test.ts` recomputes them. A change to the canonical form that bumps no domain version fails it. To change the form on purpose, bump the version of each domain whose payload changed (`metakit/transition@5` to `@6`), which moves every hash of that kind at once, regenerate the file, and say in the commit which domains moved.

## 6. A step

A transition is one guarded step on a state: a guard (`when`) that must be true, **writes** that each give a state field its next value, and **emits**, records the step reports. This section is what `Transition.run` and `Transition.step` do with a transition, a state and an input, in this order. A reader that runs a transition outside JavaScript, such as the host of a [bundle](./bundles.md), gives the same outcome for the same values. Every expression in a step reads the state before the step: no expression sees a write of the same step.

1. **The input and the supplied values.** Where the transition has an input Schema and the input is not a value of it, the step refuses (`Input`); the same for the supplied values, such as the time, against their Schema (`Supplied`). Proofs assume both are values of their Schemas, so this comes first. A bundle's host has no Schema: it checks each slot value instead (§7) and refuses a call that fails as outside the profile.
2. **The guard.** `when` is evaluated. Only an answer of exactly `true` lets the step go on. `false` or null refuses it as a guard not met (`Guard`). A refusal refuses it as a guard that itself refused (`GuardRefused`, which carries the refusal); so does an answer that is not a boolean, carrying an `ill-typed` refusal. Both read "transition guard evaluated to false": a guard that refuses does not hold (§1, "Predicates"), so it is a guard failure, not an evaluation refusal.
3. **The values.** Every write's value is evaluated, in the order the writes are listed. Then each emit in order: its `when` (an emit without one always fires), and, only where that is exactly `true`, its fields in order. A refusal met here, a refused emit `when` included, is collected and evaluation goes on; the fields of an emit whose `when` refused are not evaluated. Write values come before emits, which decides which refusal is first.
4. **The first refusal.** If any refusal was collected, the step refuses with the first one (`Evaluation`, which carries it) and applies no write. (Where that refusal came from a step run inside the evaluation, which a bundle cannot hold, that step's own refusal is passed on.)
5. **The writes.** For each write in turn, the step checks it and then applies it. It checks against the state before the step that the write does not go to a field the variant held lacks, nor write a union's tag alone to another variant (§1, "Writing under a union"); and against the state the earlier writes left, that it does not go inside an `Option` or under a field that holds no value. A write that fails is `Unwritable`, names the target, and refuses the whole step. Since no write may go under another, the writes of one step cannot change what these checks read, so a bundle's host checks each against slots of the state before the step (each write's `requires`, [`bundles.md`](./bundles.md)).
6. **What the writes left.** The state the writes left is checked against every Schema the step keeps, in this order: the Schema the transition is bound to, at the root; then each Schema it carries, at its place, in the order they were placed (a lifted child's own Schema at the place it was lifted to; a place that holds no value owes nothing). Each check is Effect's own type-side parse of the value at that place and, where the parse accepts it, the value's *decoded form* under the member of each union the parse accepted: plain objects whose present fields are own, enumerable data properties (an empty `Schema.Struct({})` too), dense arrays, keyed lists held whole, the value a `Schema.Redacted` hides, and a `Schema.Class` instance whose fields also pass the class's field struct, which Effect's own check of a class does not test. A value that fails refuses the whole step as `Invalid`, with `at`, the stored place the check failed (a keyed row named by its key, an `Option`, a set or a union that matched no member at its own place), and `origin`, the first listed write whose target is a prefix or an extension of `at`, else the first write inside the Schema's place, else the selection of that place. A check that cannot finish synchronously refuses as `Unavailable`, never as `Invalid`, so no later union member is tried after it. Every write is applied to a candidate first: `onWrite` hears of the writes only once this check passes. A state is a value, and the check holds it to that: it freezes each plain object and array of the state before reading it, so a part changed in place after a step throws a `TypeError` in strict code, and a step may leave the parts of a state it refused frozen. Where a part of the state the step began from is frozen in depth and has passed, the check reads only what the step changed; a part that cannot be frozen in depth (a `Set`, a `Map`, an `Option`, a class instance, a proxy that refuses) is read again at every step, with every value that holds it. A keyed list's table (its rows, its tree and its index) cannot change once made: each node is frozen and keeps its arrays where only MetaKit's keyed-table code reads them (a caller reads frozen copies). It is taken as passing again only where that code made it from parts it made, never from a table built by hand; the lowered check reads a table only through that code, or as plain data, never through a method the table carries, and refuses a key two rows hold, read from the rows as Effect's parse does: a `Key.by` key by the declaration the table carries, only one `Key.by` made for the list's selection. Every check a Schema holds must be pure: a filter's answer depends only on the value it is given. One that reads anything else (a mutable set, the clock) is outside this contract: a step may answer it from an earlier step's reading of a part the step did not change, as Effect's parser reuses what it built from a Schema (it never caches an answer, so it re-runs such a filter). Step 1 checks the input and the supplied values the same way where the transition holds their Schemas, refusing as `Input`, `Supplied` or `Unavailable`. A transition whose Schemas hold a declaration with type parameters the check cannot walk (other than an `Option`, a keyed list, a declared set, a `Schema.Redacted` or a `Schema.Class`) is refused where it is built. `Compile`'s lowered step makes the same check from the plain check the transition records of each Schema, and `Compile` refuses a Schema that has none. SQL's update leaves unwritten a row the step would refuse, holding each written column to its Schema and every rule that reads one, and refuses a check it cannot state. A bundle's host does not make this check yet.
7. **The result.** The step gives the new state and the emitted records, each `{ _tag, …fields }`. In JavaScript, a step that changes nothing gives back the very state object it was given.

A step never evaluates `ensures`: it is for provers, and enters only the contract hash. `Transition.add(target, amount)` is a write whose value is `num.add(target, amount)`, so a reader needs no case for it. `Transition.replace(target, member, fields)` is a write whose value is `rec.make(fields, ...values)`: the record of the member's fields, each the value of its expression (a literal field of the member, its tag, the literal; an optional key not given, left out; a field the member holds as an `Option`, some of the value and none of null), refused where any value is. A reader that keeps a value per column (SQL) writes each column under the target from its field, null where the record lacks it; one that reads the state after the step (the checker, the prover) reads a field of the record as its value, and holds each to the member the record is a value of, and a conditional of records to the branch it takes. `Transition.make` throws where two writes share a target or one target is under another, so the order of step 5 never decides a field's value.

## 7. The profile `metakit/safe-int-k3@1`

A **profile** is a named fragment of MetaKit whose rules a reader outside JavaScript can reproduce exactly. A [bundle](./bundles.md) is written in one: it names each path its rule reads as a **slot**, and the **host**, the program that runs the bundle, supplies one value per slot for each call. There is one profile, `metakit/safe-int-k3@1` (`Language.safeIntK3`), and `Language.readiness(expr, Language.safeIntK3)` reports, at each node's path, what in an expression is outside it.

- **Values:** integers within ±(2^53−1), booleans, text, and null. Integer arithmetic past the range refuses (`unsafe-integer`); it does not wrap.
- **Nodes:** `Lit`, `Path`, `Call`, `If` and `Match`. No fold (`Rows`), no call of a custom operation, and no JavaScript (`Opaque`).
- **Operators (27):** every core operator except `num.div`, `num.rem`, `num.mulScaled`, `eq.in`, `eq.among` and the list, set and time operators. `Eq.isNot` is `bool.not` over `eq.is`, so it is in. [`bundles.md`](./bundles.md) lists the 27 with their argument counts. The `k3` is the three-valued logic of `bool.and` and `bool.or` (§1).
- **Writes:** `set`, and `add`.
- **Size:** each expression at most 64 deep and of size 2,048, the artifact codec's default limits, counted as [`bundles.md`](./bundles.md) ("Size") counts them.
- **What a path may read:** an integer (`Schema.Int`, alone or annotated, as `Money` is), a boolean, or text (`Schema.String`, `Text.schema`, a set of string literals, a union's tag), each possibly null. A path that reads a number without the integer check, a list, a struct whole, an `Option`, or a value whose Schema has a check a slot cannot state (a range, a pattern, a length) is refused when the bundle is written: step 1 refuses an input outside its Schema, and a slot that dropped such a check would let a reader run a value MetaKit refuses.

**The profile is narrower than MetaKit, and says so.** It takes a call only where every value it reads has its slot's kind and nullability, every integer is within the safe range, every text has no NUL and no lone surrogate, and a slot with a set of literals holds one of them. MetaKit itself is wider: a path read gives back a NUL or a lone surrogate unchanged (§1's text normalization applies where text is compared), and some readers cannot hold a lone surrogate at all. A host refuses such a call as outside the profile before it evaluates anything (`Conformance.slotProblem` says why), and a text literal holding a NUL or a lone surrogate is refused when the bundle is written. A host reads a `-0` slot value as `0`, as every path read does (§1, "Numbers").

So a call inside the profile has few outcomes. An expression gives a value, null, or a refusal; with every node typed (each operator given arguments of the kinds it takes), the refusals left are `unsafe-integer`, and `unmatched` for a `Match` without `otherwise` whose subject matches no case. A host must give `unmatched` where it arises, though `Expr.match` builds a match without `otherwise` only over a set of literals, whose subject outside them is outside the profile. A step gives one of these, each written in the profile's corpus (`packages/metakit/test/fixtures/safe-int-k3.corpus.json`, 7,311 calls) as shown:

| Outcome of the step    | `Transition.Why` | In the corpus                                                                                                                                                    |
| ---------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A guard not met        | `Guard`          | `{ step: 'guard' }`                                                                                                                                              |
| A guard that refused   | `GuardRefused`   | `{ step: 'guard', refused: <reason> }`                                                                                                                           |
| A value that refused   | `Evaluation`     | `{ step: 'refused', reason: <reason> }`                                                                                                                          |
| A write that cannot go | `Unwritable`     | `{ step: 'refused', reason: 'unwritable' }`                                                                                                                      |
| The new state          | none             | `{ step: 'ok', writes, emitted }`: each write's value read from the new state, in write order, and each record as `{ tag, fields }`, its fields' values in order |

An expression's call is `{ value }` or `{ refused }`, and a call the host refuses is `{ outsideProfile }`. Only `unsafe-integer` occurs as a reason in the corpus. A write the state can stop (one under a record that may be null, to a field only some variants of a union declare, or of a union's tag alone) states in `requires` what it needs of the state, each read from a slot, so a host decides `unwritable` from the slots alone; the corpus's `trap/` cases over a tag written alone and a record that may be null reach it. A write whose requirement no slot can read is outside the profile and refused when the bundle is written.

## 8. A kept value

A **kept value** (`@doeixd/metakit/kept`) is a collection or a fold over a keyed list that is computed once and then updated from the list's changes, instead of computed again. A change is a `RowDelta`: a row added, removed, updated or moved, by its key. A kept value answers what computing it afresh answers (`evaluateOperator`, `evaluateFold`, `evaluateJoin`, `evaluatePipeline`), a refusal and its reason included, and in the same order. Its law has three clauses, each held after every change of generated traces in `test/kept-laws.test.ts`, over operators and folds drawn from W1's generator:

1. **Initialising establishes the state.** `initOperator`, `initFold`, `initJoin` and `initPipeline` give the state the operator keeps for those rows.
2. **After any changes, the kept state equals the state initialised afresh from the final rows,** auxiliary state included: the rows behind each value of a `distinct`, the index a least value needs after its row leaves, each row's place. Comparing outputs alone misses an index that is wrong and not yet read. Two things are left out because they are marked unknown until read: a `reduce`'s last answer (`dirty`), and a pipeline marked with `markUnknown`, which is rebuilt from its source at its first read.
3. **The change an operator gives, applied to its last output, is its new output,** in order.

Where each operator of a pipeline keeps the law, the pipeline does; the test holds pipelines three operators deep to it.

**No kept value orders by a key's encoded text.** A pipeline, and each of `initOperator` and `evaluateOperator`, takes the Schema of the list its rows come from (`Kept.pipe(Lines, …)`; `Kept.fromExpr` reads it from the expression's path). `filter`, `map` and `join` keep the source's order. `sort` orders by its clauses, then the rows they tie by their key: a key of a list declared with `Arr.keyed(Row, Key.by(…))` part by part by `Key.order`, even past a `map` that drops the key's fields; a key of a list keyed by one field, or of a plain `Schema.Array(Row)` whose rows the host keys as it hands them in, as a scalar; a key a `group` gives as its value; a key a `distinct` gives as its value, part by part. A key the declaration would not write is refused by name. `group` and `distinct` order by their value: text by code point, numbers by value, `false` before `true`, null first, and a tuple or a record part by part, a record's fields in the order the projection builds them.

**`join` pairs a child with a parent where every part of the relation's key is equal,** a number never equal to text. A key with a null part pairs with nothing, as SQL's equality does; a part that refuses refuses the join, before a null part decides.

**`distinct` keeps a value while at least one row projects to it,** and gives a change only when a value comes or goes: a second row with the same value, or a change to a row that keeps its value, gives none. A value is a scalar, or a tuple or record of scalars; anything else, NaN, an infinity and text holding NUL refuse.
