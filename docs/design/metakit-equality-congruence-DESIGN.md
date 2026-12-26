# MetaKit: equality that no operator can see through (#904)

**Status (2026-12-21).** Decided as [row 296](./metakit/decisions/296.md), after the other model family's review ([`design-review-equality-codex-2026-12-21.md`](./metakit/probes/design-review-equality-codex-2026-12-21.md), verdict *adopt with changes*), whose findings this revision answers (§"Disposition of the review"). Answers `#904`. Amends row 267 (parts A, B, C and G are finished at every depth, not only at a path's leaf), row 143 (a keyed list's uniqueness is checked where the list is written, and its index never changes an answer), row 294 H (the referee loses its form clause, last, once an independent check of the logical domain holds), rule 30 (a Schema-free read of an Effect `Option` or a `Set` at a term's ingress) and `semantics.md` §3 (one revision of the core operators' meaning, behind a wire version). Its order, the reads of non-finite numbers and class instances, and the explicit reading below were amended by [row 304](./metakit/decisions/304.md). Nothing is built before that order says so.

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
6. **Congruence fails on logical values too** (review H3). Probe: `same('\uD800', '�')` is true, and `rec.get({ '�': 4 }, ·)` answers `null` for the first and `4` for the second. A record with a non-enumerable own property `x: 2` is `same` as `{}`, `rec.get(·, 'x')` answers `2` for it, and `literal()` (`ops/core.ts`) accepts it. `keptDistinct.ts` keyed a projected record by `JSON.stringify` of the record, which depends on key order, which the kernel ignores (corrected in `7701d6ceb`: it sorts the keys now, and refuses a record holding a record).
7. **An untagged union can admit a value its members read differently** (review H4). Probe: `covers(Union([Struct({ a: optionalKey(Int) }), Struct({ b: optionalKey(Int) })]))({})` is true, and a deep read could give `{ a: null }` or `{ b: null }`. `covers(Union([Option(Int), Struct({ _tag: Literal('Some'), value: Int })]))` admits both `Option.some(1)` and the plain record, and `plainLiteral` (`compileHeld.ts`), which the compiled reader's environment passes through, turns both into the same object before any plan can choose.
8. **The kernel's `Option` rule is neither logical nor stored-exact.** `same(Option.some(1), 1)` is false though a path reads that `Option` as `1`; `same(Option.some(1), { _tag: 'Some', value: 1 })` is true though whether a plain record is an `Option` depends on the place's Schema (rule 30).
9. **Literals already rule the storage forms out.** `literal()` throws on a `Set`, an `Option` or a class instance, and `Expr.lit`'s type (`PlainLiteral`) refuses them. A storage form arrives only through a read (1), a construction (4), an `Opaque` result, or a raw `Node.apply`.

## The decision

**Every term consumes and produces logical values. Every crossing between storage and a term belongs to the plan derived from the place's Schema. Every representation a term may hold for speed (a `Keyed`, a lazily read row) preserves every answer and every refusal the plain value would give.**

A *logical value* is one of: `null`; a boolean; a number (a read passes `NaN` and an infinity on, and the operator that meets one refuses it by name); well-formed text (no lone surrogate); a `Date`; a pattern; an Effect data type the language computes on (`BigDecimal`, `DateTime`: L2's table below says which); a dense list of logical values; or a *logical record*, a plain object whose own properties are enumerable, string-keyed data properties holding logical values. It never holds a `Set`, an Effect `Option`, a record that stands for an `Option`, a lone surrogate, a non-enumerable or symbol-keyed property, or any other class instance. A list may be held as a `Keyed`, or as a lazy view of stored rows (item 1); that is how the list is held in memory, not a second value. On this domain, equality is a congruence by construction, and laws check the construction.

1. **The read plan reads to every depth** (finishes row 267 A and C). Reading a place converts the stored value to its logical value at every level, by the place's Schema: a declared set becomes its canonical list (members converted first, then sorted and deduplicated by the kernel; item M2 below), a declared `Option` becomes what it holds or `null`, and a declared struct becomes a record of exactly its declared fields, a field holding no value read as `null` (open question 1). A list reads element by element. **A composite whose parts need a conversion is held as a *reading***: the stored value and the plan that reads it, as one explicit value ("A reading", below). A keyed list and a plain array alike answer their size from what is stored and convert a row when a row is read (review M1). Where the plan is the identity, the read gives the stored value itself. The plan is `HoldPlan` (`writeHolds.ts`), the one the write runs, read the other way: `semantics.md` already calls the write and the read one plan, and it already has a wire codec (`writeHoldsCodec.ts`). It is derived once per Schema AST. Evaluation, `Path.get` on a typed path, the compiled reader, the loaded bundle and partial evaluation all read through this one plan. **The compiled reader reads its environment through the plan, never through `plainLiteral`'s conversion by shape**, which erases the distinction a union needs (finding 7).
2. **A union is read by the member that admits the value** (finishes row 267 B; review H4). The plan chooses by the members' own checks in the union's order. Where every member that could admit a value reads it alike (scalars, structs with no storage form and no optional field), the plan is shared and no member is chosen at run time. Where a literal field discriminates the members, the plan chooses by it. Where two members whose reads differ both admit the value, the read refuses it by name, and `covers` leaves that value out (`covers` and the plan call one function to decide it, so the two cannot disagree); a checker or prover claims nothing of a value it has not shown readable. Row 291's `State` check is unchanged: such a state is one a step admits and a term cannot read whole. *Amended 2026-12-25.* Two members that read a value apart refuse it only where neither is the better description of it. Of the members that take the value, **those that declare everything it holds go before those that take it with more than they declare; the ones left must read it alike, or the read refuses by name.**
   - *Declares everything it holds* is asked at every depth: a nested record or a list's row with an undeclared key does not. An index signature declares the keys it matches. `Unknown` declares nothing of what is inside, so it never goes before a full description. A dictionary's check, and a struct's, passes any object; neither can hold a list or a set, and an `Option` is no dictionary, so at any depth none is a candidate for such a value, empty or not.
   - The order the members are written in changes nothing.
   - So `{ a: 1, b: 2 }` under `{ a }` and `{ a, b }` is read whole, and `new Set(['x'])` under a set and a dictionary is `['x']`. `{}` under two structs of one optional field each is still refused: both describe all of it, and they read it differently. So is `{ a: 1, b: 2, c: 3 }` under the first union, which neither describes.
   - A read, read again under the same Schema, gives itself where the Schema has no `Option`, no set and no key that may be left out. Elsewhere the read is no stored value of that member: `Option.some(1)` reads as `1`, which another member may take. There the law is the literal's: completing a read under its Schema (row 323) gives it back, or refuses by name where another member completes it differently. So a literal is stricter than a read: every member that takes it must complete it alike, and the better description does not win. One that two complete differently, such as `['b', 'a']` for `Unknown` and a set, is refused when the term is built, naming both. Were it to win, `{ b: 1 }` under `{ a?, b }` and `Unknown` would become `{ a: null, b: 1 }` without a word, and be unlike the `{ b: 1 }` that `Unknown` reads.
   - One function decides, and these ask it: the read, in evaluation and compiled; `covers` (`abstract/domain.ts`); the completion of a literal (row 323), for which members are candidates; the member a write is held by (`HoldPlan.Union` in `writeHolds.ts`, `loweredHold.ts`), which today takes the first member that changes the value. SQL refuses a read of the whole union by name, and the prover answers `Unknown` for one. All of this is step F's; until then each answers as before.
   - Held by `test/logical-union.test.ts`, over the places `test/support/drawnPlaces.ts` draws.
3. **What enters a term with no Schema is read by its runtime shape, by one function** (amends rule 30; open question 2). That covers a path with no Schema, an `Opaque` result and a foreign result with no declared result Schema. The function turns a genuine Effect `Option` into what it holds or `null`, and a `Set` into its canonical list, at every depth: each has one meaning whatever the Schema. A plain `{ _tag, value }` record stays a record. A foreign operation that declares its result Schema (`ForeignOp.result`) is read through that Schema's plan. Everything else outside the logical domain is refused by name (`unsupported`) where it enters, as `literal()` refuses it now, which `literal()` extends to a non-enumerable or symbol-keyed property. A *storage API* (a Schema-free `Path.get`, which returns what the state holds) keeps storage semantics: this function runs where a value enters a term, not in every read of the state. *Clarified 2026-12-21:* the `Opaque` result meant here is a term's (`Expr.opaque`). What a `Transition.opaque` body returns, and the list `Machine.each` writes back after a child's step, never enter a term: they are stored states, go to the write as they are, and keep an Effect `Option`, a held `undefined`, a deleted key or a `Map` where the place's Schema admits it. Step 2 read both through this function, which made `none` null before the write (`machine-each-review`, `soundness-machine2b`). The two are told apart by what the node is, made by its constructor, not by the value's shape.
4. **Text in a term is well-formed** (review H3). The plan and the ingress function replace a lone surrogate by U+FFFD, in values and in record keys, as the kernel compares text now; a text operator that could split a surrogate pair works by code point or replaces the half it leaves. The build's census lists each `str.*` operator against this. The kernel's own lone-surrogate rule then has nothing to equate, and `same` refuses a lone surrogate as outside the domain, as it refuses a `Set` (item 7).
   *Amended 2026-12-21 (row 304):* an `Option` beside a plain record shaped like one is decided earlier, where the accessor is built. For `Union([Option(Int), Struct({ _tag: Literal('Some'), value: Int })])` a page holds both values as the same object, so no reader can choose; the path is refused by name when it is made, as an `Option` of an `Option` is now. The refusal at a read is left for unions whose members differ below that, such as `{}` under two structs with one optional key each.
5. **Construction produces logical values** (review H1). `rec.make`, `arr.append`, `arr.with`, the patch folds, partial evaluation's rebuilt rows and the compiled record and list builders build plain logical values: an option field holds its value or `null`, a set field the canonical list. Storage is rebuilt only by the *destination's* write plan, when the value is written to a place. The hold metadata a field tuple carries (`FieldHoldKey`) and `arr.append`'s element hold are deleted: a term's operands carry no executable storage metadata. `Rec.make`'s type is the struct's logical type, not `S['Type']`. `semantics.md`'s sentence on `Transition.replace` (a field held as an `Option` is "some of the value and none of null") moves from the value of the `rec.make` to the write that stores it.
6. **Every operator reads a list through one protocol, and the index never changes an answer** (row 143's "one type with a recorded fact"; review H2). `eq.in`, `eq.among`, `set.*`, `arr.include`, `arr.exclude` and `rec.make`'s field list take list operands through `rowsOf` (`pathStore.ts`), as `arr.count` already does. An operator answers with a `Keyed` where the `Keyed` can hold its answer, which keeps row 143's O(log n) writes; **wherever it cannot (an element that is no row, `null`, a row whose key another holds, a key the table cannot read), the operator answers the plain list the array operation gives**, never a refusal the array would not give. Uniqueness is a fact of the place: the write into a keyed place builds the table and refuses `duplicate-key` there (as the hold plan's write half already does), and the write into a plain array place stores a `Keyed`'s rows, not the table. A later operation never assumes uniqueness because a list once had a key.
7. **Operators read no storage.** The calls to `readHeld` in `ops/recGet.ts`, `ops/arrOps.ts` and `ops/arrAt.ts`, and `readable` in `ops/arrOps.ts`, are deleted.
8. **The kernel is equality on logical values.** `same` and its mirror drop `optionHeld`/`optionOf`, the `Set` branch of `compared` and the lone-surrogate rule. They keep reading a held list (and a lazy view) as its rows, `-0` as `0`, and lists, records (by their own enumerable keys, in any order), `Date`s, patterns and Effect data types as today. `refusedForEquality` and `equalityRefusal` refuse a `Set`, an Effect `Option` and a lone surrogate as outside the domain (`unsupported`); the `Option` must be refused explicitly, since it carries Effect's `Equal`. After items 1 to 5 no reader hands the kernel one; the refusal is for a raw `Node.apply` and for a defect. Every other encoding of logical equality reads the kernel's: `keptDistinct.ts` keys a projected value by the kernel's canonical encoding (keys sorted), not by `JSON.stringify`.
9. **Every other equality is classified by what it compares** (review M3). `Eq.equivalence(schema)` compares stored values of `schema`, so it reads both through the Schema's plan and then calls `same`. `hostBatch.ts`'s agreement compares a `Value` answer with `sameAnswer`, and a `Stepped` answer with `sameStored` (`storedSame.ts`) for the state and the writes, which are stored, so it still detects a lost storage change; an emitted record is a term's value, and is compared with `sameAnswer`. `sameStored` stays the equality of commutativity, change detection and incremental maintenance (rule 32).
10. **The referee is the kernel, last** (review H5). `sameAnswer` deletes `oneForm` only after the independent check of the logical domain (below) is green and its mutations are killed; two values are then one answer exactly where `same` calls them equal.
11. **The types say what is read and built, to every depth** (finishes row 267 G; review L2). A path's read type, and `Rec.make`'s result, is the logical type of its Schema, recursively: `ReadonlyArray<E>` for a declared set, `A | null` for a declared `Option`, a struct's declared fields each present, an absence as `| null`. The mapped type keeps atomic types (`Date`, `BigDecimal`, `DateTime`), tuples, brands and readonly-ness, and stops at a `Keyed` (read as `ReadonlyArray<Row>`). `Expr.evaluate($.p, …)` is typed `{ tags: ReadonlyArray<string>; a: number | null }`, and `Eq.is($.p, { tags: ['a', 'b'], a: 1 })` needs no cast.

    **What `Read` becomes, and what F does with it** (#917, 2026-12-25; accepted by the coordinator, no code yet). `Path.Read` (`path.ts`) opens a stored form only at the top today. So `Transition.set(state.phase, input.phase)` and `Eq.is(state.box, input.box)` are refused by the types where a list, an `Option` or a set lies below a record. Cast past the types, the step does the right thing: the destination's plan builds the table, and two rows of one key are refused as `duplicate-key`.

    | In the declared type | `Read` of it |
    | --- | --- |
    | `Keyed<Row, K, Q>` | `KeyedArray<Read<Row>, K, Q>`; a `KeyedArray` is already read and stays |
    | `Option<T>` | `Read<T> \| null` |
    | a set of `E` | `ReadonlyArray<Read<E>>` |
    | a list, a tuple, a record, each member of a union | the same shape, each part read; an optional key is present, `\| null` |
    | a scalar, a brand, a `Date`, a decimal, a `DateTime`, a `Redacted` | itself, asked first |

    - It lands in F with the answers, never before them. The types alone would admit `Eq.is(state.p, { a: 1 })` over an `Option` field, which answers false until F. `Transition.set` keeps its signature.
    - `Accessor` stops reading a field again: a field of a value already read is read. With both, a factory generic in a Schema sees `Read<Read<A>>`, which TypeScript does not resolve.
    - *A set in a whole value, compiled.* The step stores it; `Compile` declines it by name ("a write to a declared set"). It stays declined until F's write half covers it.
    - *An input that declares `Arr.keyed`* stays refused. An input is wire data and declares `Schema.Array`; the state says how the rows are kept. The refusal says so.
    - *An answer that leaves a term is opened.* `Expr.eval(state.rows, s)` is typed as an array and gives a `Keyed`, so `.map` compiles and throws. F opens it where the answer leaves, as for a reading, and the type is then true.
    - F unmarks the two `survives` mutations of `test/lower.mutations.ts` ("the hold leaves the fields of a record written whole", "... of a variant"): the call that kills them no longer needs a cast.

    *Measured with `tsrs` 7.1.0-rc.1 on a throwaway copy, `packages/metakit` with its tests.* Check time 5.4 s before and 6.0 s after (runs differ by about 1 s), instantiations 10.14 million and 10.38 million. A state of 60 fields, six of them records nested four deep, with 20 transitions: 0.33 s and 0.34 s. The editor prints about 1,420 characters for a path to a record of it either way, most of them the state.

    *F's list:* 334 errors in 87 test files, none in `src`; the other packages and the examples were not checked. 31 are `@ts-expect-error` lines over calls that are now accepted, each to be read before it goes. The rest are places that still take or give the declared type: `Rec.make`'s result, `Transition.replace`, `Kept`'s row Schemas, a foreign operation's arguments, `Arr.with`, `Machine.each` and `Machine.lift` targets, `Relation`, and a whole row with an absent optional key given where a read value is expected (about 40). One is in `generic-factory.test-d.ts` (a machine generic in a Schema, placed).

The one idea: **storage never crosses into a term, and nothing a term holds is finer than its equality.** The kernel's form equations, the referee's form clause, the operators' storage reads and the constructors' storage builds all compensated for a crossing. When the crossing has one place, all four go.

### A reading: how a term holds stored data

A *reading* is a stored value together with the plan that reads it, held as one explicit value while a term computes. It is what a path gives for a composite whose parts need a conversion, and it generalises the lazy keyed view the review asked for to every composite: a record, a plain array, a keyed list and a row of either.

- **What it answers.** `size` from the stored list; `at` and `get` give the row as a reading; `rec.get` gives the field, converted if it is a scalar. A consumer that takes the whole value opens it, once, part by part. A fold binds each element as a reading.
- **Who may open one.** The list protocol, `rec.get`, the equality kernel and the write. Every other operator receives a value the call's funnel has opened (`applying`, `nodeOps.ts`), so a new operator cannot meet one unprepared. An answer that leaves a term (`Expr.evaluate`, an emitted field, a foreign argument, a caller's view) is opened or held first: no reading reaches a caller.
- **What the write does with one.** A reading whose plan is the destination's is stored as the value it holds, the same object. So `p := p` changes nothing, `keep` and `move` store the untouched rows as they were, and a patched row is held against the row it was read from, never the one at its index. A list operator's result is a plain list of values and readings; no table of origins is kept beside it.
- **What the write does with a record a term built.** It stores a new record, and the write is a change even where the record equals the one held, as `docs/semantics.md` says ("The result"): a change is decided by identity, never by a deep comparison. An earlier form of this note gave the previous record back where every field was the previous one. That was withdrawn on 2026-12-25. It costs a comparison at each write to save a redraw, it is a second place that says what is stored alike, and, made only where a hold already walks, it would let the Schema decide identity in a way no caller can foresee. A reading does not need it: one whose plan is the place's is stored as the object it was made from, so `p := p`, a kept row and a moved row stay the same objects.
- **A binder holds a value or a reading, never bare storage.** A path under a fold's binder therefore converts nothing of its own. The places that bind a row they took from storage bind a reading of it: `Machine.each`, a relation's rows and a kept view's rows.
- **It cannot be forged.** Only `readBy` makes one; the class is private to its module and recognised by a private field, not by a shape or a symbol. A record a caller shapes like one is a record.

Why it is needed (probes at `16faa4c70`). Writing value rows for `b` and `c` over stored `a`, `b`, `c`, which is what `rows := keep(...)` would do once rows are values, gave `b` the omitted form of `a`, gave `c` the null of `b`, and made both rows new. Writing `{ a: 1, b: 2 }` over a stored equal record gave a new record and a new state; Foldkit renders again on a new identity. Converting 100,000 rows eagerly took about 20 ms for each read.

*Rejected:* a `WeakMap` from a converted row to its stored row (hidden state, wrong once either is rebuilt: rules 35 and 43); a view of keyed lists alone (a plain array loses its rows' forms in the same way).

*Cost to a caller.* `Expr.evaluate` of a composite that holds a storage form gives a new object each time. Where the plan is the identity it gives the stored object, as now.

*One walk.* A read with no Schema is `readBy` with the plan that declares nothing, so a declared `Schema.Unknown` below a struct needs no second reader. The path node carries `read: { way, end }` (agreed with the lane that owns the node's fields until its design lands): `way` is one form for each position before the end, and `end` is `Form` or `Free`, the second bringing the marked Schema-free read. E replaces `Form` by `Plan`. The second description of a declared set on the same node, `path.set`, is deleted in F.

### Which conversions belong to a term (L2)

`heldFormOf` (`heldForms.ts`) converts more than sets and `Option`s. The table says where each conversion lives after this decision.

| Declared form | In a term (the plan's logical value) | Where its other conversions live |
| --- | --- | --- |
| `Sets.of`, `ReadonlySet`, `HashSet` | the canonical list | the write plan rebuilds the declared set |
| `Option` | the value or `null` | the write plan |
| `Arr.keyed`, `Key.by` | a `Keyed` (or its lazy view) | the write plan builds and checks the table |
| `Date`, `DateTimeUtc` | the `Date` / `DateTime` as today | SQL's and the prover's scalar lowering (unchanged) |
| `Duration`, `BigDecimal` | the Effect data type as today | SQL's and the prover's scalar lowering (unchanged) |
| `Schema.Class` | a plain record of its declared fields | the write plan rebuilds the instance through the class's own decode (`stateCopyForms.ts`, `ClassForm`) |
| `Schema.instanceOf`, and any instance whose Schema declares no fields | refused by name where it is read whole | none: a step refuses a state that holds one before it starts |
| A form `heldFormOf` refuses (`DateTimeZoned`, …) | refused where the path is built, as today | |

### The laws that hold it

These belong in item 74's test, over its enumerators.

- **Congruence.** For every primitive operator, every argument position, every pair `a`, `b` with `same(a, b)` drawn from logical values the plan reads, and the other operands from the pool: `sameAnswer(f(…a…), f(…b…))`, inside a list and a record too. The pool gains what the review found it lacks: a record keyed by U+FFFD beside a lone-surrogate key, text pairs around surrogates, records whose keys come in two orders, keyed lists beside non-row elements and `null`, and empty keyed lists as field lists.
- **Congruence of a whole term and a whole step** ([row 319](./metakit/decisions/319.md) A). The law above swaps one operand of one operator, so it cannot see a form that one operator lets through and the next one opens. For every term of the small scope that has at least two operators, every reader, and every pair of environments that differ in one value the kernel calls equal, both admitted by the Schema of its place: the two answers are the same, refusals included. The Schema must admit both, since it may tell equal values apart (it admits a keyed list and refuses its rows as a plain list, or admits only well-formed text). An opaque body is outside the law: it can ask whether a zero is negative. The same for a step, with the swap in its state, its input or its supplied values: the same outcome, the same emitted records, and next states whose reads are equal. What is stored may differ, since a write keeps the forms of what it carried; a reader that answers about the stored form (`storedSame`, a state's own hash) is listed as an exception with its reason. The test counts, for each reader, the swaps that changed the form, and fails on none. *Built 2026-12-25* (`test/small-agreement-swaps.test.ts`): it holds before F too, so it guards F and does not measure it.
- **Answers are logical.** Every reader's answer, and every operator's result on logical operands, is a logical value at every depth (the definition above, checked whole: no `Set`, no Effect `Option`, no class instance, no non-enumerable or symbol-keyed property, no lone surrogate). A `Keyed` and a lazy view are allowed.
- **A whole value reads as its parts.** For every stored value `s` of a struct Schema and each declared field `k`: `same(rec.get(read(s), k), read(s.k))`; and the same for a list's positions and a keyed list's rows.
- **An index changes no answer.** For every list operator and every keyed list `k`: `f(k, …)` and `f(rowsOf(k), …)` give answers `sameAnswer` calls one, refusals included.
- **Stored equality is finer than logical equality**, qualified (review M3): for stored values `s`, `t` of **the same Schema at the same place whose reads both succeed**, `sameStored(s, t)` implies `same(read(s), read(t))`.

**The check of the domain is independent of what it checks** (review H5; row 294 A, B and H). The present harness (`test/support/smallEquality.ts`) builds its pairs by finding the forms the build removes, skips held lists' rows, lets a class instance and some refusals through, and reads only the reference and `Compile.expr`. Before any other step, it gains an oracle that computes each expected logical value from the enumerated stored fixture and its declared place, by its own table, not by the plan, `readHeld` or the kernel: it reads keyed rows, tells an intended plain `{ _tag: 'Some' }` record from an encoded `Option` by its place, flags every value outside the domain (class instances included), and requires every read it expects to succeed to succeed, so a refusal is a finding, not a decline. Every reader joins it: the reference, `Compile.expr`, `Compile.transition`'s lowered step, the loaded bundle, and residualize with an empty environment.

Mutations, one per guarantee, in one spec (`small-agreement-equality.mutations.ts`, which holds two now):

- the read made shallow again;
- the read of a keyed list, or of a plain array, made eager (caught by the cost row, M1);
- a written row held against the row at its index, not the row it was read from;
- a record whose held fields are all the previous ones stored as a new record;
- a fold's body converting a row its list already read;
- two terms of one key and different reads taken as one;
- `eq.in` refusing a `Keyed`;
- `arr.append` on a `Keyed` refusing a non-row element;
- `arr.append` refusing `duplicate-key` on a `Keyed`;
- `rec.make` building an Effect `Option` again;
- the kernel equating an Effect `Option` with its plain record again;
- the kernel ignoring a non-enumerable property while `rec.get` reads it;
- one operator calling `readHeld` on its operand again, with a stored value fed past the plan;
- one reader, not the reference, passing a stored form from one operator to the next (only the law over a whole term catches it);
- the union read choosing the first admitting member where two read differently.

Each must turn a law red.

## Disposition of the review

All twelve findings were checked against the source at `095d3eeae`, by reading the cited code and by a throwaway probe of each behavioural claim (deleted). All twelve are accepted; none is rejected. Two are accepted with a design other than the review's suggestion, and say why.

| Finding | Verdict | Evidence | Section changed |
| --- | --- | --- | --- |
| **H1** Operators construct storage forms | Accepted | `rec.make` answers `{ a: Option.some(1) }` (probe); `Option.fromNullOr` and `readFieldHold` in `ops/rec.ts`, `Option.fromNullOr` and `compileNodeElementHold` in `ops/arrOps.ts`, `attachFieldHold`'s non-enumerable `FieldHoldKey` in `writeHolds.ts` | Probes 4; decision 5, 11; laws (mutation); size; order F |
| **H2** The keyed protocol does not give congruence | Accepted | All four rows reproduced by probe (`append(keyed, 1)` and `(keyed, null)` `ill-typed`, `rec.make(emptyKeyed)` `ill-typed` against `{}`); `Keyed.append`'s `notARow`; `applyArrayPlan` returns a non-array unchanged | Probes 5; decision 6; law "an index changes no answer"; order A |
| **H3** Congruence fails on logical values | Accepted | `same('\uD800','�')` true, `rec.get` `null` against `4`; `same({}, hidden)` true, `rec.get(hidden,'x')` `2`, `literal(hidden)` accepted (probe); `keptDistinct.ts` keyed by `JSON.stringify` (since corrected) | The problem; probes 6; the logical domain; decision 3, 4, 8; pool; order step 2 |
| **H4** Untagged unions read ambiguously | Accepted, own design | Both `covers` probes true; `plainLiteral` gives one object for both. The review's suggestion (shared plan, discriminator, named refusal) is taken; this note adds that `covers` and the plan call one function, so `covers` leaves out exactly the values the read refuses and no refusal counts against a goal | Probes 7; decision 1 (compiled reader), 2; seams (domain); SQL and prover |
| **H5** `oneForm` goes only after an independent check | Accepted | `smallEquality.ts`: `transformed` returns a held list unchanged; `storageIn` ignores class instances; `forms` are the forms the build removes; two readers; the mutation spec holds two | Decision 10; "the check of the domain is independent"; order steps 1 and 9 |
| **M1** The deep read's cost on keyed lists | Accepted | `readOnce.ts`'s header (a keyed list read in place, rows one at a time); probe: `arr.count` of 100,000 rows 2.4 µs, an eager conversion of 100,000 rows holding an `Option` 11.4 ms (local, illustrative) | Decision 1 (a reading); mutation; cost; order E and F |
| **M2** Set deduplication on write-back | Accepted | `covers` admits a set of `Struct({ a: optional(Int) })` holding `{}` and `{ a: undefined }` (probe; with `optionalKey` it is refused); both read as `{ a: null }` | Decision 1; "Migration" (stored values); `semantics.md` owed |
| **M3** Other equality consumers | Accepted | `Eq.equivalence` returns `sameValue` on `Schema.Type` values (`ops/traits.ts`); `answersAgree` compares state, emitted and writes with `sameAnswer` (`hostBatch.ts`) | Decision 9; fourth law qualified; seams |
| **M4** Path identity, hashes and compatibility | Accepted, own design | `readsAlike` (`ops/kind.ts`) compares shallow `forms`; residualize's `same` uses it; `semantics.md` §3 forbids an incompatible change under one operator ID. The review offers new IDs or an amended policy; this note amends the policy behind a wire version, since new IDs would keep the old, non-congruent operators in the closed set beside the new | "Migration" |
| **M5** SQL and prover claims too broad | Accepted | SQL's `eq.in` takes only a literal array (`sqlOperators.ts`); the prover's set equality is extensional (`prove/lowerTerms.ts`), excludes a keyed append from the count rewrite (`mayBeKeyed`, `prove/lowerNode.ts`) and derives distinct keys from writes (`keysDistinct`, `prove/transition.ts`) | "What it breaks" (SQL and the prover); order E, F's gate |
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
- **The whole-value write converts to every depth, and keeps the forms of what was only carried.** `p := q` stores `q`'s own forms where both places have one plan, as it does now (probe: `q`'s held `undefined` reaches `p`), and converts part by part where the plans differ. A value the term built takes the form its place held, else the Schema's: `Set`, `Option`, a keyed table built and checked, a `Keyed` written to a plain array as its rows. Item 67's round-trip law (`item67-law.test.ts`) gains a struct holding a set, an `Option`, an optional key and a keyed list, written whole.
- **`Transition.replace`.** A field held as an `Option` is "some of the value and none of null" at the write, not in the `rec.make` value; `semantics.md` §6's sentence moves.
- **`duplicate-key` moves to the write; list operators stop refusing for the index.** A guard or an emit that builds a list with two rows of one key, or a non-row element in a keyed list, now answers a plain list. A step that writes such a list to a keyed place refuses `duplicate-key` at the write's check, with another stage and place in `Why`.
- **The kernel refuses a `Set`, an Effect `Option` and a lone surrogate**; `literal()` refuses a non-enumerable or symbol-keyed property. `equality-kernel.test.ts` loses its `Option`-form, set and surrogate rows; their meaning moves to the read's tests.
- **`Opaque` and undeclared foreign results.** An `Option` or `Set` returned by host code reads as its logical value; a class instance or `Map` is refused where it enters.
- **A union that admits a value two members read differently**, neither the better description of it (decision 2 as amended), refuses that value's whole read by name, and `covers` narrows to leave it out.
- **A set of composite members can read with fewer members than it stores** (M2), where two stored members read alike.
- **The referee, last.** `oneForm` and its `#904` test go after G's condition.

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

- `EVALUATION_VERSION` goes up by one in each commit that changes an answer (`evaluationVersion.ts`; it was 12 on 2026-12-21): every stored evaluation answer, golden answer and corpus entry is recaptured once by row 103's procedure.
- So does the lowered runtime contract (`compileJsPipeline.ts`; `metakit/lowered@6` on that date): bundles built before it are rebuilt.
- `prove@` (9 on that date) bumps where a prover lowering changes (decision 6's guard case), invalidating its kept `True`s.
- **Stored state and history do not migrate.** The plan's storage half is unchanged in what it stores: a state stored before reads under the new plan as its logical value, and the history codec holds stored values. Two exceptions are recorded: a recorded `duplicate-key` refusal now carries the write's stage and place, so history fixtures holding one are recaptured; and a set of composite members whose stored members read alike (M2) reads with fewer members, and a write of it back stores the canonical set. A write of a reading of the place keeps the stored value unchanged, as does a write of the members a set already holds or of what an `Option` already holds, so no state loses a distinction unless a step changes that set. A record or a list built afresh is a change, however equal.

## Size

Larger than the first estimate (twenty files, 800 lines), as the review said. One package, about seventy files over all the commits and roughly 2,400 lines, plus the recaptures. The one large switch, F, is about forty files; what it touches is listed under "What F switches".

| Part | Lines |
| --- | --- |
| The independent oracle, the laws' new pool, readers and known entries, ten mutations | about 400 |
| Ingress: the logical domain, the Schema-free read, `literal()`'s refusals, well-formed text and the `str.*` census | about 150 |
| The deep read plan: a tree on `heldFormOf`, union member choice shared with `covers`, the lazy keyed view, consumed by `ops/eval.ts`, `path.ts`, `compileNode.ts` (emitted as data, `plainLiteral` out of the reader) and `interpreterPrepare.ts` | about 400 |
| The deep write half: whole-value writes, keyed table built at the write, `Keyed` to a plain array, canonical sets, no-op kept | about 180 |
| Construction logical: `rec.make`, `arr.append`, `arr.with`, folds, partial rows, compiled builders; `FieldHoldKey` deleted | about +200, −250 |
| The list protocol with fallbacks to the array answer; `readHeld` deleted in operators | about +150, −80 |
| Kernel and mirror shrink; one key function for the four of B | about −60, +30 |
| `Eq.equivalence` through the plan; `hostBatch.ts` classified | about 60 |
| Identity: `readsAlike` by plan; versions; `semantics.md` §3's sentence; the plan-fingerprint law | about 80 |
| SQL and prover agreement rows | about 200 |
| The cost benchmarks (below) | about 100 |
| The logical read and build types, with type tests | about 200 |
| `semantics.md` ("Equality", "Reading what was written", "Value Domain", §3, §6) and `seams.md` | |

**Cost** (open question 3). The read is identity where nothing below a place holds a storage form, and lazy over a list. It is measured, not argued: count, indexed access, pinned lookup, append, replacement, whole-record equality and a nested set, at 1,000, 10,000 and 100,000 rows, plain arrays beside keyed lists, before F and after it, under item 66's step-time gates, which stay. A keyed `arr.count` must stay O(1) and a pinned lookup O(log n): the eager-read mutation above is caught by these rows.

## Order

Soundness work: probe 2 gives a wrong `Eq.is` to a user on a value in its declared form. It runs in the soundness lane, as one piece. Steps 1 (the independent check, red) and 2 (the logical domain at ingress) have landed. What was steps 3 to 11 is A to G ([row 304](./metakit/decisions/304.md)). Each commit that changes an answer moves every reader of it, or makes a reader that cannot follow refuse by name ([row 302](./metakit/decisions/302.md), rule 48); it bumps the versions its answers are kept under, and changes its own sentences in `semantics.md`, its own cells in `seams.md` and the skill reference. The old steps 7 (identity and versions) and 11 (documents) are therefore part of every commit, and the old step 8 (SQL and prover agreement rows) is written in E and must be green for F to land.

*Why not the old order.* It switched reads in step 3 and construction in step 4. Those are one meaning, what a composite value of a term is. With `p` holding `{ a: Option.some(1) }`:

| Program | Today | After F | After the old step 3 alone, or step 4 alone |
| --- | --- | --- | --- |
| `Eq.is($.p, { a: 1 })` | false | true | true, or false |
| `Eq.is($.p, Rec.make(P, { a: 1 }))` | true | true | **false**, in either |
| `Eq.is(Rec.make(P, { a: 1 }), { a: 1 })` | false | true | false, or true |

The read and the constructor both give storage today, so they agree. Either switched alone makes the second program answer wrongly.

| Commit | The meaning it changes | Done when |
| --- | --- | --- |
| **A0** | `Keyed.fromTable` takes no table made by a selector, which it read as one of a field no row holds | Such a table is refused by name; a list made by `Keyed.make` of the same rows finds each by its key |
| **A1** | A keyed list is a list to every operator, for every question both can answer (decision 6) | Law "an index changes no answer" is green over the rows listed under "A in detail", but for a write whose rows hold no distinct keys, which every reader refuses as today |
| **A2** | A list whose rows repeat a key, or hold none, is a plain list to a term; the place it is written to refuses it (decision 6) | The law has no exception and no `#904` list entry; the prover's rows hold |
| **B** | None: four functions that write a value's key (`keptDistinct.ts`, `keptGroup.ts`, `keptJoinState.ts`, and `canonicalDistinctKey` in `ops/rows.ts`) become one, so that C and F have one reader to move (decision 8, last sentence) | One key function is left; a generated law says two values it accepts have one key exactly when `Eq.is` holds; no answer has changed |
| **C** | A read gives a lone surrogate as U+FFFD at every depth, in values and keys (decision 4) | `spec-step.test.ts` no longer lists `nestedSurrogate` |
| **D** | A path to a place whose Schema admits an `Option` and a record shaped like one is refused where it is built (decision 2) | The two `covers` probes of finding 7's second union are refusals by name in every constructor of a path, the artifact decoder included |
| **E** | Three small meanings, then the new answer, unread | Each of the three is green alone; the new read, write and constructors pass the oracle beside the old; the agreement rows below exist and fail for the old answer |
| **F** | What a composite value of a term is (decisions 1, 2, 3, 5, 7, 9, 11) | Every law green but the kernel's; every reader in the table below moved or refusing by name; cost rows held |
| **G** | The kernel is equality on logical values, then the referee is the kernel (decisions 8 and 10) | `oneForm` is deleted; the mutations are killed; `test/spec/` has been read again against `semantics.md` |

**What may start when.** A and B share no file with the design that gives a node its readers. C edits `enterRead` (`ops/eval.ts`) and D edits the path constructors (`path.ts`, `pathSchema.ts`), which that design rewrites, so C and D follow it, with E. The plan's §7 gives the gates.

**E's three small meanings.** Each is wider than today and changes no answer F would change back, so each switches on its own and leaves F smaller:

1. *Two terms are one only if they read alike.* `Node.key` names a place, not how it is read. A typed and a Schema-free read of one place share a key and today answer apart: over `{ x: { v: Option.some(1) } }`, `Eq.is(typed x, free x)` is false, yet a reader that sees equal keys may call it reflexive. `sameTerm` (equal key, equal read) becomes the one question.
2. *A foreign operation receives each argument held as its parameter's Schema declares.* A logical argument is held by the parameter's plan before `checkArgs`; one already stored is held as itself. Without it, F would refuse every call whose parameter declares an `Option` or a set below its top.
3. *A mapped row of a kept view is held by the next stage's row Schema.* Today it is storage only because `rec.make` builds it (probe: a mapped `Option` field is an Effect `Option`, and the next stage's typed filter reads it so).

**E's agreement rows.** The generator (`test/support/smallEquality.ts`) asks six readers now. F may land only when it also asks: the judge, and residualize with holes; the abstract checker, the prover and SQL (review M5's rows, above); `Kept` through two stages; an emitted record through `History` and the journal; a foreign argument, `rows.reduce` included; a guard's explanation over a redacted field below an `Option`; `Machine.each`, its opaque child included; a whole value written, with the identity of every untouched row; two paths of one key and different reads; plain arrays beside keyed ones; an `Unknown` place below a struct; a `Schema.Class` value. Each new reader has a mutation that leaves it behind and must turn a row red. *Built 2026-12-25*: `test/small-agreement-logical-readers.test.ts`, where a row marked `apart` is one F must end, and the redacted field in `test/explain-redaction.test.ts`.

### A in detail

**A is three commits, A0 to A2 (2026-12-21, after the third review, which asked for rework; what it changed is below).** The two reviews gave thirteen findings of rank High. They have four causes:

| Cause | Findings | Commit |
| --- | --- | --- |
| A value was a list because it said so | A6, A2-7 | Done, before A: a value is a list only where this copy made it |
| An operator, a place or a literal asks `Array.isArray`, so a keyed list is not a list there; a list known in part is taken for the whole | A3 (not taken), A5, A2-3, A2-4, A2-5, and of A2-6 the module's layer and `isIn`, `among`, `elementOf`, `record` | A1 |
| The answer to a repeated key moves from the operator to the write's `Hold` | A1, A2, A4, A2-1, A2-2, and of A2-6 the chained and structured compiled forms and `writeFields` | A2 |

They can be parted because they are two meanings. A1 says what a question about a keyed list answers. In A1 every reader still refuses a repeated key, a `NaN` or NUL key and a row that is no record where it refuses it now, inside the operator, so the prover's premise `keysDistinct` stays right as it is and no compiled hold for `Key.by` is needed. After A1 one difference is left between a keyed list and the array of its rows: such a write is refused over the first and answered over the second. It is a named entry of the generated law, and it is the entry A2 removes.

*What the third review changes* ([review and what was checked](./metakit/probes/design-review-equality-a12-codex-2026-12-21.md)). It read A1 and A2 against the source. Its nine findings come to one rule: **a fact belongs to the exact list, selector and stage that established it.** Three facts are meant: that the list is whole, that its index finds each row by *this* selector, and that a write's `Hold` has passed. None of them may be guessed from another.

- **A0, a list knows its selector.** `keyField` is a text, and today it stands for two things: a field's name, and the printed form of a selector. So a list indexed by a field with the name `{"field":"x"}` is taken by `move` itself for one keyed by the selector of `x`, though no public program was found that reaches a wrong answer that way (the probe record, R3), so that part goes with A1. And `Keyed.fromTable` of a page's table made by a selector gives a list that finds none of its rows. That one is a wrong answer today: `get` finds none for a row the list holds, and `append` takes a second row of the same key. A0 is the fix of it and comes before A1: such a table is refused, since it holds no declaration to read a key by. A1 then makes the selector a tagged value (`Field`, `Tuple`, `Struct`) that the table itself holds, and every match compares that.
- **Point 7 is A2, not A1.** While an `append` over a keyed list still refuses a repeated key, the literal of its rows must not stand for the list: with `k` holding a row of key 1, the residual of `count(append($.k, $.row))` would answer 2 where evaluation refuses. In A1 a residual keeps the keyed list, and a reader that knows only an array literal takes it as not known, as today.
- **A term builds a value; a place holds one (A2).** `patch`, `with` and `rec.make` run their field's plan while the term is evaluated, and that plan ends in the strict index. So a plan has two runs: a term's, where a list whose keys do not index stays a plain list, and a place's, which refuses. The run is chosen by who runs it, in one function, at every depth, compiled forms included.
- **The premise follows the stage (A2).** Point 6 below asked every `Hold` without the premise, which is safe and loses proofs: a second write that would fail only for a key already taken is never reached. So the holds are asked in the order they run, and the fact that a list's keys are distinct is added after that list's own keyed hold, on the arm that ran it. Where a record's constructor declares another hold than the place, the place's own plan is asked; a goal that cannot say it answers `Unknown`.
- **Two small ones.** The set field of a schema-free patch reads a keyed list (A1). The row that stood under a `Key.by` list is found by the selector, by a probe that does not refuse, so an untouched `Option` stays the same object (A2).

*A2 is two commits, the prover first.* **A2a** gives the prover its ordered stages: each hold asked with only the facts of the holds before it. It moves no other reader, and it is sound before the switch as well as after, since it only takes assumptions away. Until the switch it can lose a proof it need not lose: today every operator runs before any hold, so an `append` that refuses a taken key also protects the writes before it, and A2a answers `Unknown` there. `Unknown` is no answer, so no reader parts from another. **A2b** switches the operators, the term's run of a plan, the compiled forms and the residual's literal together; there the ordered facts are exactly what a step does. The other order is not possible: operators switched first would leave the prover a premise that is false.

*A2's gate is the prover.* A2b may not land until the prover proves no claim by a contradiction in either program of point 6. Points 1 (that no operation refuses for a key), 5 and 6 below are A2; points 3 and 4 are A1, and 7 is A2; 2 is done; 8 is both.

*What the second review changes in the points below* ([review and what was checked](./metakit/probes/design-review-equality-a2-gemini-2026-12-21.md)):

- **Point 1, the module's place.** The module is a leaf beside `loweredTable.ts` and reaches a table through `TableReader`, which gains the length, a row by index or key, the key of a value, append, set, remove and move. Otherwise a page that holds no keyed list would carry the table's code. The three makers of tables (`Keyed`, the page's table, the page's table by a selector) each implement it, so an answer keeps its kind.
- **Point 3, lists known in part.** Three places were too few, and the gap was in the code: `Compile.expr` answered from a list known in part where evaluation refused, and evaluation answered over one that `Expr.opaque` gave (probe). That is a fix of its own, before A1: `isPart` (`loweredTable.ts`) is the one question, asked where a value enters. The walk that reads a caller's environment once refuses such a list, for evaluation and compiled code alike; the view handed to a function, the answer it gives and a literal refuse one too. The walk of partial evaluation says that it reads known rows (`reading(true)`), so no reader reads them by default. What is left for A1 is that a rebuild cannot forget the mark (`whole` required), and that partial evaluation calls a named reading of the known rows.
- **Point 4, the empty plan.** The plan with nothing to convert is made by `writePlanOf` for a write only. `rec.make` does not carry it, so no artifact's key or fingerprint moves. For an array it answers at once, reading no element.
- **Point 5, `Key.by`.** A compiled hold that rebuilds from the table at the place has nothing to rebuild from where the place is null, absent, another variant, or written earlier in the step; and it must run the row's plan before it asks the keys, as the reference does. So the hold is given the declaration's selector (`selectorReader`), not the place's table. A place where that cannot be printed refuses to lower, by name.
- **Point 6, the premise.** Scoping it to the `Hold` stages closes neither program. `earlyStages` asks nothing at all where no write has a structural precondition, and the goals of a hold ask whether an element is null but never whether its fields are. A2 makes a premise-free stage for every write, the last included, and its goals reach a row's fields; where they cannot say a field's, the answer is `Unknown`. Both programs run against the reference step as tests.
- **Point 7, literals.** The conformance check compares a residual's answer by a referee that tells a list from its rows, so point 7 needs the referee's held-list clause to go in A1. This takes back "Not taken from the review" below, for a reason that review did not give. The judge gives the same rows as the residual, and a keyed list inside a row is read as its rows too.

The first review of A (Gemini, [review and what was checked](./metakit/probes/design-review-equality-a-gemini-2026-12-21.md), verdict *rework*) found that "every operator calls `rowsOf`" was too little: the fallback would have been written again in nine modules, four of them not listed; the prover would have proved false claims; and a caller could still hand in a list of its own making.

1. **One module holds the operations on a list.** It takes a value and answers its length, a row by index or key, its rows, and the list after an append, a replacement, a removal, a move or a rebuild. **None of these refuses for a key.** Where the table refuses, for any of its four reasons (`duplicate-key`, a row that is no record, `non-finite`, `unportable`), the answer is the plain array the array operation gives. The reference operators, the folds (`patch`, `keep`), `Machine.each`'s patch, partial rows, and the compiled and structured forms all call it. It imports only what a page can hold, so the compiled forms have no copy. The strict methods of `Keyed` stay for those who write storage.
2. **A list is an array, or a table this copy of MetaKit made and vouches for** (`readerOf`, `loweredTable.ts`), read by the table module's functions and not by a method the value carries. Today any object with the global mark is a list: a hand-made one counts 99 rows (probe). It is refused `ill-typed`, as any other value that is no list; so are a subclass of `Keyed`, a proxy of one, and a table another copy made.
3. **A list known in part never becomes a plain array,** which would read as the whole. Every question whose answer needs all the rows is refused `unsupported`, where the value enters: a path's read (as now), an `Opaque` result (`logicalDomain.ts`) and a fold's source (`ops/rows.ts`, which says `whole: true` of every list today). Partial evaluation alone asks about the known rows. `whole` becomes a required argument of `keyedFromRows` and of the `Keyed` constructor, so a rebuild cannot forget it.
4. **A place that holds a plain list or a set stores a keyed list's rows.** Today both writes are refused as `Invalid` (probe), because a place whose elements need no conversion has no plan. Such a place gets one, whose only work is to ask whether the value is a table. A place declared `Schema.Unknown` stores what it is given.
5. **`duplicate-key` is refused by the write's `Hold` stage,** at `keyed`, after each row is held, in the reference and the compiled step alike. A list keyed with `Key.by` had no compiled hold, because its operations could give nothing but a table (`compileLower.ts`, `alreadyHeldStructured`); it gets one that rebuilds from the table the place holds.
6. **The prover assumes distinct keys only where every `Hold` has passed.** `keysDistinct` (`prove/transition.ts`) is a premise of every goal today, which is right while the append itself refuses. After A it would hide a refusal that comes first: with `x := null` before `lines := append(lines, row)`, or a `null` in the row's own field, and a guard that the key is taken, the step stops as `Invalid` and the prover would answer `True` from a contradiction. The goals of the `Hold` stages, each write's own included, are asked without the premise; the goals of the `Written` stage keep it.
7. **A known list in a residual is the literal of its rows,** so the abstract checker, `Compile` and the operators' shortcuts, which each ask `Array.isArray` of a literal, need no second reading.
8. **Costs.** The length and an indexed read of a table read no other row; an append, a replacement or a move that the table can hold costs what it costs now; an operation that changes nothing returns the list it was given, and reads no row where the index alone can say so. Only a fallback reads all the rows.

**Order inside A** (each row belongs to A1 or A2 by the table above; the second review adds `eq.in`, `include` and `exclude`, a record form with an empty keyed list, `Compile.expr` over a list known in part, `Key.by` written to a null place and with a row plan that refuses, and the residual's conformance over a keyed list). First the module and the rows of the generated test, with nothing reading the module: `among`, the set operators, `append`, `with`, `move`, `keep`, `patch` (pinned and not), a repeated key, a `NaN` and a NUL key, a list by `Key.by`, an operation on the answer of a fallback, a part-known list, a plain place and a set place written from a keyed list, and the two programs of point 6 asked of the prover. Each operator's row is red before the switch. Then every caller, the write and the prover's premise in one commit.

*Not taken from the review:* removing the held-list clause of the referee in A. The law compares the two answers with the kernel's `same`, which equates a list and its rows (probe: `same` true, `sameAnswer` false), so the clause does not stop it, and it still shows two readers of one term answering in different forms. *Outside the claim:* a caller that replaces `Array.prototype[Symbol.iterator]` (row 246). The new module reads arrays by index all the same.

### What F switches

Traced in the source at `16faa4c70`, each site read, not only found by search.

**Readers that change**

| Reader | Where | What it does today |
| --- | --- | --- |
| Evaluation | `ops/eval.ts` (`readSegment`, `enterRead`, `evalRows`), `heldRead.ts` | converts at the end of a path only |
| Prepared interpreter, loaded bundle | `interpreterPrepare.ts` | calls `readSegments`; follows |
| Judge, partial evaluation | `ops/partial.ts`, `ops/partialRows.ts` | its own walk to a value held whole; reads a `find` through `readHeld` |
| Operators | `ops/recGet.ts`, `ops/arrAt.ts`, `ops/arrOps.ts` | open storage by runtime shape |
| Constructors | `ops/rec.ts`, `ops/recSchema.ts`, `ops/arrOps.ts` (append), `ops/arrIndex.ts` (`with`), `ops/folds.ts` (patch) | build storage |
| Builders of `rec.make` calls | `transitionReplace.ts`, `machineEachInput.ts`, `machineEachSubstitute.ts`, `machineEachFold.ts`, `migrationCarried.ts`, `prove/implementsEmits.ts` | say per field whether it is an `Option`; the flag goes, and the encoded call with it |
| Compiled step | `compileNode.ts`, `compileHeld.ts`, `passes/held.ts`, `loweredBase.ts`, `loweredHold.ts`, `loweredRows.ts`, `loweredOps.ts` | convert by shape; refuse a record holding a declared set |
| The write | `writeHolds.ts`, `writeHoldsOf.ts`, `writeHoldRun.ts`, `writeHoldsJoin.ts`, `migrationStore.ts` | hold by index; make a new record |
| Whole equality of stored values | `ops/traits.ts` (`Eq.equivalence`) | compares storage; `{ a: 1 }` and `{ a: 1, b: undefined }` are apart |
| `Machine.each` | `machineEachFold.ts` | binds the stored row; keeps doing so, as a reading, and gives an opaque child and `holdWrite` the row it stores |
| Emitted records | `machineRecords.ts`, read by `historySchema.ts`, `historyRecord.ts`, `historyRunner.ts`, `journalEntry.ts`, `journalVerify.ts` | types an `Option` at the top of a field only, so it would refuse to encode what a step emits after F |
| A guard's explanation | `guardExplainRedact.ts` (`scrubValue`) | walks a value beside its Schema and opens an `Option` only where the value is one. Beside an `Option(...)` Schema a logical value would lose its Schema, and a field redacted by its Schema alone would print. **A leak if left behind** |
| `covers` | `abstract/replay.ts` | gains the values a union's members read apart |
| The path node | `path.ts`, `pathSchema.ts`, `readFormsJoin.ts`, `nodeTree.ts`, `nodePaths.ts`, `artifactSchema.ts`, `artifactDecode.ts`, `artifactTable.ts`, `artifactClaims.ts` | carry `forms`, and beside it `set` |
| Types | `path.ts` (`Read`), `ops/rec.ts` | logical at the top only |

**Places that find a field inside a term.** They replace "the field `f` of this term" by a term for the field, so they state the law "a whole value reads as its parts" in syntax: `abstract/afterWrites.ts` (`project`), `fnSubstitute.ts`, `migrationAst.ts`, `keyedRegion.ts`, `keyedTerms.ts`, `transitionWay.ts`, `relation.ts`, `sqlStatements.ts` (`columnOf`). Four of them name the field with no Schema (`Option.none()`), so the end of the read is a Schema-free one below a declared prefix. In F the field's read is the parent's plan at that field: one helper beside the others that rebuild a read, asked by all eight.

**Settled by E's first commit** (`Node.key` alone taken as sameness): `abstract/opsDecide.ts` (two sites), `abstract/opsRows.ts`, `abstract/lists.ts`, `prove/text.ts`, `forOrigin.ts`, beside `ops/residualize.ts` and `ops/leftover.ts`, which ask `readsAlike` already. `path.ts` and `ops/core.ts` use it for Effect's `Equal` of an expression and move too.

**Settled by E's second commit** (what a foreign parameter receives): `ops/foreignCall.ts`, `ops/lawsForeign.ts`, `passes/shapeKind.ts` and `abstract/rowOf.ts`. The callers of `applyForeign` (`ops/folds.ts`, `ops/judge.ts`, `ops/residualize.ts`, `ops/lawEquations.ts`, `keptReduce.ts`, `operationChecks.ts`, `interpreterPrepare.ts`) follow it.

**Read and unchanged: they build or carry a read, and follow its type.** `build.ts`, `changeRows.ts`, `conformanceSamples.ts`, `exprMatch.ts`, `exprRules.ts`, `fnCombinators.ts`, `graph/readiness.ts`, `guardExplainReadings.ts`, `machineEach.ts`, `machineEachRewrite.ts`, `policyMake.ts`, `prove/patchRows.ts`, `relationScope.ts`, `sqlBuilders.ts`, `sqlCheckExact.ts`, `sqlKeyed.ts`, `transitionLift.ts`, `transitionWrites.ts`.

**Read and unchanged: they work on stored values and stay there.** `History` and the journal except for emitted records (`historyBudget.ts`, `historyFlow.ts`, `historyRedact.ts`, `historyRedactedMarkers.ts`, `historyReplay.ts`, `historyRunner.ts`, `historyWitness.ts`); `Temporal` (`temporalDiagnose.ts`, `temporalDiagnoseFacts.ts`, `temporalExploreTypes.ts`, `temporalInputDraw.ts`, `temporalShrink.ts`); observed writes (`transitionObserve*.ts`); `writtenStage.ts`, `graph/slice.ts`, `pairs.ts`, `absenceWrite.ts`, `conformanceVectors.ts`, `sqlTemplateSlots.ts`. They call `readHeld` to open one `Option` or to ask whether a value is one; that use is of storage, and `readHeld` keeps it under a name that says so.

**Readers that refuse by name, before and after.** SQL and Drizzle refuse a struct read whole (`sqlOperators.ts`, `sqlStatements.ts`); a whole-record goal stays `Unknown` in the prover (probe: `a = 1` implies `p = { a: 1 }` is `Unknown`, a literal object being unsupported). `Policy` evaluates scalars over stored rows. `foldkit-entity` hands terms and stored states through `Opaque` and reads no form.

**Callers outside the package.** `packages/ssr/src/binding.ts` takes `Path.get` of a list path and asks `Array.isArray` of it; a typed keyed list is no array today (probe), so an `Order` binding over one gives no keys. Through the plan it is a list. `packages/successor/src/surface.ts` compares two evaluated values with `Object.is`, which is right for the scalars its slots take.

### What item 80's work found for the read (2026-12-21)

- **Two kinds of class instance read differently today** (probes, through `Path.forSchema`). `covers` admits a `Schema.Class` value and a step runs over a state that holds one; `covers` leaves out a `Schema.instanceOf` value and every step refuses it at the start. Read whole, both are handed to the operator as instances: `Opt.isSome` answers true and `Eq.is` refuses. Decided by row 304: a `Schema.Class` value reads as the record of its declared fields and is rebuilt on write; any other instance is refused where it is read whole. A path to a declared field (`$.c.v`) reads as it does now in both. *Known entry:* `artifact-decoder-conformance.test.ts`. The hard cases:
  - *A check across fields* (`lo <= hi`). The read gives the record; the write rebuilds the instance through the class's decode, and the step's `Written` stage refuses the state when the check fails, as it refuses `r.lo := 9` now.
  - *A transform.* The state holds the decoded side, so the plan is of the decoded side; the transform belongs to codecs and never runs in a read or a write.
  - *A private field, or an own property the Schema does not declare.* The step's copy already refuses an instance whose own properties its rebuild does not hold (`classCopy`, `stateCopyForms.ts`); a `#private` field is not visible to any reader, so what a class keeps there is not part of the value and a write does not carry it.
  - *Two classes with the same fields* are equal when their fields are: a term compares what the Schema declares, not which constructor made it, as it does for a keyed list and its rows. The place's Schema says which class a write builds.
  - *What sees what.* `Opt.isSome` is true of an instance. An `Expr.opaque` function and a foreign parameter that declares the class receive an instance, the first through the caller's view and the second held by its parameter's Schema; a parameter that declares a struct receives a record.
  - *What a user gains.* Today neither `a := { v: 2 }` nor `a.v := 2` can be written where `a` is a class: both are refused, `the next state is not a value of its Schema`. The write plan makes both possible.
- **A caller's code reads through a view.** `callerView.ts` shows an `Expr.opaque` function the reader's one traversal, with an `Option` still an `Option`. The deep read must be made over that traversal and leave the view's forms alone, or the function and the paths beside it part again.
- **A stored state is not read at all.** An `Opaque` of `gives: 'state'` (row 303) and a list patch's fields skip the read, by `Node.Evaluate`'s third argument. A read plan applied to every node's answer would convert them.
- **The deep write half has two plans to join.** `Machine.each` holds a written null by the list row's Schema, and the child's own step by the Schema its transition declares. Where they declare absence in different forms one refuses what the other stores. *Known entry:* `each-written-null.test.ts`; ten ordered pairs differ, among `NullishOr`, `UndefinedOr`, `optional`, `optional(NullOr)` and `optionalKey`.
- **A rebuilt keyed list forgets how much of it is known.** `Keyed.rebuild` and `keyedRebuild` drop `whole`, which a partial reader needs. The reading carries it.
- **A step written as code cannot name one row.** `Transition.opaque` with `writes` at a place inside a keyed list throws that its body wrote the list, since the check for stray writes does not look inside one. Declare the list.

Relative to the other items:

- **Item 78 (c).** Landed; G amends it. Its laws are kept.
- **Item 78 (b), the specification step.** Read again after G: it is written from `semantics.md` alone, which describes a shallow read now.
- **Item 74.** The oracle (landed) and E add rows; the congruence law is the equality row's bounded-exhaustive check, which (e) owes.
- **Item 75.** Neither part blocks this work. (b) exports the read plan as the read-forms row's table rather than build a second. (a), which makes a path's forms required, leaves decision 3 only for `Opaque` and foreign results.
- **Item 76.** Its domain interface names "reads under forms"; after F a domain supplies one logical read. The interface is fixed after F.
- **Item 77.** Its gate runs unchanged.

## Seams

The concepts this note touches are equality of two values, a value's read forms, absence (a nested absence reads as `null` inside a record), key identity (where `duplicate-key` is decided), the domain of an answer (what a logical value is), and a term's identity (when two paths read alike). *Before* is the seam map (`packages/metakit/docs/seams.md`) at `095d3eeae`.

### Equality of two values

| Reader | Before | After |
| --- | --- | --- |
| Reference step and evaluation | *consumes* `same` (`nodeText.ts`) in `ops/eq.ts`, `ops/traits.ts`, `ops/sameAnswer.ts`, `machineMake.ts`; `sameAnswer` in `temporalDiagnoseFacts.ts` | *consumes* `same` on logical values; `ops/traits.ts`'s `equivalence` reads through the plan first; `sameAnswer` is `same` |
| Compiled step | *consumes* `same` (`loweredBase.ts`) in `loweredOps.ts` | the same; the mirror shrinks identically, held by `equality-kernel.test.ts` |
| Loaded bundle | *consumes* `same` (`loweredBase.ts`); `sameAnswer` in `hostBatch.ts` | `same` unchanged; `hostBatch.ts` *consumes* `sameAnswer` for values and emitted records and `sameStored` for states and writes |
| Residualize, judge | *consume* `evalNode` | unchanged |
| Abstract checker | *consumes* `isOp` | unchanged |
| Z3 prover | *own copy*, `#893` | unchanged; agreement rows of M5 added |
| SQLite, Postgres | *own copy*, `#893` | unchanged; agreement rows of M5 added |
| Drizzle | *consumes* `lowerUpdate` | unchanged |
| Kept distinct (`keptDistinct.ts`) | *own copy*, beside `keptGroup.ts`, `keptJoinState.ts` and `ops/rows.ts`, each agreeing with the kernel on what it accepts | *consumes* the kernel's canonical encoding |
| Artifact decoder, history codec, printers | *does not meet* | unchanged |

`storedSame` remains the only second answer the row lists, related to logical equality by the qualified fourth law.

### A value's read forms

| Reader | Before | After |
| --- | --- | --- |
| Reference step and evaluation | *consumes* `heldAt` (`heldRead.ts`), `readOf`, `readForms`, `joinedReadForms`, `formsInserted` (`pathSchema.ts`, `nodeTree.ts`) at the end of a path; *own copy* in `ops/recGet.ts`, `ops/arrOps.ts`, `ops/arrAt.ts`, `#904`; constructors build storage (`ops/rec.ts`, `ops/arrOps.ts`, `ops/arrIndex.ts`, `ops/folds.ts`; **not in the map**: review H1) | *consumes* the read plan (`heldRead.ts`, built on `heldFormOf`) at every depth, and the write plan alone builds storage; the operators' copies and constructors' holds are deleted |
| Compiled step | *consumes* `formAt` in `compileNode.ts`; the environment through `plainLiteral` | *consumes* the plan, emitted as data; no conversion by shape; a mirror of the reading in `loweredBase.ts` |
| Loaded bundle | *consumes* `readSegments` in `interpreterPrepare.ts` | *consumes* the plan |
| Residualize, judge | *consume* `formAt`, `lookupPartial`, `readsAlike`, `keepsGivenOperand`; `ops/partialRows.ts` rebuilds held rows | the same calls; two terms are one by `sameTerm`, which compares the whole read; partial rows are logical |
| Foreign calls (`ops/foreignCall.ts`, `ops/lawsForeign.ts`, `passes/shapeKind.ts`, `abstract/rowOf.ts`; **not in the map**) | each compares a term's value or Schema with the parameter's Schema as stored | one answer: whether the parameter's plan can hold the value |
| Emitted records' Schema (`machineRecords.ts`; **not in the map**) | opens an `Option` at the top of a field only | the logical Schema at every depth, so `History` and the journal encode what a step emits |
| Kept views (`keptPositions.ts`, `keptOperators.ts`; **not in the map**) | a mapped row is storage because `rec.make` builds it | a mapped row is held by the next stage's row Schema |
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

`readsAlike` (`ops/kind.ts`), *consumed* by `ops/residualize.ts` and `ops/leftover.ts`, becomes `sameTerm`, which compares a path's whole read. Six other places conclude that two terms are one from `Node.key` alone, which names the place and not the read (**not in the map as copies**; "What F switches"); they ask `sameTerm` too; definition hashes and the artifact decoder are held by the plan-fingerprint law (Migration).

**What holds agreement.** The five laws as rows of item 74's test, checked by the independent oracle across five readers, with their ten mutations; the M5 agreement rows; the cost rows. Alongside them: `item67-law.test.ts`'s round trip extended to whole-value writes; `equality-kernel.test.ts`, holding the mirror to the kernel; the seam map's test, checking each *consumes* cell against the imports, including the deleted copies.

## Open questions, answered

1. **Absent fields in the logical record.** Every declared field is present, `null` when it holds no value, as a SQL row has every column; the kernel keeps exact own-key equality, so `$.p` with its optional key left out equals `{ a: null }` and differs from `{}`. A missing key in a partly known environment stays distinct from a known absence. The write keeps the field's stored form (absent, `undefined` or `Option.none()`), and a writer given an incomplete logical record refuses it by name. *Amended by [row 323](./metakit/decisions/323.md):* a literal beside a term with a Schema is completed by it when the term is built, so `Eq.is($.p, {})` keeps its answer; a comparison that can never be true is refused there.
2. **Rule 30's "no Schema, no conversion".** Amended to "no conversion *directed by* a Schema": a genuine Effect `Option` or `Set` has one meaning, read at a term's ingress (decision 3). Schema-free storage APIs keep storage semantics.
3. **The cost on a hot path.** A reading and measured rows (Size, "Cost"); item 66's gates stay.
4. **`duplicate-key` in a guard.** It answers: uniqueness is the place's fact, enforced at the write (decision 6). Tested in guards, emits, intermediate lists and writes, with refusal precedence at the write.
5. **A union whose members read differently.** Such admitted values exist (H4's two). The plan shares a read, uses a discriminator, or refuses by name; `covers` leaves exactly those values out (decision 2).
