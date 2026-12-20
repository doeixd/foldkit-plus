# MetaKit: equality that no operator can see through (#904)

**Status (2026-12-20).** Proposed; to be recorded as row 296 when the other model family's design review has read it. Answers `#904`. Amends row 267 (parts A, C and G are finished at every depth, not only at a path's leaf), row 143 (a keyed list's uniqueness is checked where the list is written) and row 294 H (the referee loses its form clause). Nothing is built before that review.

## The problem

Two values that `Eq.is` calls equal should give equal answers under every operator. Mathematicians call an equality with that property a *congruence*: `a == b` implies `f(a) == f(b)` for every `f`. Every reader of a term relies on it without saying so. The partial evaluator replaces a term by an equal value, the prover replaces equals by equals, SQL compares columns, and the referee (`sameAnswer`, `ops/sameAnswer.ts`) decides that two readers agree when their answers are equal. If equality is not a congruence, each of those substitutions can change an answer.

MetaKit's equality is not a congruence. The equality kernel (`same`, `nodeText.ts`, and its Effect-free mirror `same`, `loweredBase.ts`) treats three pairs of different runtime objects as one value:

- a JavaScript `Set` and the sorted list of its members (its *canonical list*);
- a *held list* (a `Keyed`, the indexed table row 143 stores a list declared with `Arr.keyed` in) and the plain array of its rows;
- an Effect `Option` and a plain record `{ _tag: 'Some', value }` or `{ _tag: 'None' }`.

Primitive operators do not treat the pairs as one. `#904` lists the operators that answer for one runtime form and refuse the other as `ill-typed`. Until this is decided, the referee works around the gap with a clause (`oneForm`) that also requires the two answers to be held in the same runtime form at every depth.

### What the probes found

The probes were run on 2026-12-20 at `ec410fbb1`, as throwaway tests from the repository root. All of their files have been deleted. Where a probe wraps a value in a path, the state Schema is `{ p: { tags: Sets.of(String), a: Option(Int) }, lines: Arr.keyed(...) }`.

1. **The read is shallow.** Reading `$.tags` (a declared set) gives `['a', 'b']`, and `$.p.a` gives `1`. Reading the whole record `$.p` gives `{ tags: Set {'b','a'}, a: Option.some(1) }`: the conversion runs at the end of the path only. Below that point, storage forms reach the term. Its published type says the same thing: `Expr.evaluate($.p, …)` is typed `{ tags: ReadonlySet<string>; a: Option<number> }`.
2. **That shallow read makes `Eq.is` wrong on values in the declared form.** For this reference evaluation, with the state exactly as its Schema declares it:
   - `Eq.is($.p, { tags: ['a','b'], a: 1 })` is **false**, yet `rec.get(p, 'tags')` is `['a','b']` and `rec.get(p, 'a')` is `1`. The record and the literal agree field by field and are called different.
   - `Eq.is($.p, { tags: ['a','b'], a: { _tag: 'Some', value: 1 } })` is **true**, yet `rec.get` of that literal's `a` is a record, not `1`. The kernel calls them equal, and `rec.get` tells them apart.
   - The compiled reader (`Compile.expr`) gives the same two answers, because it shares the read. The prover answers `Unknown` (it lowers no record literal).

   So `#904` is more than the referee's second law meeting values built by hand. A user can reach it through the typed API, within `covers`.
3. **Operators read storage by runtime shape on their own.** `rec.get` opens an Effect `Option` and turns a `Set` into its list (`readHeld`, `ops/recGet.ts`). So do `arr.has` and the field reads in `ops/arrOps.ts`, and `arr.at` in `ops/arrAt.ts`. `arr.count`, `eq.in`, `eq.among` and `set.*` do not: given a `Set`, they refuse it as `ill-typed`. Each operator is a second copy of the stored-to-logical boundary, and the copies disagree. The seam map's read-forms row does not list them.
4. **Each operator decides for itself whether a held list is a list.** `arr.count`, `arr.at`, `arr.isEmpty`, `arr.append` and `arr.with` read a `Keyed` as its rows. `eq.in` and `eq.among` refuse it (`expected an array of candidates`), and the typed call `Eq.inSet(row, $.lines)` throws. `arr.append(keyed, {id: 1})` refuses `duplicate-key`, and `arr.append(rows, {id: 1})` answers a list of two rows.
5. **The kernel's `Option` rule is neither logical nor stored-exact.** `same(Option.some(1), 1)` and `same(Option.none(), null)` are false, but a path reads that `Option` as `1` and that none as `null`. `same(Option.some(1), { _tag: 'Some', value: 1 })` is true, but whether a plain `{ _tag, value }` record is an `Option` at all depends on the place's Schema (rule 30: the declared form is the authority). Only `heldAt`'s `'option'` form reads it as one. With no Schema, the kernel cannot know.
6. **Literals already rule the forms out.** `literal()` (`ops/core.ts`) throws on a `Set`, an `Option` or any value that is not plain data. `Expr.lit`'s type (`PlainLiteral`) refuses them too. So a user never writes a storage form into a term. One arrives only through a read (finding 1), an `Opaque` result (`valueOf` in `ops/eval.ts` only maps `-0` and `undefined`), or a raw `Node.apply`.

The kernel equates the forms because the read leaves them in the value. Every equation in its form rules has the same purpose: hiding storage that should never have crossed into a term. The equations are where the boundary leaks, not a theory of equality.

## The decision

**A term computes on logical values only. Storage forms exist only on the stored side of rule 30's boundary, and the boundary reads a value whole.** A *logical value* is what a term evaluates in: `null`, a boolean, a finite number, text, a `Date`, a pattern, an Effect data type (`BigDecimal`, `DateTime`), a list, or a plain record. It never holds a `Set`, an Effect `Option`, or a record that stands for an `Option`. Every logical value has one form, except a list, which may be held as a `Keyed`; that `Keyed` is how the list is stored in memory, not a second value. On that domain, equality is a congruence by construction, and a law checks it. Concretely:

1. **The read plan reads to every depth** (finishes row 267 A and C). Reading a place converts the stored value to its logical value at every level, by the place's Schema. A declared set becomes its canonical list, a declared `Option` becomes what it holds or `null`, and a declared struct becomes its declared fields, a field holding no value as `null`. A union reads by the member its tag names, and refuses by name (row 267 B) where no tag decides and the members would read differently. A list reads element by element, and a held list stays a `Keyed`. The plan is derived once per Schema AST, extending `heldFormOf` (`heldForms.ts`) from a leaf table to a tree, and cached by the AST's fingerprint. Where nothing below a place holds a storage form, the plan is the identity, and the read returns the value unchanged, at no cost. Otherwise it rides on the walk evaluation already makes of a value it reads whole (`copyRead`, `readOnce.ts`). Evaluation, `Path.get`, the compiled reader, the loaded bundle and partial evaluation all read through this one plan.
2. **What enters with no Schema is read by its runtime shape, by one function.** That covers a path that carries no Schema (`'storage'`), an `Opaque` result and a foreign result with no declared Schema. The function turns an Effect `Option` into what it holds or `null`, and a `Set` into its canonical list, at every depth. Each of those two objects has one reading whatever the Schema. A plain `{ _tag, value }` record is always a record; no reading turns it into an `Option` without a Schema. A foreign operation that declares its result Schema (`ForeignOp.result`) is read through that Schema's plan. Everything else that is not a logical value is refused by name where it enters (`unsupported`), as a literal holding it already is.
3. **Every operator reads a list through one protocol, so no operator can tell a `Keyed` from its rows** (row 143's "one type with a recorded fact"). `eq.in`, `eq.among`, `set.*`, `arr.include` and `arr.exclude` take list operands through `rowsOf` (`pathStore.ts`), as `arr.count` already does. An operator may still answer with a `Keyed` when its result is a list the `Keyed` can hold, which keeps row 143's O(log n) writes. A result with two rows of one key is answered as a plain list. The key's uniqueness is a fact of the place, so the write into a keyed place refuses `duplicate-key`, as the hold plan's write half already does, and the operator does not.
4. **Operators read no storage.** The calls to `readHeld` in `ops/recGet.ts`, `ops/arrOps.ts` and `ops/arrAt.ts`, and `readable` in `ops/arrOps.ts`, are deleted. Their inputs are logical values already.
5. **The kernel is equality on logical values.** `same` and its mirror drop `optionHeld`/`optionOf` and the `Set` branch of `compared`. They keep reading a held list as its rows, text after its lone surrogates become U+FFFD, `-0` as `0`, and lists, records, `Date`s, patterns and Effect data types as today. `refusedForEquality` and `equalityRefusal` refuse a `Set` and an Effect `Option` as outside the domain (`unsupported`). An Effect `Option` must be refused explicitly, because it carries Effect's `Equal` and would otherwise reach the `Equal` branch. After items 1 and 2, no reader hands the kernel either one. The refusal is for a raw `Node.apply` and for a defect.
6. **The referee is the kernel.** `sameAnswer` deletes `oneForm`: two values are one answer exactly where `same` calls them equal. The test it carried for `#904` ("tells apart the runtime forms") becomes a law: every answer of every reader is a logical value (below). A reader that answers in a storage form is still caught, by that law rather than by a referee that is finer than the language.
7. **The types say what is read, to every depth** (finishes row 267 G). The read type of a path is the logical type of its Schema, recursively: `ReadonlyArray<E>` for a declared set, `A | null` for a declared `Option`, a struct's declared fields with each absence as `| null`. `Expr.evaluate($.p, …)` is then typed `{ tags: ReadonlyArray<string>; a: number | null }`, which is what it returns. A user can write `Eq.is($.p, { tags: ['a', 'b'], a: 1 })` with no cast.

The one idea: **storage never crosses into a term.** The kernel's form equations, the referee's form clause and the operators' own storage reads all compensated for storage that crossed. When it no longer crosses, all three go.

### The laws that hold it

These belong in item 74's test, over its enumerators. Each logical value is the plan's read of an enumerated stored value, so each pair of stored forms that reads alike yields a pair the kernel equates: two insertion orders of a set, an `Option` in either form at an `Option` place, `-0` and `0`, a lone surrogate and U+FFFD, a keyed list and its rows (a pair across two Schemas).

- **Congruence.** For every primitive operator, every argument position, every pair `a`, `b` with `same(a, b)`, and the other operands from the pool (as `same-answer-laws.test.ts` places them now): `sameAnswer(f(…a…), f(…b…))`. The same holds inside a list and inside a record, which catches a read that is shallow again.
- **Answers are logical.** Every reader's answer, and every operator's result on logical operands, contains no `Set`, no Effect `Option` and no class instance at any depth. A `Keyed` is allowed. This replaces `oneForm`.
- **The plan reads a whole value as its parts.** For every stored value `s` of a struct Schema and each declared field `k`: `same(rec.get(read(s), k), read(s.k))`. This is the probe's case written as a law: a whole record and its fields cannot disagree.
- **Stored equality is finer than logical equality.** `sameStored(s, t)` (`storedSame.ts`) implies `same(read(s), read(t))`. That relates rule 32's two equality questions. Option (C) below wanted a law like this, and here it relates the two questions that legitimately exist.

Mutations, one per guarantee:

- the read made shallow again;
- `eq.in` refusing a `Keyed`;
- `arr.append` refusing `duplicate-key` on a `Keyed`;
- the kernel equating an Effect `Option` with its plain record again;
- one operator calling `readHeld` on its operand again, with a stored value fed past the plan.

Each must turn a law red. The first three are the probes' findings.

## Alternatives weighed

**(A) Operators that read every form.** Every operator would read its operands through a reader that accepts every storage form: a `Set` as its list, a `Keyed` as its rows, an `Option` in either form by what it holds. For the `Keyed`, this is right, and the decision takes it (point 3): a held list is a list, and one protocol reads it. For the `Option`, it cannot be done. Whether `{ _tag: 'Some', value: 1 }` is an `Option` or a record depends on the Schema of the place it came from, and an operator has no Schema. `rec.get` reads it by runtime shape today, which is exactly what rule 30 forbids. For the `Set`, it can be done, but it puts the boundary into some thirty operators, the compiled mirror's copy of each, and every future operator, and it pays a shape test on every call. Rule 30 settled that the crossing happens in one place. Item 67's forms make the *boundary* cheap, because a path knows its Schema at every position. They do nothing for an operator, which sees only values. So (A) is taken where it is sound (lists), and its job elsewhere moves to the boundary.

**(B) Equality that sees the form.** Two values would be equal only in the same runtime form. That would make the kernel a congruence for the operators as they are, but it would break, for each pair:

- `Eq.is($.lines, [{ id: 1 }])` would be false for every keyed list, since no literal can be a `Keyed`. That contradicts row 143, where a held list is one type with its rows, hashes as its rows and encodes as its rows.
- `Eq.is($.p, $.q)` would answer by whether the two records happen to hold their `Option`s in the same form, which is a fact about storage that the Schema leaves open.
- A key's `Equivalence` and the content hash would disagree with `Eq.is` on any value holding a list.
- SQL and the prover cannot express it at all: a column, or a Z3 sequence, has one form. They model the logical value: `prove/shape.ts` reads a declared set as a list of distinct members and an `Option` as a value that may be null, and SQL reads declared columns. Under (B) both would have to refuse every comparison of a composite, or disagree with the reference.

(B) makes the language's equality depend on the in-memory representation. Effect's own `Equal` does that (an Effect `Option` is never equal to a record, a `HashSet` never to an array), and this is the point where MetaKit's meaning parts from Effect's, deliberately: a term's equality is SQL's and the prover's, over logical values. Effect's `Equal` stays what the Effect code around MetaKit uses (`keyedList.ts`, `ops/core.ts`).

**(C) Two named equalities.** *Logical equality* (the kernel) and *observational equality* (the referee's: same form at every depth), with a law that observational implies logical. This names the gap without closing it. `Eq.is` is logical, so probe 2's wrong answers stay wrong: users would still get `Eq.is` true where `rec.get` tells the values apart. Every reader that substitutes equals (residualize, the prover, a kept view) would have to know which equality it may substitute by. Rule 32 already allows exactly one second equality, stored-exact (`storedSame`), because it answers a different question (was a change lost?). A third equality would answer no question except "the boundary leaked". The law (C) asks for is kept, between the two equalities that legitimately exist (above).

**Why the boundary, not the operators or the kernel.** The forms are a fact about storage, and the language already has one place that knows storage: rule 30's plan, which reads the Schema. Putting the conversion there makes the bad state unrepresentable (AGENTS.md, "Correct by construction before checked"). No operator, no kernel and no referee can see a form, because none reaches them. The congruence law is then a check of the construction, not the guarantee itself.

## What it breaks

- **What a composite read evaluates to, and its type.** `Expr.evaluate`, `Path.get` and the compiled reader return a record's set fields as lists and its `Option` fields as values or `null`, at every depth. The published read type changes with them (point 7). This is a published-API change: Jev, type tests, and a changelog entry under Unreleased.
- **The whole-value write must convert to every depth too.** `p := q` reads `q` as a logical value and must store it back in `p`'s declared forms: `Set`, `Option` and each field's absence. Today it works because the shallow read hands the storage objects through unchanged. Item 67's round-trip law (`item67-law.test.ts`) gains a struct holding a set, an `Option` and an optional key, written whole. This is the largest part of the work after the read.
- **`duplicate-key` moves.** A keyed append or replace that gives two rows one key refuses at the write's check, not inside `arr.append` or `arr.with`. A guard or an emit that builds such a list without writing it now answers. A step that writes it still refuses, but with another stage and place in `Why`. Recorded refusals of that kind replay with the new place, and the history fixtures that hold one are recaptured.
- **The kernel refuses a `Set` and an Effect `Option`.** `Node.apply` of an equality on one of them refuses `unsupported` where it now answers. `equality-kernel.test.ts` loses its `Option`-form and set rows; their meaning moves to the read's tests.
- **`Opaque` and undeclared foreign results.** An `Option` or `Set` returned by host code reads as its logical value. Today it stays an object that `null.isNull` calls present. A class instance or `Map` is refused where it enters, not at the first operator that meets it.
- **The referee.** `oneForm` and its `#904` test go. `same-answer-laws.test.ts`'s table loses the storage forms as values (they are no longer answers) and gains them as stored inputs to the plan.
- **Corpus and golden answers** that recorded a composite holding a `Set` or an `Option` are recaptured once, by row 103's procedure.

It breaks nothing in keys: `Key.encode`, `Key.hash` and a key's `Equivalence` take admitted key Schemas (scalars, tuples, structs of them), which hold none of the forms. It breaks nothing in SQL or the prover either, because both already model the logical value.

**Size.** One package, about twenty files, roughly 800 lines changed:

| Part | Lines |
| --- | --- |
| The deep read plan: a tree built on `heldFormOf`, consumed by `ops/eval.ts`, `path.ts`, `compileNode.ts` (emitted as data) and `interpreterPrepare.ts` | about 250 new |
| The deep write half | about 100 |
| Operators reading lists through `rowsOf`, and `readHeld` deleted | about +60, -80 |
| Kernel and mirror shrink | about -60 |
| Referee | -30 |
| The logical read type | about 100, with type tests |
| The laws | about 200 |
| `semantics.md` ("Equality", "Reading what was written") and `seams.md` | |

No other package reads a composite's stored form through MetaKit's evaluation; the build's review checks this with a search of `examples/` and `packages/` for `Expr.evaluate` on a record path.

## Order

This is soundness work: probe 2 gives a wrong `Eq.is` to a user on a value in its declared form. It runs in the soundness lane, as one piece, in this order:

1. **The laws first, red** (item 74's rows). Congruence, answers are logical, the whole value read as its parts, and stored finer than logical, over the enumerators' read values. Each case the probes found is a known entry that must still be found. This uses item 74 (a)'s enumerators as built (`enumerateForSchema`) and needs a set and a keyed list among their field kinds.
2. **The read plan to every depth, and the runtime-shape read for what has no Schema** (points 1 and 2), with the deep write half. The third law turns green.
3. **Operators** (points 3 and 4). Congruence turns green for the keyed list.
4. **Kernel and referee** (points 5 and 6). `oneForm` goes. Item 78 (c)'s laws stay green without it, which is this design's own check.
5. **Types** (point 7), with Jev.
6. **`semantics.md` and the seam map.**

Relative to the other items:

- **Item 78 (c).** It has landed. Step 4 amends it. Its form clause was the stopgap this note removes, and its laws are kept.
- **Item 78 (b), the specification step.** It must be briefed after step 6. It is written from `semantics.md` alone, and the document now describes a shallow read the spec would copy.
- **Item 74.** Step 1 adds rows to its test. The congruence law becomes the equality row's bounded-exhaustive check, which (e) owes, so this note gives (e) its equality row.
- **Item 75.** Neither part blocks this work, and this work feeds part (b). The read plan is a concept as data: one table per AST that every reader reads. (b) should export it as the read-forms row's table rather than build a second one. Item 75 (a), which makes a path's forms required, removes the `'storage'` case for paths and leaves point 2 only for `Opaque` and foreign results.
- **Item 76.** Its domain interface names "reads under forms" as something a value domain supplies. After this, a domain supplies one logical read, and no operator meets a form. The interface should be fixed after step 3, so it does not encode the forms.
- **Item 77.** Its gate runs unchanged.

## Seams

The concepts this note touches are equality of two values, a value's read forms, absence (a nested absence reads as `null` inside a record), key identity (where `duplicate-key` is decided), and the domain of an answer (what a logical value is). In the cells below, *Before* is the seam map (`packages/metakit/docs/seams.md`) at `ec410fbb1`.

### Equality of two values

| Reader | Before | After |
| --- | --- | --- |
| Reference step and evaluation | *consumes* `same` (`nodeText.ts`), which equates storage forms; own copies, `#893` | *consumes* `same` on logical values only; a `Set` and an Effect `Option` are refused as outside the domain; `#893` unchanged |
| Compiled step | *consumes* `same` (`loweredBase.ts`) | the same; the mirror shrinks identically, held by `equality-kernel.test.ts` |
| Loaded bundle | *consumes* `same` (`loweredBase.ts`); `hostWire.ts`, `#893` | unchanged |
| Residualize, judge | *consume* `evalNode` | unchanged |
| Abstract checker | *consumes* `isOp` | unchanged |
| Z3 prover | *own copy*, `#893`; it models sets as distinct lists and `Option`s as nullable | unchanged; the reference now agrees with what it models |
| SQLite, Postgres | *own copy*, `#893`; columns hold logical values | unchanged |
| Drizzle | *consumes* `lowerUpdate` | unchanged |
| Artifact decoder, history codec, printers | *does not meet* | unchanged |

The referee (`sameAnswer`, in the row's prose) moves from "`same` plus `oneForm`" to *consumes* `same`. A second form question reappears nowhere. `storedSame` remains the only second answer the row lists, relating to logical equality by the fourth law.

### A value's read forms

| Reader | Before | After |
| --- | --- | --- |
| Reference step and evaluation | *consumes* `heldAt` (`heldRead.ts`), `readOf` (`pathSchema.ts`) at the end of a path only; *own copy* by runtime shape in `ops/recGet.ts`, `ops/arrOps.ts` and `ops/arrAt.ts` (**not in the map**: found by probe 3) | *consumes* the read plan (`heldRead.ts`, built on `heldFormOf`) at every depth; the operators' copies are deleted |
| Compiled step | *consumes* `formAt` | *consumes* the plan, emitted as data |
| Loaded bundle | *consumes* `readSegments`; `#896` | *consumes* the plan; `#896` unchanged |
| Residualize, judge | *consume* `formAt`, `lookupPartial`; `#897` | unchanged calls; the plan reads deeper; `#897` unchanged |
| Abstract checker | `stepWith`; `#896` | unchanged; a fact about a whole record follows the plan |
| Z3 prover | `run`; `#896` in `prove/patchRows.ts` | unchanged; `prove/shape.ts` already reads the logical value |
| SQLite, Postgres | *own copy*, `#896` | unchanged: a column holds the logical value |
| Artifact decoder | *consumes* `formOf`, `formAt` | unchanged |
| History codec | *own copy*, `#896` | unchanged: it holds stored values |
| Printers | *does not meet* | unchanged |

### Absence and the hold of a written null

The reference cell gains the plan's use of `absenceOf` below the end of a path: a nested `Option.none()`, `null`, key left out or held `undefined` reads as `null` in the record. The write half's `heldAbsence` stores it back in the form the field held. No other cell changes.

### Key identity

The reference cell's `rowKey` (`keyedList.ts`) moves from `ops/arrKeyed.ts`'s operators to the write half's keyed check, which already refuses `duplicate-key` for a step. No other cell changes.

### The domain of an answer (`covers`)

`covers` is unchanged: it already excludes an Effect `Option` where none is declared. The logical domain is a new sentence in `semantics.md` ("Value Domain"). The law "answers are logical" holds every reader to it.

**What holds agreement.** The four laws above, as rows of item 74's test, where congruence becomes the equality row's bounded-exhaustive check, with their five mutations. Alongside them:

- `item67-law.test.ts`'s round trip, extended to whole-value writes;
- `equality-kernel.test.ts`, which holds the mirror to the kernel;
- the seam map's test, which checks each *consumes* cell against the imports, including the deleted operator copies.

## Open questions for the other family's review

1. **Absent fields in the logical record.** The note reads a declared field holding no value as `null`, present in the record, as a SQL row has every column. The alternative is to leave the key out. The kernel compares records by their own keys, so the choice decides whether `Eq.is($.p, {})` or `Eq.is($.p, { a: null })` is true for a `p` whose optional key is left out. Should the kernel also equate a key holding `null` with a key left out? No core operator tells them apart (`rec.get` gives `null` for both), so the kernel is finer than the operators there. That is harmless for congruence, but it is a second answer to absence.
2. **Rule 30's sentence "no Schema, no conversion".** Point 2 reads an Effect `Option` and a `Set` by their runtime shape where no Schema is carried. `heldAt`'s `'storage'` form already opens an Effect `Option` today. Should rule 30 say "no conversion directed by a Schema", or should a storage read refuse both objects?
3. **The cost of the deep read on a hot path.** It is identity where nothing below a place holds a storage form, and otherwise rides on the walk evaluation already makes. That is argued, not measured. Item 66's step-time gates decide; row 267 says what changes if they fail (the plan is carried on the node).
4. **`duplicate-key` in a guard.** Should a term that builds a keyed list with a repeated key, and never writes it, answer? This note says yes: uniqueness is the place's fact. The alternative is to keep it as a refusal by giving list operators a Schema operand, and that reopens (A).
5. **A union whose members read differently.** The note refuses by name where the tag cannot decide. Is there an admitted Schema where that refusal lands on a value `covers` admits, which would then count against a goal?
