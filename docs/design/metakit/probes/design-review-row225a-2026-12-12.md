# Design review of row 225 A · 2026-12-12

Reviewed: [row 225 A](../decisions/225.md) and [item 66 (a)](../workstreams/W12/item-66.md) at `751cb5eeb`, against Effect 4.2.0 (`node_modules/effect/src`) and MetaKit's source. Part (b) is out of scope.

The review was started by Codex gpt-6.3-astra, which wrote the probes in `packages/metakit/.rreview-225a/` and a draft, and ran out of usage before committing. Claude finished it: every probe cited below was rerun at `751cb5eeb` with `npx tsx` from `packages/metakit`, the cited source was read again, and each finding was judged afresh. One of the draft's four Highs (the second parse and the unavailable check) is a Medium here, because every path it shows still ends in a refusal. The other three stand.

**Verdict: three Highs. Part (a) is not ready to build until the row answers them.** Each is a change to the row's text with a small change to what is built, not a new mechanism.

## Highs

### H1. The oracle never checks a `Schema.Class` instance's fields

Row 225 line 23 makes part 1 of the oracle `Schema.is` on `Schema.toType` of the owner. Line 28 has decoded form walk "a `Schema.Class` instance's fields" under "the interpretation through which part 1 accepted it". But on the type side a class is a declaration that tests the instance (its prototype) and returns it; it never runs the field Schemas (`Schema.ts:17465-17484`). So part 1 accepts any instance of the class whatever its fields hold, and part 2 has no interpretation to follow at a field.

Probes:
- `oracle.ts`: `class Positive extends Schema.Class('Positive')({ n: Int > 0 })`, built with checks disabled as `{ n: -1 }`. `Schema.is(toType(Positive))` is `true`; `Schema.is(Struct(Positive.fields))` is `false`.
- `more.ts`, with no disabled checks: `Box` holds a `oneOf` child whose two members both require integer `x` and only the second declares optional positive `y`. `new Box({ child: { x: 1, y: 0 } })` and `decodeUnknownResult(Box)` both succeed and give `Box { child: { x: 1 } }` (the first member projects `y` away). Now both members match, so `Schema.is(one)(box.child)` is `false`, while `Schema.is(toType(Box))(box)` is `true`.

So the entry rule of row 215 F ("decode, then check what you install with the oracle") installs a value whose field fails its own Schema, which is the exact case F was written to stop, hidden one level down by a class. A write into a field of an instance is refused today only by accident: `storeAt` rebuilds the spine as plain objects (`src/pathStore.ts:115-145`), so the prototype is lost and the class check fails, which is a refusal of every field write, not a check.

**Change before code.** Either decline `Schema.Class` at binding by name (simplest, and honest about part (a)), or define the class's oracle as two obligations: the instance test, and `Schema.is` of its field struct on the instance's own data properties, with decoded form walked under that second check's interpretation. The second strengthens acceptance beyond Effect's instance test; the row should say so, and say how a field write keeps the instance (or that it refuses by name, `Unwritable`, rather than by an accidental `Invalid`). Apply the same rule at entries, `Input`, `Supplied`, the stage and replay.

### H2. The observation batch is not lossless, so the same-base replay law is false as stated

Row 225 lines 39-44 say replay decodes "with the lossless wire codec and the restoration plan" and that replaying a step's batch on its own base gives "the step's state, exactly". Only checkpoint codecs are told to decline when a state cannot round-trip (line 43). The observation writer has no such rule. `prepareObserved` (`src/transitionObservePrepare.ts:37-107`) calls itself lossless, but it turns a `Set` into a plain array and passes `Date`, `bigint` and other exotic values through to `JSON.stringify`. The restoration plan can bring a set back only where the Schema declares one; under `Unknown` it knows nothing.

Probes:
- `wire.ts`: state `{ box: { p: Unknown } }`, one `set` of the box. After `stepObserved` and a JSON round trip, `new Set([1, 2])` and `[1, 2]` give the same bytes and both replay as an array; a `Date` and its ISO string give the same bytes and both replay as a string; a `bigint` throws inside `JSON.stringify`, after the step succeeded. Each replayed state passes the Schema, so the replica silently holds a different value from the writer.
- `sharing.ts`: two `Unknown` fields hold the same object, under a filter `p.a === p.b`. The step and its state pass; the same batch replayed on the same base after JSON fails the filter. With part (a)'s oracle on replay this refuses, which is sound, but it breaks the law the row states.

A reader cannot detect the loss after the fact: two different states have one encoding.

**Change before code.** Define the wire's domain (JSON values, MetaKit's held forms, and what the restoration plan knows from the Schema) and make the writer decline by name, with a typed failure distinct from `Invalid`, when a written value under an opaque leaf falls outside it: a set, date, bigint, class instance or other non-plain object. Local stepping stays available; only the observed variant declines. State the replay law over that domain, and say that reference identity between opaque values is not carried (so a filter comparing opaque values by identity is outside the observable domain, and replay of it refuses rather than diverges). The law test then generates opaque values from inside and outside the domain.

### H3. A tagged union projects too, so the premise rule's exemption is wrong

Row 225 line 71 keeps a Schema fact as a prover premise unless its path crosses a projecting node, and lists "no non-discriminated union" among them. A discriminated union projects just as much: the tag selects the member, and the member's struct drops keys it does not declare, while MetaKit's stored reads follow own properties (`src/pathStore.ts:84-108`). Decoded form (215 F, line 72) does not forbid undeclared own keys, so the stored value can hold them.

Probes:
- `tagged.ts`: `child = Union(TaggedStruct('A', { x }), TaggedStruct('B', { y }))`, `flag: Int < 1`, root rule `Opt.isNone(child.y)`. A whole-child write stores `{ _tag: 'A', x: 0, y: 1 }`; the root rule passes because member A's view has no `y`. A guard reading the stored `child.y` then writes `flag := 1`, an invalid state. `Abstract.checkTransition` and `Prove.transition` both answer `True` (zone evidence). With the root rule removed, both answer `False`: the wrong premise alone made the proof.
- `more.ts`: the root requires a present `child.y`; start in B and copy that A value under a guard reading the stored `y`. The next state fails the Schema; both provers answer `True`. Even without the root rule, `Abstract.checkGoal` proves the stored next-field presence, which is not what the filter reads: the goal side has the same defect as the premise side (`src/abstract/stepCheck.ts`, `src/prove/solve.ts:442-449`, `src/prove/transition.ts`).

**Change before code.** Replace the list of projecting nodes with the condition it stands for: a premise (and a goal) built from a Schema rule is used only where every node on its path reads the same in storage as in the parsed view, for every member that can be held there. For a union that means the read field is declared by every member (a tag does not suffice); a declaration other than MetaKit's own held forms counts as projecting, because binding cannot see what its callback outputs. Otherwise drop the premise and keep the goal as an unmodelled obligation, answering `Unknown` where it is needed; never discharge the goal with the premise. This applies to `rulesOfExact`, `Abstract.facts`, specialization, change plans, SQL and both proof paths, as the row already lists.

A better alternative to weigh: make decoded form forbid, under a union, own enumerable keys that the held member does not declare but another member does. Then the stored read and the parsed read agree on every typed path, the premise rule shrinks to declarations and tuple rest parts, and `semantics.md`'s union-writing rule (line 26) already refuses the tag writes that would create such keys. It breaks inputs that carry stray fields of a sibling variant, which `Input` would then refuse.

## Mediums

### M1. Use one parse for the verdict and the issue, and classify an unavailable check by its cause

Line 23 takes the verdict from `Schema.is`; line 49 takes `at` from a second parse, `decodeUnknownResult` with `errors: 'first'`. Two parses cost twice, and they need not agree: the guard passes empty options (`SchemaParser.ts:139-145`) and a filter receives the options (`Schema.ts:6815-6819`). `failures.ts` and `oracle.ts` show a pure, synchronous check that reads `options.errors` give a verdict and an issue that disagree. Such a check is contrived, so every path still refuses, but nothing is gained by two parses. Use one type-side parse with default options (`SchemaParser.decodeUnknownExit`, `SchemaParser.ts:405-409`) for both, with its verdict held equal to `Schema.is` by the law test.

The same parse gives the unavailable case. Binding cannot tell an async declaration from its AST: `Declaration.run` is a callback (`SchemaAST.ts:728-762`), and in `oracle.ts` one zero-parameter declaration completes for `0` and suspends for `1`. So "binding declines a check known to be effectful" catches only what is labelled; the runtime path is the real guard. The row detects it "by that throw", which reads as matching the message, but a throwing getter gives the same guard message as a suspension (`oracle.ts`). Classify by the `Cause` (`Cause.ts`), not the message: suspension is `Unavailable`, any other defect is a defect. And give `Unavailable.at` a source: `failures.ts` shows a suspension in either of two fields yields a defect with no issue path, so `at` is the occurrence's place (or the `Input` or `Supplied` root).

### M2. The cost statement is off by about seven times

Row 225 C says the whole check "is close to" `admits` and quotes 17.7 ms for 100,000 keyed rows. `cost.ts`, rerun on Node 26.5.0 (median of seven warmed batches, prebuilt checks, four integer fields per row):

| Value | `admits` | `Schema.is` | `Schema.is` plus field form |
|---|---:|---:|---:|
| Integer | 2.4 ns | 31 ns | 32 ns |
| Row | 161 ns | 219 ns | 325 ns |
| 1,000 keyed rows | 0.16 ms | 0.91 ms | 1.0 ms |
| 100,000 keyed rows | 16.5 ms | 121 ms | 133 ms |

`Schema.is` on a keyed list runs the declaration, which decodes rows and can rebuild the table (`src/ops/arrKeyed.ts`), while `admits` scans rows (`src/valueCheck.ts`). So a one-row write into 100,000 rows costs about 130 ms in part (a), not 18 ms: about 20,000 times today's 6 to 11 µs. That does not change the design (the 1.1x gate is relative to the oracle, and part (b) exists for this), but the row should carry the measured figure, since a page's choice to decline local stepping is made from it.

### M3. Translate Effect's issue paths before choosing `origin`

`Invalid({ origin, at })` is the right shape: it composes with `Unwritable` and the earlier stages, which all come first, and `origin` says which write to blame. But Effect's issue paths are not MetaKit's stored paths. `failures.ts` gets `rows,0,qty` for the row whose key is 99 (a position, not a key), `opt,value,qty` for an `Option`, `xs,values,0,qty` for a declared set, a symbol key, a dynamic record key, a path chosen by a filter, and a path into a union member that did not match. The prefix test of line 52 runs on these. The row should say: walk the issue to the first segment that is not a stored step (a synthetic segment, an unmatched union, a filter's own path), stop at the nearest stored container, resolve a row position against the candidate, and compare prefixes on that normalized path. Dynamic keys stay out of reasons (`src/guardExplain.ts`), and the order among dynamic keys, set elements and nested selections is pinned.

### M4. The portable corpus cannot reach `unavailable`

Line 35 adds `{ step: 'refused', reason: 'unavailable' }` to the corpus, and item 66 asks for an unavailable vector. The portable profile excludes arbitrary callbacks (`docs/semantics.md`), so no portable vector can suspend. Put the unavailable vector in local conformance, and keep a reachable `Invalid` write in the portable corpus. `corpus.ts` counted 399 cases and 7,311 vectors, with every recorded successful write already meeting its destination, which supports "existing answers unchanged" for the corpus.

### M5. Say what decoded form owes at an empty struct and at a partial keyed list

`Struct({})` accepts any non-nullish value: a string, an array, a number (`oracle.ts`, `SchemaAST.ts:2917-2921`). Decoded form should say whether it owes a plain object there. A partial keyed list must be refused at installation; `wire.ts` showed one passing the guard at the review's start, and today's tree (with item 42 (e) in progress) raises "Expected a keyed list" instead, so the row should state which is meant.

## What holds

- **The stage's shape.** One whole check per owner and selected place, after every write, lets siblings meet a parent rule together (`x <= y` with `x = 2` then `y = 3`). Input, supplied values, guard, evaluation and each write's checks, `Unwritable` included, come first; notifications are buffered until the stage passes (`src/transitionStep.ts`). `update` keeps the state and drops emits on a refusal.
- **Choosing the interpretation by part 1 alone** is right. `oracle.ts` confirms the premise of the fifth review's `forms.ts`: `Schema.is(Union([Struct({ n }), Unknown]))` accepts an object whose `n` is non-enumerable, through the struct, so only a walk that may not switch members fails it on decoded form instead of letting `Unknown` rescue it. Outside H1's classes, the walk closes over Effect's AST: suspensions followed lazily, dense arrays, tuple elements and rest, declared properties and each matching index signature, symbols included, with own descriptors inspected.
- **Entries check what they install.** With H1 fixed, decode-then-oracle catches the `oneOf` projection (215 F's `parser.ts`), and replay without the state parser keeps the exact `oneOf` child that a type-side decode would project.
- **Unavailable is never false.** Effect aborts the whole guard on a suspension (`oracle.ts`: a union whose first member suspends does not try its second), so "no next member is tried" holds by construction.
- **Binding and selections** carry over from row 215 unchanged and are not shortcuts.
- **Lowerings match or decline.** `Compile` has a final temporary to check (`src/compileLower.ts`); SQL needs positive `IS TRUE` over simultaneous results, which today's negative refusal screen alone does not give (`src/sqlStatements.ts`), so the row is right to require it or a decline.
- **Breaks.** The list is complete for part (a) once it adds: classes declined or checked more strictly than Effect (H1); the observed step's new decline (H2); some prover `True` answers through tagged unions becoming `Unknown` (H3).
