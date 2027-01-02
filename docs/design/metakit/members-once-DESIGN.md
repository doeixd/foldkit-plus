# A set or a Map holds each member once, by MetaKit's equality

**Status:** a proposal, 2026-12-26, for issue #951. Nothing is built. It is to be built after step 3 F of [row 304](./decisions/304.md), whose read plan it uses. Every "today" below was run on `1913e0b97`, with the uncommitted work of the shared tree in place; what was only read is said to be.

## The problem

You keep a set of rows, and write the same row into it twice:

```ts sketch
// State: { c: Sets.of(Schema.Struct({ id: Schema.Int })) }
Transition.set(state.c, [{ id: 1 }, { id: 1 }])
```

`Sets.count($.c)` answers 1, and `state.c.size` is 2. JavaScript's `Set` tells objects apart by identity, MetaKit tells them apart by what they hold, and the write asked JavaScript.

The issue found this where an undeclared key is dropped on the way in (`{ id: 1, more: 7 }` beside `{ id: 1 }`). That is one way to meet it. It needs no such key: any two equal members that are objects are enough.

A `Map` has a second fault. Its keys and values are stored as they were given, so what a write does everywhere else (drop an undeclared key, store a `null` as the place's `Option.none()`) is not done inside a `Map`.

## What each reader does today

**Which members.** Two equal members written as a list into `Sets.of(element)`, then the size of what is stored:

| Element | Stored |
| --- | --- |
| `Int`, `Number` (`0` and `-0`) | 1 |
| a struct, a list, a tuple, `NullOr` of a struct, `Option(Int)`, a set | 2 |
| `BigDecimal`, `DateTimeUtc`, `Date` | 2 |
| `Duration` | not known: the step refuses the input |

`Sets.count` answers 1 for every row, over the set stored or, for `Duration`, over one made by hand.

**Which doors.** With struct members, each of these stores two: `Transition.set` of an input and of a literal, a record that holds the set (`Rec.make`, `Rec.with`), `Path.set`, a copy from one place to another, `Migration.run`, `Transition.opaque`, and Effect's own decode of the set's JSON. A state given to a step with two keeps them where the step writes another field, undeclared keys and all. `Sets.include` and `Sets.union` refuse a struct member, so they were no door.

**Which readers.** Over a state holding two equal members, against one holding one:

| Reader | Today | Right |
| --- | --- | --- |
| `Expr.eval` of the set, `Sets.count`, `Eq.is`; `Expr.residualize` (not for `BigDecimal` or `Duration`, where it leaves the term) | one member | yes |
| your own code: `state.c.size`, a loop | two | no |
| A write of the equal set | a new state, so a page draws again | no |
| `Transition.set(state.c, state.c)` | a new state | no |
| `storedSame.ts` and `journalSame.ts` (`sameLive`) | not the same | no |
| `History.encode` | records `[{ id: 2 }, { id: 2 }]`; it decodes and verifies | no |
| `Temporal.explore` | 3 states where there are 2 | no |
| `Compile.transition` | declines any write to a declared set | no answer |

`Sql.toUpdate` declines too, as the issue says; it was not run again.

**A Map.** Written whole:

| Given | Today |
| --- | --- |
| a value with an undeclared key | stored with the key; `History.encode` then fails: "value has excess properties" |
| a value holding `null` for an `Option` | the step is refused (`Invalid`); a list and a record store `Option.none()` |
| two keys equal but for an undeclared key | two entries, each with its key as given |
| two equal keys | two entries |

No operator reads a `Map`: `Eq.is` and `Sets.count` refuse one, and `Compile` declines a state that has one.

A state Schema that holds Effect's `ReadonlySet` or `HashSet` is refused where a step is made ("use Sets.of"). `HashMap` is refused too, less clearly. `ReadonlyMap` is taken.

## The idea

**Hold the members first, then make equal ones one, in the one function that builds a stored collection.** Nothing else can build one.

Today the plan of a write has a `Set` step that is given a function from any list to a `Set`, and has no step for a `Map`. Both become one step. A set is a collection whose entries have no value:

```ts sketch
type Gathered = {
  readonly kind: 'Set' | 'Map'
  /** How a member of a set, or a key of a Map, is stored, and how it is read to be compared. */
  readonly member: { readonly hold: Option<HoldPlan>; readonly read: ReadPlan }
  /** The same of a Map's value. None for a set. */
  readonly value: Option<{ readonly hold: Option<HoldPlan>; readonly read: ReadPlan }>
}
```

`gather(plan, entries, previous)` does four things, in this order:

1. It holds each member (and value) by its plan, as a field is held. Undeclared keys go and a `null` becomes the place's absence.
2. It reads each member by the read plan of its Schema and sorts by the order every set is read in (`compareCanonical`). Equal members are then neighbours.
3. Of two equal members of a set the first given stays, as in a read today. Two equal keys of a `Map` are one entry where their values are equal. Where the values differ the write is refused by name, as a keyed list refuses a second row with a key it has: one value would be lost, and nothing says which.
4. It builds the `Set` or `Map` in the order given, or returns `previous` where that is the same stored value.

The order of 1 and 2 is the fix for what the issue found. The read plan in 2 is why this waits for F: with it, `{}` and `{ a: undefined }` are one member (F's answer 21), and one definition of "equal" serves the read and the write.

Two equal members can still carry different related rows, which are no part of a value. A read refuses such a set (`MEMBERS_APART`). The write refuses it with the same words.

### A value that comes in from outside

A write is gathered. A start state, an input and a decoded value do not go through a write, so the Schema itself must answer:

- **The check of `Sets.of` refuses a `Set` that holds two equal members.** It is not a set by the meaning the Schema declares. `Schema.is`, the step's own state check and the page's printed check then agree.
- **Decoding gathers.** `[{ "id": 1 }, { "id": 1 }]` decodes to one member, as `[1, 1]` does today.
- **`Maps.of(Key, Value)` declares a Map,** as `Sets.of` declares a set, with the same check and decoding. A state Schema that holds `Schema.ReadonlyMap`, at any depth, is refused with "use Maps.of" where `Transition.make` or `Machine.make` is given it, as `Schema.ReadonlySet` is today. No step has to run for you to learn of it. We cannot add the check to Effect's declaration, and checking only in the step would make it disagree with `Schema.is`.

After this, a value that passes the Schema has each member once, and every reader in the table above is right without a change of its own. None of them is taught to compare members.

### What makes the wrong state unbuildable

- `setFromRows` stops being exported, and `Sets.of`'s annotation stops carrying `fromArray` and `hold`. The plan carries `Gathered`, which has no function to pass a list past.
- These build a collection from a list themselves today, and go through `gather` or are deleted: `setHeld.ts`, `patchList` (`loweredRows.ts`), the row patch in `ops/folds.ts` (F deletes it), `rebuildExisting` (`loweredObserved.ts` and `transitionObserveSchema.ts`), `historyOrder.ts`'s decode, `abstract/fits.ts` and `prove/witness.ts`.
- These change parts of a collection they copy, so two members can become one: `nodeText.ts`, `termText.ts` (text made well formed) and `historyEntryEncode.ts`. A copy that changes no part (`stateCopyBuiltins.ts`) may stay as it is.

These two lists are from reading, not from a run. A rule over `src` that finds `new Set` and `new Map` given a value from outside the module is the backstop, not the guarantee.

## What it costs

Numbers, booleans and `null` need no sorting: JavaScript tells them apart as MetaKit does. Text needs a look for lone surrogates, which MetaKit reads as U+FFFD. Every other member is sorted.

Sorting structs of three fields took 0.1 ms for 10, 1.3 ms for 100 and 20 ms for 1,000. The whole step that writes them took 1.2, 5.3 and 80 ms. That was one run on a busy machine, over plain structs and without step 1's reading. The new check is paid where a state is checked; how often that is over one unchanged set must be measured before it is built. A set already checked can be known by identity, as a keyed list is.

`Maps.of` and the check add code to a page that declares a set or a Map, and none to one that does not: both hang on the declaration, as `Sets.of` does now. The bytes are not measured.

## What it breaks

- `state.c.size` and iteration change for sets of objects that held equal members. A start state or an input with two is refused, where it was taken.
- A history or a journal that recorded such a state no longer replays to it. See "A log that recorded two equal members".
- `Schema.ReadonlyMap` in a state Schema becomes an error at the definition, which names `Maps.of`.
- A `Map` value's undeclared keys are dropped, a `null` in one is stored as its absence, and two equal keys with different values are refused.
- The plan's wire form changes (`Set` becomes `Gathered`), so the artifact's version moves.
- The version of evaluation moves only if the answer of a step is counted in it; `version-keys` decides that when it is built.

It is one commit, since the writer, the check, the decoder and the wire must change together (rule 48). It touches about fifteen modules and adds one public name, `Maps.of`.

### A log that recorded two equal members

There is no migration of the recorded entries, and there is a way on for the state. The two are different things:

- **An entry is not converted.** It says what a step wrote then, and hashes are taken of its text: a journal's segment holds a digest of the one before it. A converted entry would claim a write that never happened.
- **A state is read.** Decoding gathers, so the last state of the log is read with each member once. It means what it meant to every operator, since those counted equal members once already.

So for you, the owner of such a log:

1. **Nothing changes if no recorded value holds two equal members,** or a Map whose stored form moves. Each recorded value is asked "are you what `gather` makes of you?", entry by entry, as F asks it of old emitted records. A log that passes verifies as before.
2. **A journal goes on with `Journal.checkpoint`.** It reads the last state and begins a new segment from it. The old segments keep their bytes and their digests. Verifying one of the affected entries is refused by name, with the entry and the place, and the words say to verify it with the version that wrote it. The new segments verify.
3. **A history has no segments, so you start a new one** from its last state. The old one stays a true record for the version that wrote it.
4. **Two equal Map keys with different values have no one state to go on from.** The read is refused, and names both. You choose the value: read the log with the version that wrote it, and install the state you mean.

Today `Journal.checkpoint` reads the last state through the machine's Schema (`readHead`, read in the source, not run on such a log). The test must run it: a journal written before the change, checkpointed after it, and its new segment verified.

## The test

One generated table, `collection × difference × door`, whose laws come from `docs/semantics.md` and name no reader:

- **Collections:** `Sets.of`, `Maps.of` by key, `Maps.of` by value, each at a field, under an `Option`, in a list's row and in another set.
- **Differences between two members:** none (two objects), an undeclared key, `null` for an `Option`, a key left out and a held `undefined`, `1` and `1.0` as `BigDecimal`, a lone surrogate and U+FFFD, `0` and `-0`, a set in two orders, unequal.
- **Doors:** each one in "Which doors", a decode, a start state and an artifact sent and loaded.

For each case:

1. The stored size is the number `Sets.count` answers.
2. Writing a set to itself returns the state it was given.
3. A state holding the member once and one written with it twice are one state to `Temporal.explore`, `storedSame.ts` and `journalSame.ts`.
4. `History` encodes, decodes and verifies the state.
5. What a `Map` stores for a value is what a field of the same Schema stores.

Mutations: compare before holding; hold and do not compare; compare by identity; keep the last; take either value where two keys' values differ; leave the check out; leave the decoder out.

## Where the meaning lives

In `packages/metakit/docs/seams.md`, "how a set is stored" gets one owner, `gather`. Its readers are the writer's plan, the check, the decoder and the wire. The order and the equality stay `nodeOrder.ts`'s, read through F's read plan. A `Map` joins that seam; today it has no row there.

## What was decided against

- **Deduplicate in `makeSetHold` alone.** It mends the writes. A start state, a decode and a `Map` stay wrong, and the function that takes any list stays for the next caller.
- **Teach the readers.** `storedSame`, History, the journal and the explorer would each compare members by meaning, and your own `state.c.size` would still be wrong.
- **Allow only numbers and text in `Sets.of`.** It makes the state unbuildable by type, and takes away sets of dates, decimals and variants, which count and compare correctly today.
- **Store a set as a sorted list.** The Schema says you hold a `Set`, and your code reads one.
- **Of two keys with different values, keep the last, as `new Map` does.** It loses a value without saying so.

## Open

- Whether `Sets.include` and `Sets.union` should take a struct member. They refuse one today. With `gather` nothing in storage stands in the way, but it is a separate change.
- `Duration` in an input is refused as a kind no copy rebuilds. That is a separate fault, seen here and not looked into.
