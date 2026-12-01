# MetaKit Core Semantics & Reader Capability Matrix

Every MetaKit expression (`Expr<Env, A>`) is a pure, terminating AST over 47 closed-set core operators (`Node.CoreOpId`), optional versioned foreign operations (`Node.ForeignOp`), conditionals (`If`, `Match`), list/relation folds (`Rows`), and an explicit escape hatch (`Opaque`).

## 1. Value Domain & Observable Outcomes

Evaluation of a node against an environment produces one of four outcomes:

1. **Concrete value** — number, boolean, string, array, or plain object.
2. **`null`** — absence (including `Option.none()` and missing/undefined optional keys read through a `Path`).
3. **`Refusal`** — evaluation declined to answer (`unsafe-integer`, `non-finite`, `ill-typed`, `unmatched`, `unportable`, `unsupported`, `failed`).
4. **`Unknown`** *(static/partial readers only)* — insufficient information to decide. **`Unknown` is never `null` and never a concrete value.** Such a reader answers a predicate with a `Verdict`, which says whether it holds, not what it evaluates to: `True` where it holds in every environment asked about, `False` where the reader knows one where it is false, null or refused (`Expr.judge` carries the refusal as the `False`'s witness), and `Unknown` only where it cannot tell.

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
- **Writing under a union:** a write to a field that only some members of a union of structs declare goes only where the member the state holds there declares it. `phase.draft` written on `{ _tag: 'Closed' }`, where only `Editing` has a `draft`, refuses the step (`Unwritable`, naming the field, the variants that declare it and the variant held). The member held is told by its tag: a field every member declares as a literal of its own (`_tag` where several would do). Where no such field tells the members apart, the write refuses whatever the state holds. The member is the one held before the step, so a tag written in the same step does not admit a field of the new variant; changing the variant is a write of the whole union. So a write of the tag alone goes only where it writes the tag held: `phase._tag := 'Editing'` on `{ _tag: 'Closed' }` refuses the step (`Unwritable`, naming the union and both tags), since it would leave `Editing` without its `draft`, and `phase._tag := 'Closed'` on `{ _tag: 'Editing', draft: 'x' }` refuses too, since it would leave a `draft` that `Closed` does not declare and that a Schema refusing excess keys rejects. Neither clears or fills a field: the step writes what it is given. The typed accessor cannot name such a field (`state.phase.draft` is a type error), but data from the wire can. Every reader follows the step: `Sql.toUpdate` leaves a row whose tag column names another variant (or, for a write of the tag, another tag than the one written) as it was, `Prove.transition` takes the refusal as no counterexample, and a guard on the tag (`Eq.is(state.phase._tag, 'Editing')`) compares a text field, which SQL lowers and the prover reads.

## 2. Five-Reader Capability & Evidence Matrix

| Feature / Node | JS Reference (`Expr.evaluate`) | Partial Eval / Judge (`Expr.judge`) | PostgreSQL (`Sql.toCheck` / `toWhere`) | SQLite (`Sql.toCheck` / `toWhere`) | Tier 3 / Z3 (`Abstract` / `Prove`) |
| --- | --- | --- | --- | --- | --- |
| Core scalar ops (`Bool`, `Eq`, `Null`, `Ord`, `Num`, `Str`, `Time`) | Exact | Exact when known, else residual / `Unknown` | Equivalent SQL (safe-int / dialect caveats noted below) | Equivalent SQL (with SQLite NULL/text guards) | Sound approximation (exact on linear/QF_NIA/QF_SLIA/QF_S fragments; `Unknown` on timeout/unsupported) |
| `Arr` & `Sets` ops | Exact | Exact when known, else residual / `Unknown` | Supported subset lowered; unsupported refused loudly | Supported subset lowered; unsupported refused loudly | Sets via native Z3 `SMTSet`; array folds bounded/sound |
| `If` & `Match` | Exact (short-circuiting) | Exact when branch decided; residualized otherwise | `CASE WHEN ... THEN ... END` | `CASE WHEN ... THEN ... END` | Encoded as SMT `ite` |
| `Rows` (list & nested folds) | Exact | Partial when list/element known; residualized otherwise | Supported folds lowered (correlated/exists where supported); unsupported refused | Supported folds lowered; unsupported refused | Sound over-approximation / Z3 encoding where supported; `Unknown` otherwise |
| `ForeignOp` (`id@version`) | Runs caller-supplied `ForeignImplementations`; `unsupported` refusal if absent | Runs only when args known & impl supplied; else residual / `Unknown` | Runs caller-supplied `ForeignLowerings` for dialect; refused if absent | Runs caller-supplied `ForeignLowerings` for dialect; refused if absent | Uses declared algebraic `claims` / `Unknown` unless lowered |
| `Opaque` | Executes JS closure | Runs if declared `reads` are all known; else `Unknown` | **Refused** (not portable) | **Refused** (not portable) | Soundly `Unknown` |
| Portable codec (`@doeixd/metakit/artifact`) | Round-trips all non-`Opaque` nodes | Identical post-decode | Identical post-decode | Identical post-decode | Identical post-decode |

> **Sound approximation vs. equivalence:** SQL `CHECK` constraints pass when a row is valid and reject when the predicate is `FALSE` (`IS TRUE` / null-aware guards for `Schema.optional` and `Schema.NullOr`). Z3 proofs establish validity under the declared Schema constraints and timeout; a solver timeout or `Unknown` is **neither** a proof nor a counterexample.

## 3. Portable Artifact Versioning Policy (`@doeixd/metakit/artifact`)

- **Wire version (`CODEC_VERSION = 1`):** Every encoded artifact carries `codecVersion: 1`. Decoders reject unknown versions with `ArtifactDecodeError` (`phase: 'version'`). Additive changes that preserve v1 decoding stay in v1; breaking wire changes bump `CODEC_VERSION` and ship an explicit migration decoder.
- **Core operators (`Node.CoreOpId`):** Closed set of 47 operators. Existing core operator semantics do not change incompatibly; new behavior gets a new operator ID.
- **Foreign operations (`id@version`):** Identified by `(id, version)` where `version` is a positive integer. Breaking signature or behavioral changes must increment `version`. Registries reject conflicting registrations for the same `id@version` (`DuplicateOperationError`).
- **Bundles:** a rule written for a reader outside JavaScript, in one profile (`metakit/safe-int-k3@1`), with the values it reads as typed slots and each subterm stated once, is a bundle (`encodeExprBundle`, `encodeTransitionBundle`, `decodeBundle`). Its format is [`bundles.md`](./bundles.md).
- **Untrusted wire inputs:** Always decode with `limits` (default `maxDepth: 64`, `maxNodes: 2048`) and an explicit `allowlist` (e.g. `{ foreign: [] }` for core-only untrusted inputs). `Opaque` nodes and non-JSON-safe literals (`NaN`, `Infinity`, `-0`, functions, symbols, class instances) are always rejected.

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

| Rule | Node kinds | Built by |
| --- | --- | --- |
| Introduce a value | `Lit` | `Expr.lit` |
| Refer | `Path` | `Path.forEnv`, `Path.from`, a fold's element |
| Apply | `Call` | a core operator (`Num.add`), a custom operation (`Operation.define`) |
| Choose or bind | `If`, `Match`; `Rows` | `Expr.when`, `Expr.match`, `Expr.matchOrElse`; `Arr.any` and the other folds |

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

A hash names a definition by what it says, so you can tell whether two definitions are the same one, or whether stored evidence about one still applies, without comparing them by hand. `Artifact.fingerprint` hashes an expression, `SemanticIndex` hashes a transition, `Artifact.operationFingerprint` hashes a derived operation's definition, `Artifact.schemaFingerprint` hashes a Schema's interface, and `Artifact.evidenceKey` hashes a fingerprint together with who checked it and under what. All five go through `Artifact.Hash.digest`, and this section is enough to recompute any of them outside this repository.

### The bytes that are hashed

A hash is `sha256:` followed by the 64 lowercase hex digits of the SHA-256 of the UTF-8 bytes of the canonical JSON of a two-element list: the domain tag, then the payload. An evidence key puts `ev:` in front.

```text
sha256( utf8( canonical( ["metakit/expr@3", payload] ) ) )
```

The domain tag (`Artifact.Hash.domains`) is `metakit/<kind>@<version>`:

| Tag | Payload |
| --- | --- |
| `metakit/expr@3` | `{ artifact, reads, calls }`: `artifact` is the expression's canonical artifact, `{ codecVersion, node, requiredOps }` as `encodeExpr` writes it, with `requiredOps` deduplicated and sorted by `core:<id>` or `foreign:<id>@<version>`; `reads` and `calls` are described below |
| `metakit/transition@3` | `{ when, writes, emits, ensures, reads, calls }`: `when` is the guard's canonical artifact; each write is `{ target, way, value }` with `target` the state path's segments, `way` the shape of the write (`set`, `add`, `append`, …) and `value` its canonical artifact; each emit is `{ tag, when, fields }` with `fields` a list of `[name, artifact]`; an absent emit guard or `ensures` is `null` |
| `metakit/operation@1` | `{ params, result, nulls, where, obligations, body }` of a derived operation, described below |
| `metakit/schema@1` | A Schema's interface, described below |
| `metakit/evidence@1` | `{ fingerprint, reader: { id, version }, profile, schemaFingerprint, foreignIdentities, assumptions }`; `foreignIdentities` maps `id@version` to the implementation's identity; an absent option is left out |

### What a definition reads

Without the types it reads, one tree over an integer field and the same tree over a text field would share a hash. So an expression's and a transition's payload hold `reads`: one entry for each `{"_tag":"Path",…}` object in the payload, in the order those objects appear in the payload's canonical JSON text. Because keys are sorted, an `If` lists `cond`, then `otherwise`, then `then`. An entry is the interface of the Schema that path reads, or `null` for a path that carries none: one built with `Path.of<T>()`, or any path of an already-encoded artifact, which holds no Schemas. A field the definition does not read never enters its hash.

`evidenceKey`'s `schemaFingerprint` is for more of a target's Schema than the paths read, such as a table's whole row for compiled SQL. Compute it with `Artifact.schemaFingerprint(schema)`.

### What a definition calls

A call names its operation by `id@version`, which says nothing about what a derived operation (`Operation.derived`, an operation defined by a function) does. If only the name were hashed, a changed body would keep every caller's hash, and evidence about the old meaning would be reused for the new one. So an expression's and a transition's payload hold `calls`: one entry for each call of a foreign operation, that is each `Call` whose `op` is `{"_tag":"Foreign",…}` and each fold's `op`, in the order those operation objects appear in the payload's canonical JSON text. Because keys are sorted, a call's `args` come before its `op`, so `f(g(x))` lists `g`, then `f`; a fold's `op` comes before its `over`. An entry is the called operation's definition hash, or `null` for a primitive operation (`Operation.define`), whose JavaScript implementation has no content to hash and which stays a leaf named by `id@version`. Any call in an already-encoded artifact is `null`, as its paths are, since an artifact carries no definitions.

A derived operation's definition hash (`Artifact.operationFingerprint(op)`, tag `metakit/operation@1`) covers what decides a call's outcome, `{ params, result, nulls, where, obligations, body }`:

- `params`: a list of `[name, interface]`, one per parameter in the order a call passes its arguments.
- `result`: the interface of the result Schema.
- `nulls`: `"strict"` or `"own"`.
- `where`: one entry per `where` clause of the function, in order, since a call fails where one does not hold.
- `obligations`: one entry per check a composed function (`Fn.compose`, `Fn.map`, `Fn.and`, …) makes of an intermediate value, in order: `{ when, expr, schema }`, where `when` is the guard (`null` for none), `expr` the value checked, and `schema` the interface it must satisfy (`null` for none). A call fails where one does not hold.
- `body`: the function's body.

Each expression (`where`'s entries, an obligation's `when` and `expr`, and `body`) is `{ artifact, reads, calls }`, the payload `metakit/expr@3` hashes, so a call inside a body holds the hash of what it calls in turn. The operation's `id`, `version`, claims, `ensures` and the labels of its checks are not covered: renaming an operation keeps its hash, and `ensures` is a promise about the result, which fails only where the function is wrong. A caller still writes `id@version` in its artifact, so a caller's hash changes when the version does.

The descriptor every call holds carries the definition, so one expression has one hash wherever it is hashed. A definition that reaches itself through these references has none (below).

### The interface of a Schema

`Artifact.schemaInterface(schema)` writes what a definition reading a value of the Schema relies on. It starts from Effect's `SchemaRepresentation.toRepresentation` of the Schema's decoded side (`SchemaAST.toType`), since a definition reads decoded values: `Schema.NumberFromString` has the interface of `Schema.Number`. Every node becomes an object holding `_tag` (Effect's tag), `checks` (a list) and `domain`. A node or a check holds `domain` where its annotations hold `metakit/domain` metadata: `Money`'s currency and scale, `Decimal`'s scale, a `Currency` or `OrderedEnum`'s values (Effect puts an annotation given to a checked Schema such as `Schema.Int` on its last check, so `Money`'s sits on the `isInt` check). Each tag adds:

| `_tag` | Adds |
| --- | --- |
| `Null`, `Undefined`, `Void`, `Never`, `Unknown`, `Any`, `Number`, `Boolean`, `BigInt`, `Symbol`, `ObjectKeyword` | nothing |
| `String` | `content: { mediaType, schema }` where Effect gives one |
| `Literal` | `literal`: the value, or `{ bigint: "<digits>" }` for a bigint |
| `UniqueSymbol` | `key`: its `Symbol.keyFor` key |
| `Enum` | `values`: the members' values, without their names |
| `TemplateLiteral` | `parts` |
| `Arrays` | `elements: [{ isOptional, type }]` and `rest` |
| `Objects` | `properties: [{ name, type, isOptional }]` sorted by name in UTF-16 code units, and `indexSignatures: [{ parameter, type }]` |
| `Union` | `types` in order, and `mode` where the union sets one |
| `Declaration` | `id` and `payload` (its representation identity) and `typeParameters` |
| `Recursive` | `depth`: a reference met again while it is being expanded, counted from the innermost (0) |

A `Reference` is replaced by what it names and a `Suspend` by its body, so identifiers never enter the interface. A check with a representation identity is `{ id, payload, schemas, domain }` (`schemas` only where Effect lists some). An `Expr.refine` rule is `{ rule, domain }` with `rule` the rule's portable artifact. A check group with no identity is `{ group, domain }` with `group` its checks. Everything else in an annotation (`title`, `description`, `expected`, `examples`, `identifier`, …), mutability and field order is left out, so two Schemas that differ only there have one interface.

MetaKit's own checks carry a representation identity: `Text.schema` is `metakit/text/noNul`, `Ordinal.schema` is `metakit/ordinal`, and `Id.make` is `metakit/id` with payload `{ entity, minLength, maxLength, prefix }`.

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
