# What you give a judge is whole, unless you say it is a part

**Status:** a proposal, 2026-12-26, for issue #965. Nothing is built. It is to be built after step 3 F of [row 304](./decisions/304.md), whose files it changes, and was reviewed from outside on 2026-12-26; this text holds what the review found (see "What the review changed"). The types below were compiled against the package (see "What was checked").

## The problem

A page asks whether a button is allowed: `Transition.can(Add, { state: model })`. The page holds its whole Model. `can` does not know that. It takes any state as one that may be known in part, so a key that is not there means "not told", and the answer is `Unknown`:

```ts sketch
// State: { n: Int, spare: optionalKey(Int) }; the rule: Eq.is($.spare, null)
Expr.eval(rule, { n: 1 }) // true
Expr.judge(rule, { n: 1 }) // Unknown
```

It is wider than one key. Over a whole state, `Eq.is($.r, $.r)` on a `Schema.Record`, and a comparison of a struct that leaves out an optional key, are `Unknown` too, and evaluation answers both. The reader cannot see what the caller knows, so it guesses from the Schema (`isWhole` in `ops/partial.ts`), and it must guess low. Two unsound guesses have been repaired there already (K9 and K23 in the [ledger](./ledger.md)).

## The idea

**A value is whole. What is known only in part is another kind of value, a `Part`, and only `Expr.part` makes one.** The caller knows which it holds, so the caller says it, once, where the value is made.

```ts sketch
Transition.can(Add, { state: model }) // the Model is whole
Transition.can(Add, { state: model, input: Expr.part({ by: 3 }) }) // a form half filled in
Expr.judge(rule, Expr.part({ n: 1 })) // Unknown: `spare` was not told
Expr.judge(rule, Expr.part({ n: 1, spare: null })) // True: `spare` was told to hold nothing
Expr.judge(rule, Expr.part({ at: Expr.part({ city: 'Oslo' }) })) // a part inside a part
```

- **In a whole value, a key left out holds nothing.** It reads as null, as evaluation reads it and as step F reads it everywhere. Over a whole value the judge is evaluation.
- **In a part, a key left out is not told,** and `null` says it holds nothing. `null` is what such a key reads as, so it is no marker of ours. The type takes it only for a key the Schema lets be left out.
- **A value inside a part is whole,** unless it is a part too. A part read whole (`Eq.is($.at, …)`) is open, always. If you know all of it, give it as a value.
- **The record you pass to `can` is a list of arguments, not a value:** a slot you leave out (`input`) is not told. `Expr.judge` takes the environment itself, so there you write `Expr.part({ state })`.

- **A part of a tagged union names its member.** `Expr.part<Loadable>({ _tag: 'Ready', … })` takes that member's fields and no other's. If you do not know the member, the value is not told.
- **Made on its own, a part says what it is a part of:** `Expr.part<State>({ n: 1 })`. Inside a call, the call says it. With neither, it does not compile.

```ts sketch
type Given<A> = A | Part<A>
type Slots<Env> = { readonly [K in keyof Env]?: Given<Env[K]> }
// Told: each key optional and `Given`, or null where the key may be left out; a union's tag is required
declare const part: <A>(told: NoInfer<Told<A>>) => Part<A>
```

`Given<Env>` replaces `Expr.PartialEnv<Env>`. A state with a required field missing is now an error on its line. A generic caller that holds a whole `State` passes it with no cast (`packages/agent/src/metakit.ts` has one today). A `Part` is no `State`, so `Expr.eval` does not take one. `Keyed.partial` returns a `Part<Keyed<…>>`; today it returns a `Keyed`, which evaluation accepts by type and refuses when run.

**When it runs.** `Expr.part` copies the keys it is given once and freezes the copy, so a key you add to your object later is not told. A value under a key is read when a judge reads it, once per call, as today: do not change it during one. The package knows its own parts by identity, as it knows its own keyed lists. A part made by another copy of the package carries a mark that says so and is refused by name. So is a part a cast put inside a plain value, where a read meets it: we do not search a whole Model for one on each call.

## How many rows, and how much of each

Two facts, held apart. `Relation.withRows(row, lines, rows, { whole })` says whether the rows are all there are. Each row in `rows` is `Given`: whole, or a part. All of the rows, each known in part, is a usual case and must be sayable: Entity's `fill` (`entity/src/environment.ts` 117–164) leaves out the fields a viewer may not see and still knows that no line is missing.

```ts sketch
const order = Relation.withRows({ id: 1 }, Lines, [Expr.part<Line>({ n: 1 })])
Expr.judge(Relation.any($, Lines, line => Eq.is(line.discount, null)), order) // Unknown
Expr.judge(Ord.gt(Relation.count($, Lines), 0), order) // True: no line is missing
```

A row that holds a part, or not all its related rows, is a `Part` itself, so `Expr.eval` does not take it. `Keyed.partial` is the same for a keyed list. Rows nobody told stay `Unknown`, in a whole state too: they are no part of the state.

## The readers

The kernel has one type for what is known, `Known`, and only two functions make one: `whole(value)` and `part(told)`. It is closed, with four forms:

- a value, whole;
- a record of told keys, each `Known`. A key can be told to hold nothing, which is not the same as a stored null: an opaque function that asks `Object.hasOwn` can tell them apart, so it is run only over what is whole;
- a list or related rows: each item `Known`, and beside them whether they are all;
- a keyed list, the same, with its keys.

No kernel function takes `unknown` or a bare record. **So each of our own callers says which it holds, and the compiler lists them all.** That is what keeps the change safe, because the worst mistake is silent. The SQL lowering of an update specializes the guard over the input and leaves the state out on purpose (`sqlStatements.ts` 705, `sqlKeyed.ts` 387, `sqlMigration.ts` 188). Read as a whole environment, a state that is left out is null, the guard `Eq.is($.state.spare, null)` becomes `true`, and the `UPDATE` runs on rows it must not touch.

One function looks up a path in a `Known` (`readPartial`, `ops/partial.ts`). One function cuts a `Known` down to some paths, and each record on the way to a path is a part, not only the outermost. Five places do that cutting by hand today. `isWhole` and its helpers go.

| Reader | What changes |
| --- | --- |
| `judgeNode`, `settleNode`, `residualizeNode`, `partialRows`, a `Machine.each` fold, the reference judge (`residualJudge.ts`) | take `Known` |
| `Expr.judge`, `residualize`, `specialize`, `explain`; `Interpreter.judge`, `residualize` | take `Given<Env>`, and make the `Known` |
| `Transition.can`, `explain`, `refusal`; `Machine.intent(…).can`; `Policy.can` | take `Slots<Env>` |
| `Machine.affordances` | takes `Given<State>` |
| The SQL specializer (`passes/specialize.ts`, `sqlParameters.ts` 94–157) and the three lowerings above | the parameters are cut out by the one function; the state is not told |
| `graph/resume.ts` and `graph/slice.ts` 42–55, `ssr`'s `static.ts`, `Machine.phaseTable` (`machinePhaseGraph.ts` 411) | the one function that cuts |
| `graph/readiness.ts` 37–87 and 175–198 | its own copy and its own "is it bound" go; a field it cannot read is not told |
| `footprintApart.ts` 51 and 56, `Conformance.checkOpSoundness` (`conformance.ts` 103–133) and `checkResidualizeSoundness` | nothing told is a part, and says so |
| `packages/guard` (`condition.ts` 168, 244, 366), `entity`, `remote-drizzle` (`lowering.ts` 28–39, 64–77: a viewer of whom only the id is known) | each says part or whole where it builds the environment |
| `packages/form` | `form.partial(model)` gives a `Given<Value>`: whole once every field is read |

**Whether a value is admitted is asked of a part too.** `can` judges the rule; `refusal` and `explain` also check the input and the state against their Schemas, and take what they are given as whole. So `refusal` says `refused` of an input that is only half filled in, where `can` says `True`: a fault today. Over a part, the check refuses what is told and wrong, and is open where a key it needs is not told. `refusal` then answers `unknown`, and a `Machine.each` fold keeps its row. Over a whole value nothing changes.

**An opaque term** is run where everything it may read is whole. One that declares no reads may read anything, so it is run over a whole environment and open over any other.

The issue also names a lowered judge. There is none today: no lowered or compiled module judges.

**The laws.** `reader-agreement.test.ts` draws terms and environments already, and `residual-waits.test.ts` draws rows with related rows in parts. They hold every reader in the table to these, and `small-agreement-logical-readers.test.ts` gets a row for each:

1. *Whole.* Over a whole environment, `judge` is the verdict of `Expr.evalResult`, and `residualize` leaves a literal. Two exceptions, named: an operation with no implementation, and related rows nobody told.
2. *Residual.* Evaluated on any completion of the part, the residual gives what the term gives, refusals included. A decided verdict is the case where the residual is a literal. A key told `null` is completed only by values that hold nothing there.
3. *Twice.* Specializing under one part and then another gives what specializing under both at once gives.
4. *Cutting.* What is cut out of a whole environment says nothing of the paths beside it.
5. *Rows.* That all the rows are there says nothing of how much of each is known, and the other way round.
6. *Once.* Changing the object given to `part` after the call changes no answer; a part of another copy is refused.

Laws 2 and 3 hold today and are tested: a residual may write in a value only where no reader of it still waits on something (`ops/waits.ts`). A fold over related rows keeps the read its row came from.

Each of these mutations must fail them: a missing key of a whole value read as not told; a missing key of a part read as null; a part read whole; the state of an `UPDATE` told as nothing; a record on the way to a cut path made whole; a row of a complete list made whole.

## What it changes on record

- **Point 3 of [row 174](./decisions/174.md)** lists the kinds of value a partial environment takes whole (`Option`, a set, a keyed list). Every value is whole now, so the list goes.
- **The rules of K9 and K23,** which read wholeness off the Schema. Their counterexamples cannot be written: `{ x: 1 }` given bare says there is no `y`.
- **`semantics.md`:** "Partial evaluation leaves a row open where you gave it related rows", the paragraph on the judge, and "`null` says it holds nothing", which must say that an opaque function sees the difference. A hole in a list means "not known yet" only inside a part. In a value it is refused, as evaluation refuses it.
- **`seams.md`** gets a row: what is not told.

What the old shape got wrong: it made a part the default. An application's usual call holds its whole state, and it got the weaker answer with no word about it.

## What it costs

It breaks every call that gives a part bare. TypeScript finds one that leaves out a required field, or passes a partial type. It does not find one that leaves out only optional keys: that call now says they hold nothing, and may get `False` where it got `Unknown`. A caller in plain JavaScript, or behind a cast, gets the same. So the casts to `PartialEnv` go in the same commit, with every reader (rule 48).

**How it is built.** In a private copy, refuse a bare value everywhere first, in the public calls too. The compiler and the failing tests then name every caller, those behind a cast among them, and each is made to say which it holds. Only then do the public calls take a bare value as whole. No commit in between reaches the tree.

**How many calls give a part bare,** counted at `3e0cfcd85` by typechecking a copy with `PartialEnv<Env>` as `Env`, then with every optional key required too:

| | Calls |
| --- | --- |
| TypeScript finds | 499 in `metakit`, its examples and `metakit-drizzle`'s tests (3 of them in example source; more than half give `{}`), and 82 lines that hold a part in a variable or a table |
| It does not: only optional keys are left out, and the answer changes | 7 in tests (`k9-partial-struct` 14 and 15, `semantics-claims` 117 and 123, `small-agreement-logical-readers` 179, `null-strict` 339, `blocks` 164) and 1 in `semantics.md` |
| It does not: a cast hides a part in source | 4: `footprintApart.ts` 50, `graph/resume.ts` 252, `form`'s `metakitMembers.ts` 325, `ssr`'s `static.ts` 234 |
| It does not: a cast in a test | 35, each to be read: some give a whole value, or a hostile one |
| Documents, a required key left out | 10 |

Nine more calls leave out an optional key of a state that is whole. They are right as they stand. The kernel functions take `unknown`, so TypeScript finds their 135 calls only once they take the knowledge as a type.

Two answers are lost. A part that tells every key is no longer read whole. And a part cannot be told inside a `Redacted`, a `Map` or a class instance, which `can-affordances-soundness.test.ts` does today behind a cast: such a value is whole or not told.

## Rejected

- **`Whole.of(state)`,** the issue's own proposal. The short call stays the wrong one, the reader keeps its guess for everything unmarked, and whether a mark reaches the values inside has to be ruled on.
- **An option, `{ whole: ['state'] }`.** It names a slot by a string, far from the value, and cannot speak of a part inside a part.
- **Checking the state against its Schema to find out.** `{ n: 1 }` passes whether `spare` is absent or untold. Only the caller knows.
- **A word of ours for "holds nothing" (`Expr.nothing`).** `null` already is that value in every term.

## What the review changed

A review from outside ([issue #965](https://github.com/doeixd/foldkit-plus/issues/965)) raised eleven points on the first text. Each was checked against the source: ten hold, and one holds in part (a wrong part of a union was let through; a part that did not say what it is a part of was refused already). Three would have given a wrong answer: a row you gave was called whole though Entity gives rows with fields left out; the SQL specializer was not in the table; and a residual could write in a row whose related rows were still to be told. The third was a fault of the package already, and is repaired (#968). The review also asked that a bare value be refused in public calls. It is not: a bare object is read as `Expr.eval` reads the same object, so the two agree, and the usual call stays short. Its point is taken for our own code, where nothing is bare.

**Left open.** `Sql.toUpdate` refuses a step whose input leaves out an optional key that its guard reads (`unbound path "input.by"`), where `Transition.run` runs it. The lowering knows the whole input, so it will say so, and the key is null in the statement. It is built with this and tested by law 1.

## What was checked

The types: every call above, and calls with a policy's slices, a tagged union of states, a record, a keyed list, related rows, `affordances`, a generic caller and a kernel function that takes `Known`, were compiled against the package with the new functions declared and not written. Each call that should fail does. An error planted beside them was reported. The `Unknown` answers were run on `b0f4bfc10`; that the guard becomes `true` where the state reads as null, and that an opaque function tells a null from a key left out, on `3268518ee`. Not checked: whether any stored evidence holds a judge's answer, which would need a new version; and what the smaller reader saves on a page.
