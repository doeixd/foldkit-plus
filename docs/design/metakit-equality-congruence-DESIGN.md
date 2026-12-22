# MetaKit: equality that no operator can see through (#904)

**Status (2026-12-21).** Decided as [row 296](./metakit/decisions/296.md), after the other model family's review ([`design-review-equality-codex-2026-12-21.md`](./metakit/probes/design-review-equality-codex-2026-12-21.md), verdict *adopt with changes*), whose findings this revision answers (§"Disposition of the review"). Answers `#904`. Amends row 267 (parts A, B, C and G are finished at every depth, not only at a path's leaf), row 143 (a keyed list's uniqueness is checked where the list is written, and its index never changes an answer), row 294 H (the referee loses its form clause, last, once an independent check of the logical domain holds), rule 30 (a Schema-free read of an Effect `Option` or a `Set` at a term's ingress) and `semantics.md` §3 (one revision of the core operators' meaning, behind a wire version). Nothing is built before row 296's order says so.

## The problem

Two values that `Eq.is` calls equal should give equal answers under every operator. Mathematicians call an equality with that property a *congruence*: `a == b` implies `f(a) == f(b)` for every `f`. Every reader of a term relies on it without saying so. The partial evaluator replaces a term by an equal value, the prover replaces equals by equals, SQL compares columns, and the referee (`sameAnswer`, `ops/sameAnswer.ts`) decides that two readers agree when their answers are equal. If equality is not a congruence, each of those substitutions can change an answer.

MetaKit's equality is not a congruence. The equality kernel (`same`, `nodeText.ts`, and its Effect-free mirror `same`, `loweredBase.ts`) treats three pairs of different runtime objects as one value:

- a JavaScript `Set` and the sorted list of its members (its *canonical list*);
- a *held list* (a `Keyed`, the indexed table row 143 stores a list declared with `Arr.keyed` in) and the plain array of its rows;
- an Effect `Option` and a plain record `{ _tag: 'Some', value }` or `{ _tag: 'None' }`.

Primitive operators do not treat the pairs as one. `#904` lists the operators that answer for one runtime form and refuse the other as `ill-typed`. Until this is decided, the referee works around the gap with a clause (`oneForm`) that also requires the two answers to be held in the same runtime form at every depth.

The review found the same fault on values that hold no storage form at all (H3): text the kernel equates and `rec.get` tells apart, and a record property the kernel cannot see and `rec.get` reads. So the class is wider than storage: **any distinction an operator can observe and the kernel ignores**. The decision below closes it by fixing one domain of values that every term computes on, and making every way into a term deliver a value of that domain.

### What the probes found

The first probes were run on 2026-12-20 at `ec410fbb1`; the review's probes and this revision's (2026-12-21, at `095d3eeae`) checked the findings below. All were throwaway tests from the repository root, and all of their files have been deleted. Where a probe wraps a value in a path, the state Schema is `{ p: { tags: Sets.of(String), a: Option(Int) }, lines: Arr.keyed(...) }`.

1. **The read is shallow.** Reading `$.tags` (a declared set) gives `['a', 'b']`, and `$.p.a` gives `1`. Reading the whole record `$.p` gives `{ tags: Set {'b','a'}, a: Option.some(1) }`: the conversion runs at the end of the path only. Its published type says the same: `Expr.evaluate($.p, …)` is typed `{ tags: ReadonlySet<string>; a: Option<number> }`.
2. **That shallow read makes `Eq.is` wrong on values in the declared form.** `Eq.is($.p, { tags: ['a','b'], a: 1 })` is **false**, though `rec.get` agrees field by field; `Eq.is($.p, { tags: ['a','b'], a: { _tag: 'Some', value: 1 } })` is **true**, though `rec.get` of that literal's `a` is a record. The compiled reader gives the same two answers. So a user reaches `#904` through the typed API, within `covers`.
3. **Operators read storage by runtime shape on their own.** `rec.get` opens an Effect `Option` and turns a `Set` into its list (`readHeld`, `ops/recGet.ts`); so do `arr.has` and the field reads in `ops/arrOps.ts`, and `arr.at` in `ops/arrAt.ts`. `arr.count`, `eq.in`, `eq.among` and `set.*` refuse a `Set` as `ill-typed`. (The seam map records these copies now: `seams.md`, the read-forms row and its note.)
4. **Operators also construct storage forms** (review H1). `rec.make` builds an Effect `Option` for an option field (`Option.fromNullOr`, `ops/rec.ts`) and runs a hold plan carried on a non-enumerable property of its field tuple (`FieldHoldKey`, attached by `attachFieldHold`, `writeHolds.ts`). `arr.append` builds `Option`s and runs the element's write plan (`ops/arrOps.ts`); `arr.with`, the patch folds (`ops/folds.ts`), partial evaluation's row rebuild (`ops/partialRows.ts`) and the compiled record and list builders (`compileNode.ts`) do the same. Probe: `Node.apply(rec.make, [[['a', true]], 1])` answers `{ a: Option.some(1) }`. Two field tuples the kernel equates (one carrying a hold descriptor, one not) make a `Set` and an array: a congruence failure that no read causes.
5. **Each operator decides for itself whether a held list is a list, and an index can change an answer** (review H2). Probe, with `keyed` holding the row `{ id: 1 }` and `rows` the array `[{ id: 1 }]`, which the kernel equates:

   | Operation | On `keyed` | On `rows` |
   | --- | --- | --- |
   | `arr.append(·, 1)` | `ill-typed` | `[{ id: 1 }, 1]` |
   | `arr.append(·, null)` | `ill-typed` | appends `null` |
   | `arr.append(·, { id: 1 })` | `duplicate-key` | two rows |
   | `rec.make(·)` with the list empty | `ill-typed` | `{}` |
   | `eq.in(row, ·)`, `eq.among` | refused | answers |

   And the other way: the write plan of a plain array place passes a `Keyed` through unchanged (`applyArrayPlan`, `writeHolds.ts`), storing a value its Schema refuses.
6. **Congruence fails on logical values too** (review H3). Probe: `same('\uD800', '�')` is true, and `rec.get({ '�': 4 }, ·)` answers `null` for the first and `4` for the second. A record with a non-enumerable own property `x: 2` is `same` as `{}`, `rec.get(·, 'x')` answers `2` for it, and `literal()` (`ops/core.ts`) accepts it. `keptDistinct.ts` keys a projected record by `JSON.stringify`, which depends on key order, which the kernel ignores.
7. **An untagged union can admit a value its members read differently** (review H4). Probe: `covers(Union([Struct({ a: optionalKey(Int) }), Struct({ b: optionalKey(Int) })]))({})` is true, and a deep read could give `{ a: null }` or `{ b: null }`. `covers(Union([Option(Int), Struct({ _tag: Literal('Some'), value: Int })]))` admits both `Option.some(1)` and the plain record, and `plainLiteral` (`compileHeld.ts`), which the compiled reader's environment passes through, turns both into the same object before any plan can choose.
8. **The kernel's `Option` rule is neither logical nor stored-exact.** `same(Option.some(1), 1)` is false though a path reads that `Option` as `1`; `same(Option.some(1), { _tag: 'Some', value: 1 })` is true though whether a plain record is an `Option` depends on the place's Schema (rule 30).
9. **Literals already rule the storage forms out.** `literal()` throws on a `Set`, an `Option` or a class instance, and `Expr.lit`'s type (`PlainLiteral`) refuses them. A storage form arrives only through a read (1), a construction (4), an `Opaque` result, or a raw `Node.apply`.

## The decision

**Every term consumes and produces logical values. Every crossing between storage and a term belongs to the plan derived from the place's Schema. Every representation a term may hold for speed (a `Keyed`, a lazily read row) preserves every answer and every refusal the plain value would give.**

A *logical value* is one of: `null`; a boolean; a finite number; well-formed text (no lone surrogate); a `Date`; a pattern; an Effect data type the language computes on (`BigDecimal`, `DateTime`: L2's table below says which); a dense list of logical values; or a *logical record*, a plain object whose own properties are enumerable, string-keyed data properties holding logical values. It never holds a `Set`, an Effect `Option`, a record that stands for an `Option`, a lone surrogate, a non-enumerable or symbol-keyed property, or any other class instance. A list may be held as a `Keyed`, or as a lazy view of stored rows (item 1); that is how the list is held in memory, not a second value. On this domain, equality is a congruence by construction, and laws check the construction.

1. **The read plan reads to every depth** (finishes row 267 A and C). Reading a place converts the stored value to its logical value at every level, by the place's Schema: a declared set becomes its canonical list (members converted first, then sorted and deduplicated by the kernel; item M2 below), a declared `Option` becomes what it holds or `null`, and a declared struct becomes a record of exactly its declared fields, a field holding no value read as `null` (open question 1). A list reads element by element. **A held list stays a `Keyed` and is read lazily** (review M1): where its rows need a conversion, the read gives a view over the stored table that converts a row when a row is read (`at`, `get`, a pinned fold's row) and memoises it, answers `size` from the table, and materialises converted rows only for a consumer that takes the whole list; where its rows need none, it is the table itself. The plan is derived once per Schema AST, extending `heldFormOf` (`heldForms.ts`) from a leaf table to a tree, cached by the AST's fingerprint, and is the identity where nothing below a place holds a storage form. Evaluation, `Path.get` on a typed path, the compiled reader, the loaded bundle and partial evaluation all read through this one plan. **The compiled reader reads its environment through the plan, never through `plainLiteral`'s conversion by shape**, which erases the distinction a union needs (finding 7).
2. **A union is read by the member that admits the value** (finishes row 267 B; review H4). The plan chooses by the members' own checks in the union's order. Where every member that could admit a value reads it alike (scalars, structs with no storage form and no optional field), the plan is shared and no member is chosen at run time. Where a literal field discriminates the members, the plan chooses by it. Where two members whose reads differ both admit the value, the read refuses it by name, and `covers` leaves that value out (`covers` and the plan call one function to decide it, so the two cannot disagree); a checker or prover claims nothing of a value it has not shown readable. Row 291's `State` check is unchanged: such a state is one a step admits and a term cannot read whole.
3. **What enters a term with no Schema is read by its runtime shape, by one function** (amends rule 30; open question 2). That covers a path with no Schema, an `Opaque` result and a foreign result with no declared result Schema. The function turns a genuine Effect `Option` into what it holds or `null`, and a `Set` into its canonical list, at every depth: each has one meaning whatever the Schema. A plain `{ _tag, value }` record stays a record. A foreign operation that declares its result Schema (`ForeignOp.result`) is read through that Schema's plan. Everything else outside the logical domain is refused by name (`unsupported`) where it enters, as `literal()` refuses it now, which `literal()` extends to a non-enumerable or symbol-keyed property. A *storage API* (a Schema-free `Path.get`, which returns what the state holds) keeps storage semantics: this function runs where a value enters a term, not in every read of the state. *Clarified 2026-12-21:* the `Opaque` result meant here is a term's (`Expr.opaque`). What a `Transition.opaque` body returns, and the list `Machine.each` writes back after a child's step, never enter a term: they are stored states, go to the write as they are, and keep an Effect `Option`, a held `undefined`, a deleted key or a `Map` where the place's Schema admits it. Step 2 read both through this function, which made `none` null before the write (`machine-each-review`, `soundness-machine2b`). The two are told apart by what the node is, made by its constructor, not by the value's shape.
4. **Text in a term is well-formed** (review H3). The plan and the ingress function replace a lone surrogate by U+FFFD, in values and in record keys, as the kernel compares text now; a text operator that could split a surrogate pair works by code point or replaces the half it leaves. The build's census lists each `str.*` operator against this. The kernel's own lone-surrogate rule then has nothing to equate, and `same` refuses a lone surrogate as outside the domain, as it refuses a `Set` (item 7).
5. **Construction produces logical values** (review H1). `rec.make`, `arr.append`, `arr.with`, the patch folds, partial evaluation's rebuilt rows and the compiled record and list builders build plain logical values: an option field holds its value or `null`, a set field the canonical list. Storage is rebuilt only by the *destination's* write plan, when the value is written to a place. The hold metadata a field tuple carries (`FieldHoldKey`) and `arr.append`'s element hold are deleted: a term's operands carry no executable storage metadata. `Rec.make`'s type is the struct's logical type, not `S['Type']`. `semantics.md`'s sentence on `Transition.replace` (a field held as an `Option` is "some of the value and none of null") moves from the value of the `rec.make` to the write that stores it.
6. **Every operator reads a list through one protocol, and the index never changes an answer** (row 143's "one type with a recorded fact"; review H2). `eq.in`, `eq.among`, `set.*`, `arr.include`, `arr.exclude` and `rec.make`'s field list take list operands through `rowsOf` (`pathStore.ts`), as `arr.count` already does. An operator answers with a `Keyed` where the `Keyed` can hold its answer, which keeps row 143's O(log n) writes; **wherever it cannot (an element that is no row, `null`, a row whose key another holds, a key the table cannot read), the operator answers the plain list the array operation gives**, never a refusal the array would not give. Uniqueness is a fact of the place: the write into a keyed place builds the table and refuses `duplicate-key` there (as the hold plan's write half already does), and the write into a plain array place stores a `Keyed`'s rows, not the table. A later operation never assumes uniqueness because a list once had a key.
7. **Operators read no storage.** The calls to `readHeld` in `ops/recGet.ts`, `ops/arrOps.ts` and `ops/arrAt.ts`, and `readable` in `ops/arrOps.ts`, are deleted.
8. **The kernel is equality on logical values.** `same` and its mirror drop `optionHeld`/`optionOf`, the `Set` branch of `compared` and the lone-surrogate rule. They keep reading a held list (and a lazy view) as its rows, `-0` as `0`, and lists, records (by their own enumerable keys, in any order), `Date`s, patterns and Effect data types as today. `refusedForEquality` and `equalityRefusal` refuse a `Set`, an Effect `Option` and a lone surrogate as outside the domain (`unsupported`); the `Option` must be refused explicitly, since it carries Effect's `Equal`. After items 1 to 5 no reader hands the kernel one; the refusal is for a raw `Node.apply` and for a defect. Every other encoding of logical equality reads the kernel's: `keptDistinct.ts` keys a projected value by the kernel's canonical encoding (keys sorted), not by `JSON.stringify`.
9. **Every other equality is classified by what it compares** (review M3). `Eq.equivalence(schema)` compares stored values of `schema`, so it reads both through the Schema's plan and then calls `same`. `hostBatch.ts`'s agreement compares a `Value` answer with `sameAnswer`, and a `Stepped` answer's state, emitted records and writes, which are stored values, with `sameStored` (`storedSame.ts`), so it still detects a lost storage change. `sameStored` stays the equality of commutativity, change detection and incremental maintenance (rule 32).
10. **The referee is the kernel, last** (review H5). `sameAnswer` deletes `oneForm` only after the independent check of the logical domain (below) is green and its mutations are killed; two values are then one answer exactly where `same` calls them equal.
11. **The types say what is read and built, to every depth** (finishes row 267 G; review L2). A path's read type, and `Rec.make`'s result, is the logical type of its Schema, recursively: `ReadonlyArray<E>` for a declared set, `A | null` for a declared `Option`, a struct's declared fields each present, an absence as `| null`. The mapped type keeps atomic types (`Date`, `BigDecimal`, `DateTime`), tuples, brands and readonly-ness, and stops at a `Keyed` (read as `ReadonlyArray<Row>`). `Expr.evaluate($.p, …)` is typed `{ tags: ReadonlyArray<string>; a: number | null }`, and `Eq.is($.p, { tags: ['a', 'b'], a: 1 })` needs no cast.

The one idea: **storage never crosses into a term, and nothing a term holds is finer than its equality.** The kernel's form equations, the referee's form clause, the operators' storage reads and the constructors' storage builds all compensated for a crossing. When the crossing has one place, all four go.

### Which conversions belong to a term (L2)

`heldFormOf` (`heldForms.ts`) converts more than sets and `Option`s. The table says where each conversion lives after this decision.

| Declared form | In a term (the plan's logical value) | Where its other conversions live |
| --- | --- | --- |
| `Sets.of`, `ReadonlySet`, `HashSet` | the canonical list | the write plan rebuilds the declared set |
| `Option` | the value or `null` | the write plan |
| `Arr.keyed`, `Key.by` | a `Keyed` (or its lazy view) | the write plan builds and checks the table |
| `Date`, `DateTimeUtc` | the `Date` / `DateTime` as today | SQL's and the prover's scalar lowering (unchanged) |
| `Duration`, `BigDecimal` | the Effect data type as today | SQL's and the prover's scalar lowering (unchanged) |
| A form `heldFormOf` refuses (`DateTimeZoned`, …) | refused where the path is built, as today | |

### The laws that hold it

These belong in item 74's test, over its enumerators.

- **Congruence.** For every primitive operator, every argument position, every pair `a`, `b` with `same(a, b)` drawn from logical values the plan reads, and the other operands from the pool: `sameAnswer(f(…a…), f(…b…))`, inside a list and a record too. The pool gains what the review found it lacks: a record keyed by U+FFFD beside a lone-surrogate key, text pairs around surrogates, records whose keys come in two orders, keyed lists beside non-row elements and `null`, and empty keyed lists as field lists.
- **Answers are logical.** Every reader's answer, and every operator's result on logical operands, is a logical value at every depth (the definition above, checked whole: no `Set`, no Effect `Option`, no class instance, no non-enumerable or symbol-keyed property, no lone surrogate). A `Keyed` and a lazy view are allowed.
- **A whole value reads as its parts.** For every stored value `s` of a struct Schema and each declared field `k`: `same(rec.get(read(s), k), read(s.k))`; and the same for a list's positions and a keyed list's rows.
- **An index changes no answer.** For every list operator and every keyed list `k`: `f(k, …)` and `f(rowsOf(k), …)` give answers `sameAnswer` calls one, refusals included.
- **Stored equality is finer than logical equality**, qualified (review M3): for stored values `s`, `t` of **the same Schema at the same place whose reads both succeed**, `sameStored(s, t)` implies `same(read(s), read(t))`.

**The check of the domain is independent of what it checks** (review H5; row 294 A, B and H). The present harness (`test/support/smallEquality.ts`) builds its pairs by finding the forms the build removes, skips held lists' rows, lets a class instance and some refusals through, and reads only the reference and `Compile.expr`. Before any other step, it gains an oracle that computes each expected logical value from the enumerated stored fixture and its declared place, by its own table, not by the plan, `readHeld` or the kernel: it reads keyed rows, tells an intended plain `{ _tag: 'Some' }` record from an encoded `Option` by its place, flags every value outside the domain (class instances included), and requires every read it expects to succeed to succeed, so a refusal is a finding, not a decline. Every reader joins it: the reference, `Compile.expr`, `Compile.transition`'s lowered step, the loaded bundle, and residualize with an empty environment.

Mutations, one per guarantee, in one spec (`small-agreement-equality.mutations.ts`, which holds two now):

- the read made shallow again;
- the read of a keyed list made eager (caught by the cost row, M1);
- `eq.in` refusing a `Keyed`;
- `arr.append` on a `Keyed` refusing a non-row element;
- `arr.append` refusing `duplicate-key` on a `Keyed`;
- `rec.make` building an Effect `Option` again;
- the kernel equating an Effect `Option` with its plain record again;
- the kernel ignoring a non-enumerable property while `rec.get` reads it;
- one operator calling `readHeld` on its operand again, with a stored value fed past the plan;
- the union read choosing the first admitting member where two read differently.

Each must turn a law red.

## Disposition of the review

All twelve findings were checked against the source at `095d3eeae`, by reading the cited code and by a throwaway probe of each behavioural claim (deleted). All twelve are accepted; none is rejected. Two are accepted with a design other than the review's suggestion, and say why.

| Finding | Verdict | Evidence | Section changed |
| --- | --- | --- | --- |
| **H1** Operators construct storage forms | Accepted | `rec.make` answers `{ a: Option.some(1) }` (probe); `Option.fromNullOr` and `readFieldHold` in `ops/rec.ts`, `Option.fromNullOr` and `compileNodeElementHold` in `ops/arrOps.ts`, `attachFieldHold`'s non-enumerable `FieldHoldKey` in `writeHolds.ts` | Probes 4; decision 5, 11; laws (mutation); size; order step 4 |
| **H2** The keyed protocol does not give congruence | Accepted | All four rows reproduced by probe (`append(keyed, 1)` and `(keyed, null)` `ill-typed`, `rec.make(emptyKeyed)` `ill-typed` against `{}`); `Keyed.append`'s `notARow`; `applyArrayPlan` returns a non-array unchanged | Probes 5; decision 6; law "an index changes no answer"; order step 5 |
| **H3** Congruence fails on logical values | Accepted | `same('\uD800','�')` true, `rec.get` `null` against `4`; `same({}, hidden)` true, `rec.get(hidden,'x')` `2`, `literal(hidden)` accepted (probe); `keptDistinct.ts` keys by `JSON.stringify` | The problem; probes 6; the logical domain; decision 3, 4, 8; pool; order step 2 |
| **H4** Untagged unions read ambiguously | Accepted, own design | Both `covers` probes true; `plainLiteral` gives one object for both. The review's suggestion (shared plan, discriminator, named refusal) is taken; this note adds that `covers` and the plan call one function, so `covers` leaves out exactly the values the read refuses and no refusal counts against a goal | Probes 7; decision 1 (compiled reader), 2; seams (domain); SQL and prover |
| **H5** `oneForm` goes only after an independent check | Accepted | `smallEquality.ts`: `transformed` returns a held list unchanged; `storageIn` ignores class instances; `forms` are the forms the build removes; two readers; the mutation spec holds two | Decision 10; "the check of the domain is independent"; order steps 1 and 9 |
| **M1** The deep read's cost on keyed lists | Accepted | `readOnce.ts`'s header (a keyed list read in place, rows one at a time); probe: `arr.count` of 100,000 rows 2.4 µs, an eager conversion of 100,000 rows holding an `Option` 11.4 ms (local, illustrative) | Decision 1 (lazy view); mutation; cost; order step 3 |
| **M2** Set deduplication on write-back | Accepted | `covers` admits a set of `Struct({ a: optional(Int) })` holding `{}` and `{ a: undefined }` (probe; with `optionalKey` it is refused); both read as `{ a: null }` | Decision 1; "Migration" (stored values); `semantics.md` owed |
| **M3** Other equality consumers | Accepted | `Eq.equivalence` returns `sameValue` on `Schema.Type` values (`ops/traits.ts`); `answersAgree` compares state, emitted and writes with `sameAnswer` (`hostBatch.ts`) | Decision 9; fourth law qualified; seams |
| **M4** Path identity, hashes and compatibility | Accepted, own design | `readsAlike` (`ops/kind.ts`) compares shallow `forms`; residualize's `same` uses it; `semantics.md` §3 forbids an incompatible change under one operator ID. The review offers new IDs or an amended policy; this note amends the policy behind a wire version, since new IDs would keep the old, non-congruent operators in the closed set beside the new | "Migration" |
| **M5** SQL and prover claims too broad | Accepted | SQL's `eq.in` takes only a literal array (`sqlOperators.ts`); the prover's set equality is extensional (`prove/lowerTerms.ts`), excludes a keyed append from the count rewrite (`mayBeKeyed`, `prove/lowerNode.ts`) and derives distinct keys from writes (`keysDistinct`, `prove/transition.ts`) | "What it breaks" (SQL and the prover); order step 8 |
| **L1** The seam inventory is stale | Accepted | `seams.md` line 26 and its note already list the three operator copies; `readsAlike`, `hostBatch.ts`'s `sameAnswer` and `ops/traits.ts` are cells the note did not name | Seams (Before cells re-read from the map at `095d3eeae`; rows added) |
| **L2** The logical type needs a definition | Accepted | `heldFormOf` covers timestamps, durations, decimals and `HashSet` | "Which conversions belong to a term"; decision 11 |

**The nine known `#904` entries.** The review's table holds: eight are removed directly by decision 1, 7 and 8; the ninth ("other operators answer for a held list or refuse it", which includes `rec.make` and the non-duplicate append failures) needed H2 and is now decision 6. The new findings (H1, H3, H4) enter the harness as known entries of their own, keyed `#904`, before step 2 starts, so each is found red first.

## Alternatives weighed

**(A) Operators that read every form.** Every operator would read its operands through a reader that accepts every storage form. For the `Keyed` this is right, and the decision takes it (decision 6): a held list is a list, read through one protocol, with the index unable to change an answer. For the `Option` it cannot be done: whether `{ _tag: 'Some', value: 1 }` is an `Option` depends on the Schema of the place it came from, and an operator has no Schema. For the `Set` it can be done, but it puts the boundary into some thirty operators, the compiled mirror's copy of each and every future operator, with a shape test on every call. Rule 30 settled that the crossing happens in one place.

**(B) Equality that sees the form.** Two values would be equal only in the same runtime form. Then `Eq.is($.lines, [{ id: 1 }])` would be false for every keyed list (no literal can be a `Keyed`), contradicting row 143; `Eq.is($.p, $.q)` would answer by storage the Schema leaves open; a key's `Equivalence` and the content hash would disagree with `Eq.is`; and SQL and the prover, which model one form, could not express it. (B) makes the language's equality depend on the in-memory representation. Effect's `Equal` does that, and this is where MetaKit's meaning parts from Effect's deliberately: a term's equality is SQL's and the prover's, over logical values. Effect's `Equal` stays what the Effect code around MetaKit uses (`keyedList.ts`, `ops/core.ts`).

**(C) Two named equalities.** *Logical* (the kernel) and *observational* (same form at every depth), with a law that observational implies logical. This names the gap without closing it: probe 2's wrong `Eq.is` stays wrong, and every reader that substitutes equals must know which equality it may substitute by. Rule 32 already allows one second equality, stored-exact, because it answers a different question (was a change lost?); the qualified fourth law relates the two.

**Why the boundary.** The forms are a fact about storage, and the language has one place that knows storage: rule 30's plan, which reads the Schema. Putting every crossing there, in both directions, makes the bad state unrepresentable (AGENTS.md, "Correct by construction before checked"). The review's H3 shows that "no storage" alone is not enough: the domain must also exclude what the kernel cannot see. Hence a defined logical domain, enforced at every ingress, and the laws as a check of the construction.

## What it breaks

- **What a composite read evaluates to, and its type.** `Expr.evaluate`, `Path.get` on a typed path and the compiled reader return a record's set fields as lists, its `Option` fields as values or `null`, and every declared field present, at every depth. `Rec.make`'s value and type are logical. A published-API change: Jev, type tests, a changelog entry under Unreleased.
- **The whole-value write converts to every depth.** `p := q` reads `q` as a logical value and stores it back in `p`'s declared forms: `Set`, `Option`, each field's absence, a keyed table built and checked, a `Keyed` written to a plain array as its rows. Item 67's round-trip law (`item67-law.test.ts`) gains a struct holding a set, an `Option`, an optional key and a keyed list, written whole.
- **`Transition.replace`.** A field held as an `Option` is "some of the value and none of null" at the write, not in the `rec.make` value; `semantics.md` §6's sentence moves.
- **`duplicate-key` moves to the write; list operators stop refusing for the index.** A guard or an emit that builds a list with two rows of one key, or a non-row element in a keyed list, now answers a plain list. A step that writes such a list to a keyed place refuses `duplicate-key` at the write's check, with another stage and place in `Why`.
- **The kernel refuses a `Set`, an Effect `Option` and a lone surrogate**; `literal()` refuses a non-enumerable or symbol-keyed property. `equality-kernel.test.ts` loses its `Option`-form, set and surrogate rows; their meaning moves to the read's tests.
- **`Opaque` and undeclared foreign results.** An `Option` or `Set` returned by host code reads as its logical value; a class instance or `Map` is refused where it enters.
- **A union that admits a value two members read differently** refuses that value's whole read by name, and `covers` narrows to leave it out.
- **A set of composite members can read with fewer members than it stores** (M2), where two stored members read alike.
- **The referee, last.** `oneForm` and its `#904` test go after step 9's condition.

### SQL and the prover: what holds, and what tests hold it (M5)

The logical direction is what both targets already model, but this note claims no more than tests show. What stays as it is:

- SQL's `eq.in` takes only a literal array of candidates; a list read from state stays `unsupported`.
- The prover keeps `mayBeKeyed`'s exclusion of a keyed append from the count rewrite, and `keysDistinct`'s premise (a written append's key is no held row's), which still holds because the write refuses `duplicate-key` (decision 6). In a guard, where an append no longer refuses, the prover claims nothing from distinct keys.
- A composite the prover cannot lower answers `Unknown`, and one SQL cannot state is refused by name.

The agreement tests that must pass before either target claims a new case (rows of item 74's test, against the reference):

- a guard that builds a list with a duplicate key, or appends a non-row to a keyed list, and reads its count, membership and element: the prover's answer (`Unknown` or agreeing), never a `True` the reference contradicts;
- a canonical set of composite members, including two stored members that read alike (M2): the prover's extensional equality and SQL's read of the column against the reference;
- a whole-record `Eq.is` over a record holding a set and an `Option`, on both targets;
- a value an ambiguous union admits (H4): both targets refuse or answer `Unknown`, never a fact;
- `Transition.replace` writing a struct with an `Option` field and a set field: SQL's columns and the prover's state after, against the reference's stored state.

## Migration: identity, hashes and stored values (M4)

Three identities are kept apart.

- **Row keys.** `Key.encode`, `Key.hash` and a key's `Equivalence` take admitted key Schemas (scalars, tuples, structs of them), which hold no storage form and no optional field; their encoding and hash are unchanged (`semantics.md`, key identity). The build adds one census line that no admitted key Schema reaches a deep plan that is not the identity.
- **Definitions and the read plan.** A definition's hash already covers each path's serialized `read` and `forms` (`semantics.md` §5). The deep plan is a function of the path's Schema, so the build checks, as a law over the enumerators, that two paths whose serialized `read` is equal derive equal plan fingerprints; where that fails, the plan's fingerprint joins the hash and the artifact decoder's claim check (`artifactClaims.ts`). `readsAlike` (`ops/kind.ts`), which residualize uses to decide that two terms are one, compares the paths' plan fingerprints, not their shallow `forms`: two paths with one key and one shallow form but different optional fields below read differently after this change (the review's probe).
- **The core operators' meaning.** `semantics.md` §3 says existing core operator semantics never change incompatibly under one ID. This change does change them (`arr.append` on a `Keyed`, `rec.make`'s value, `eq.in` on a `Keyed`, the kernel on a `Set`). New operator IDs would leave the old, non-congruent operators in the closed set beside the new ones: two ways to append, one wrong. Instead §3 gains one sentence: *a revision of the core operators' meaning is made only with a wire version*, and this one bumps `CODEC_VERSION` to 4, so an artifact encoded at 3 is refused, not reread under the new meaning (re-encode the definition, as §3 already says of a wire change).

Stored evidence and versions, by row 295 E (every version a stored answer is filtered by is tied to its code):

- `EVALUATION_VERSION` 7 → 8 (`evaluationVersion.ts`): every stored evaluation answer, golden answer and corpus entry is recaptured once by row 103's procedure.
- The lowered runtime contract `metakit/lowered@2` → `@3` (`compileJsPipeline.ts`): compiled and loaded bundles built at `@2` are rebuilt.
- `prove@` bumps where a prover lowering changes (decision 6's guard case), invalidating its kept `True`s.
- **Stored state and history do not migrate.** The plan's storage half is unchanged in what it stores: a state stored before reads under the new plan as its logical value, and the history codec holds stored values. Two exceptions are recorded: a recorded `duplicate-key` refusal now carries the write's stage and place, so history fixtures holding one are recaptured; and a set of composite members whose stored members read alike (M2) reads with fewer members, and a write of it back stores the canonical set. A write whose logical value equals what the place reads is a no-op and keeps the stored value unchanged, so no state loses a distinction unless a step changes that set.

## Size

Larger than the first estimate (twenty files, 800 lines), as the review said. One package, about forty files, roughly 2,000 lines changed, plus the recaptures:

| Part | Lines |
| --- | --- |
| The independent oracle, the laws' new pool, readers and known entries, ten mutations | about 400 |
| Ingress: the logical domain, the Schema-free read, `literal()`'s refusals, well-formed text and the `str.*` census | about 150 |
| The deep read plan: a tree on `heldFormOf`, union member choice shared with `covers`, the lazy keyed view, consumed by `ops/eval.ts`, `path.ts`, `compileNode.ts` (emitted as data, `plainLiteral` out of the reader) and `interpreterPrepare.ts` | about 400 |
| The deep write half: whole-value writes, keyed table built at the write, `Keyed` to a plain array, canonical sets, no-op kept | about 180 |
| Construction logical: `rec.make`, `arr.append`, `arr.with`, folds, partial rows, compiled builders; `FieldHoldKey` deleted | about +200, −250 |
| The list protocol with fallbacks to the array answer; `readHeld` deleted in operators | about +150, −80 |
| Kernel and mirror shrink; `keptDistinct` on the kernel's encoding | about −60, +30 |
| `Eq.equivalence` through the plan; `hostBatch.ts` classified | about 60 |
| Identity: `readsAlike` by plan; versions; `semantics.md` §3's sentence; the plan-fingerprint law | about 80 |
| SQL and prover agreement rows | about 200 |
| The cost benchmarks (below) | about 100 |
| The logical read and build types, with type tests | about 200 |
| `semantics.md` ("Equality", "Reading what was written", "Value Domain", §3, §6) and `seams.md` | |

**Cost** (open question 3). The read is identity where nothing below a place holds a storage form, and lazy over a keyed list. It is measured, not argued: count, indexed access, pinned lookup, append, replacement, whole-record equality and a nested set, at 1,000, 10,000 and 100,000 rows, before step 3 and after it, under item 66's step-time gates, which stay. A keyed `arr.count` must stay O(1) and a pinned lookup O(log n): the eager-read mutation above is caught by these rows.

## Order

Soundness work: probe 2 gives a wrong `Eq.is` to a user on a value in its declared form. It runs in the soundness lane, as one piece, in this order. Each step ends green on the laws it owns and keeps the others' known entries reproducing. *From step 3 on ([row 302](./metakit/decisions/302.md), rule 48):* a step builds its new answer with nothing reading it, then switches every reader in one commit; a reader that cannot follow refuses by name in that commit. Step 2 moved evaluation alone, and nine test files went red.

1. **The independent check, red** (H5). The oracle, the new pool, every reader, the new known entries (H1, H3, H4) and the ten mutations; the cost benchmarks' baseline.
2. **The logical domain at ingress** (decision 3, 4): `literal()`'s refusals, the Schema-free read, well-formed text and the `str.*` census.
3. **The read plan to every depth** (decision 1, 2), the lazy keyed view and the compiled reader off `plainLiteral`, with the deep write half. "A whole value reads as its parts" and "answers are logical" turn green for reads; the cost rows are measured. *Added 2026-12-21 from the specification step (W12 item 78 (b), `4f4af1c98`), which lists the first two as open until this step closes them:* a lone surrogate below the top of a declared value, in a value or a key, is still read as it is; an Effect `Option` where the declared Schema admits none is read instead of refused by name; and `semantics.md` §1 says an `Option` deeper inside an `Unknown` value is read as part of that value, which decision 1 ends, so a declared `Option(Unknown)` holding `Some(Some(1))` reads as `1` and the sentence changes with this step. *Non-finite numbers:* decision A admits only finite ones, and step 2 made only the Schema-free read refuse them, so readers disagreed and the `cannotRefuse` fact was wrong. Until this step every reader lets `NaN` and the infinities through a path, as an operator refuses them where it always did; this step makes a read refuse them in every reader together, with `covers`, `cannotRefuse` and SQL.
4. **Construction logical** (decision 5). "Answers are logical" turns green for operators. The hold descriptors an encoded `rec.make` carries go with it. Until then a decoder refuses an intermediate record whose descriptor no receiver Schema accounts for, since a sender's descriptor must not grant Schema-backed behaviour; three cases of `cross-fixture-structured` are known entries this step removes.
5. **The list protocol** (decision 6, 7). Congruence and "an index changes no answer" turn green for keyed lists.
6. **Other equalities** (decision 9) and `keptDistinct`.
7. **Identity and versions** (Migration): `readsAlike`, the plan-fingerprint law, `EVALUATION_VERSION`, `lowered@3`, `CODEC_VERSION` 4 and §3's sentence; the recaptures.
8. **SQL and prover agreement rows** (M5); a `prove@` bump where a lowering changes.
9. **Kernel, then referee** (decision 8, 10). The kernel restricted; then `oneForm` deleted, only now that step 1's oracle is green and its mutations killed. Item 78 (c)'s laws stay green without it.
10. **Types** (decision 11), with Jev.
11. **`semantics.md` and the seam map.**

### What item 80's work found for step 3 (2026-12-21)

- **A class instance has two answers, and step 3 picks one.** A path that keeps its forms gives the instance to the operator unread, so `Opt.isSome` answers and `Eq.is` refuses. A path with no forms walks it and refuses it as `unsupported`. It holds for every instance, a `Schema.Class` value with only its declared keys included, and for a `Map` or a function under a key the Schema does not declare. `Schema.is` admits them and `covers` does not. A deep read has to look at the instance, so it either refuses in both or keeps it opaque in both. *Known entry:* `artifact-decoder-conformance.test.ts`.
- **A caller's code reads through a view.** `callerView.ts` shows an `Expr.opaque` function the reader's one traversal, with an `Option` still an `Option`. The deep read must be made over that traversal and leave the view's forms alone, or the function and the paths beside it part again.
- **A stored state is not read at all.** An `Opaque` of `gives: 'state'` (row 303) and a list patch's fields skip the read, by `Node.Evaluate`'s third argument. A read plan applied to every node's answer would convert them.
- **The deep write half has two plans to join.** `Machine.each` holds a written null by the list row's Schema, and the child's own step by the Schema its transition declares. Where they declare absence in different forms one refuses what the other stores. *Known entry:* `each-written-null.test.ts`; ten ordered pairs differ, among `NullishOr`, `UndefinedOr`, `optional`, `optional(NullOr)` and `optionalKey`.
- **A rebuilt keyed list forgets how much of it is known.** `Keyed.rebuild` and `keyedRebuild` drop `whole`, which a partial reader needs. The lazy keyed view should carry it.
- **A step written as code cannot name one row.** `Transition.opaque` with `writes` at a place inside a keyed list throws that its body wrote the list, since the check for stray writes does not look inside one. Declare the list.

Relative to the other items:

- **Item 78 (c).** Landed; step 9 amends it. Its laws are kept.
- **Item 78 (b), the specification step.** Briefed after step 11: it is written from `semantics.md` alone, which describes a shallow read now.
- **Item 74.** Steps 1 and 8 add rows; the congruence law is the equality row's bounded-exhaustive check, which (e) owes.
- **Item 75.** Neither part blocks this work. (b) exports the read plan as the read-forms row's table rather than build a second. (a), which makes a path's forms required, leaves decision 3 only for `Opaque` and foreign results.
- **Item 76.** Its domain interface names "reads under forms"; after step 5 a domain supplies one logical read. The interface is fixed after step 5.
- **Item 77.** Its gate runs unchanged.

## Seams

The concepts this note touches are equality of two values, a value's read forms, absence (a nested absence reads as `null` inside a record), key identity (where `duplicate-key` is decided), the domain of an answer (what a logical value is), and a term's identity (when two paths read alike). *Before* is the seam map (`packages/metakit/docs/seams.md`) at `095d3eeae`.

### Equality of two values

| Reader | Before | After |
| --- | --- | --- |
| Reference step and evaluation | *consumes* `same` (`nodeText.ts`) in `ops/eq.ts`, `ops/traits.ts`, `ops/sameAnswer.ts`, `machineMake.ts`; `sameAnswer` in `temporalDiagnoseFacts.ts` | *consumes* `same` on logical values; `ops/traits.ts`'s `equivalence` reads through the plan first; `sameAnswer` is `same` |
| Compiled step | *consumes* `same` (`loweredBase.ts`) in `loweredOps.ts` | the same; the mirror shrinks identically, held by `equality-kernel.test.ts` |
| Loaded bundle | *consumes* `same` (`loweredBase.ts`); `sameAnswer` in `hostBatch.ts` | `same` unchanged; `hostBatch.ts` *consumes* `sameAnswer` for values and `sameStored` for states, emits and writes |
| Residualize, judge | *consume* `evalNode` | unchanged |
| Abstract checker | *consumes* `isOp` | unchanged |
| Z3 prover | *own copy*, `#893` | unchanged; agreement rows of M5 added |
| SQLite, Postgres | *own copy*, `#893` | unchanged; agreement rows of M5 added |
| Drizzle | *consumes* `lowerUpdate` | unchanged |
| Kept distinct (`keptDistinct.ts`) | *own copy* by `JSON.stringify` (**not in the map**: review M2) | *consumes* the kernel's canonical encoding |
| Artifact decoder, history codec, printers | *does not meet* | unchanged |

`storedSame` remains the only second answer the row lists, related to logical equality by the qualified fourth law.

### A value's read forms

| Reader | Before | After |
| --- | --- | --- |
| Reference step and evaluation | *consumes* `heldAt` (`heldRead.ts`), `readOf`, `readForms`, `joinedReadForms`, `formsInserted` (`pathSchema.ts`, `nodeTree.ts`) at the end of a path; *own copy* in `ops/recGet.ts`, `ops/arrOps.ts`, `ops/arrAt.ts`, `#904`; constructors build storage (`ops/rec.ts`, `ops/arrOps.ts`, `ops/arrIndex.ts`, `ops/folds.ts`; **not in the map**: review H1) | *consumes* the read plan (`heldRead.ts`, built on `heldFormOf`) at every depth, and the write plan alone builds storage; the operators' copies and constructors' holds are deleted |
| Compiled step | *consumes* `formAt` in `compileNode.ts`; the environment through `plainLiteral` | *consumes* the plan, emitted as data; no conversion by shape |
| Loaded bundle | *consumes* `readSegments` in `interpreterPrepare.ts` | *consumes* the plan |
| Residualize, judge | *consume* `formAt`, `lookupPartial`, `readsAlike`, `keepsGivenOperand`; `ops/partialRows.ts` rebuilds held rows | the same calls; `readsAlike` compares plan fingerprints; partial rows are logical |
| Abstract checker | `stepWith`, `joinedReadForms`, `readForms` | unchanged; claims no fact of a value the plan refuses (H4) |
| Z3 prover | `run`; `formsInserted` in `prove/patchRows.ts` | unchanged |
| SQLite, Postgres | `joinedReadForms`, `readForms`, `formsInserted` | unchanged: a column holds the logical value |
| Artifact decoder | *consumes* `formOf`, `formAt` in `artifactClaims.ts` | the same, and the plan fingerprint where the law of "Migration" needs it |
| History codec, printers | *does not meet* | unchanged |

### Absence and the hold of a written null

The reference cell gains the plan's use of `absenceOf` below the end of a path: a nested `Option.none()`, `null`, key left out or held `undefined` reads as `null` in the record. The write half's `heldAbsence` stores it back in the form the field held, and a no-op keeps the stored form. No other cell changes.

### Key identity

`rowKey` (`keyedList.ts`) moves from `ops/arrKeyed.ts`'s and `ops/arrOps.ts`'s operators to the write half's keyed check, which already refuses `duplicate-key` for a step. An operator that cannot hold its answer in a `Keyed` answers the plain list. The prover's `keysDistinct` premise stays tied to writes. No other cell changes.

### The domain of an answer (`covers`)

`covers` leaves out one more class: a value two members of a union admit and read differently, decided by the function the plan uses. The logical domain is a new sentence in `semantics.md` ("Value Domain"); the law "answers are logical" holds every reader to it.

### A term's identity

`readsAlike` (`ops/kind.ts`), *consumed* by `ops/residualize.ts`, moves from shallow `forms` to the plan's fingerprint; definition hashes and the artifact decoder are held by the plan-fingerprint law (Migration).

**What holds agreement.** The five laws as rows of item 74's test, checked by the independent oracle across five readers, with their ten mutations; the M5 agreement rows; the cost rows. Alongside them: `item67-law.test.ts`'s round trip extended to whole-value writes; `equality-kernel.test.ts`, holding the mirror to the kernel; the seam map's test, checking each *consumes* cell against the imports, including the deleted copies.

## Open questions, answered

1. **Absent fields in the logical record.** Every declared field is present, `null` when it holds no value, as a SQL row has every column; the kernel keeps exact own-key equality, so `$.p` with its optional key left out equals `{ a: null }` and differs from `{}`. A missing key in a partly known environment stays distinct from a known absence. The write keeps the field's stored form (absent, `undefined` or `Option.none()`), and a writer given an incomplete logical record refuses it by name.
2. **Rule 30's "no Schema, no conversion".** Amended to "no conversion *directed by* a Schema": a genuine Effect `Option` or `Set` has one meaning, read at a term's ingress (decision 3). Schema-free storage APIs keep storage semantics.
3. **The cost on a hot path.** A lazy keyed view and measured rows (Size, "Cost"); item 66's gates stay.
4. **`duplicate-key` in a guard.** It answers: uniqueness is the place's fact, enforced at the write (decision 6). Tested in guards, emits, intermediate lists and writes, with refusal precedence at the write.
5. **A union whose members read differently.** Such admitted values exist (H4's two). The plan shares a read, uses a discriminator, or refuses by name; `covers` leaves exactly those values out (decision 2).
