# What you give a judge is whole, unless you say it is a part

**Status:** a proposal, 2026-12-26, for issue #965. Nothing is built. It is to be built after step 3 F of [row 304](./decisions/304.md), whose files it changes, and reviewed from outside before that. The types below were compiled against the package (see "What was checked").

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

```ts sketch
type Given<A> = A | Part<A>
type Slots<Env> = { readonly [K in keyof Env]?: Given<Env[K]> }
declare const part: <A>(told: Told<NoInfer<A>>) => Part<A> // Told: each key optional, `Given`, or null where the key may be left out
```

`Given<Env>` replaces `Expr.PartialEnv<Env>`. A state with a required field missing is now an error on its line. A generic caller that holds a whole `State` passes it with no cast (`packages/agent/src/metakit.ts` has one today). A `Part` is no `State`, so `Expr.eval` does not take one. `Keyed.partial` returns a `Part<Keyed<…>>`; today it returns a `Keyed`, which evaluation accepts by type and refuses when run.

**When it runs.** `Expr.part` copies what it is given once and freezes it, and the package knows its own parts by identity, as it knows its own keyed lists. A part made by another copy of the package, or one put inside a plain value by a cast, is refused by name. It is never read as a value.

## The readers

One function answers "what is held at this path": a value, or not told. `readPartial` (`ops/partial.ts`) becomes that function, and "not told" can come only from a `Part`. `isWhole` and its helpers go. The kernel functions take the knowledge as a type only `part` and one `whole` make, not `unknown`. That matters most in `footprintApart.ts`, which settles a term over `{}` to mean "nothing is known": read as a whole value, it could call two footprints apart that are not.

| Reader | What changes |
| --- | --- |
| `judgeNode`, `settleNode`, `residualizeNode`, `partialRows`, a `Machine.each` fold, the reference judge (`residualJudge.ts`) | they ask the one function |
| `Expr.judge`, `residualize`, `specialize`, `explain`; `Interpreter.judge`, `residualize` | take `Given<Env>` |
| `Transition.can`, `explain`, `refusal`; `Machine.intent(…).can`; `Policy.can` | take `Slots<Env>` |
| `Machine.affordances` | takes `Given<State>` |
| `queryReadiness`, `pruneStatic`, the resume slice, `Machine.phaseTable`, `footprintApart`, `Conformance.checkResidualizeSoundness` | what they build or are given is a `Part`, and says so |
| `packages/guard`, `entity`, `remote-drizzle` (each builds an environment for the kernel) | each says part or whole where it builds it |
| `packages/form` | `form.partial(model)` gives a `Given<Value>`: whole once every field is read |

The issue also names a lowered judge. There is none today: no lowered or compiled module judges.

**The test that holds them alike.** `reader-agreement.test.ts` draws terms and environments already. It gets two laws, and `small-agreement-logical-readers.test.ts` gets a row for each entry point above:

1. *Whole.* For a whole environment, `judge` is the verdict of `Expr.evalResult`, and `residualize` leaves a literal. The exceptions are named: an operation with no implementation, and related rows nobody told.
2. *Part.* For a part and every value that completes it, a decided answer is that value's answer. A key told `null` is completed only by values that hold nothing there.

Three mutations must fail them: a missing key of a whole value read as not told; a missing key of a part read as null; a part read whole.

**Related rows.** The issue asks that these are not made whole. Half of that goes. Rows never told stay `Unknown`, in a whole state too, since they are no part of the state. But a row you did give is a value, so it is whole, and `Relation.withRows` already says whether the rows are all of them.

## What it changes on record

- **Point 3 of [row 174](./decisions/174.md)** lists the kinds of value a partial environment takes whole (`Option`, a set, a keyed list). Every value is whole now, so the list goes.
- **The rules of K9 and K23,** which read wholeness off the Schema. Their counterexamples cannot be written: `{ x: 1 }` given bare says there is no `y`.
- **`semantics.md`:** "Partial evaluation leaves a row open where you gave it related rows", and the paragraph on the judge. A hole in a list means "not known yet" only inside a part. In a value it is refused, as evaluation refuses it.
- **`seams.md`** gets a row: what is not told.

What the old shape got wrong: it made a part the default. An application's usual call holds its whole state, and it got the weaker answer with no word about it.

## What it costs

It breaks every call that gives a part bare. TypeScript finds one that leaves out a required field, or passes a partial type. It does not find one that leaves out only optional keys: that call now says they hold nothing, and may get `False` where it got `Unknown`. A caller in plain JavaScript, or behind a cast, gets the same. So the casts to `PartialEnv` go in the same commit, with every reader (rule 48). By a text search for the public names, 15 source files, 138 test files and 30 documents call or name these readers. How many of the calls give a part was not counted.

One answer is lost: a part that tells every key is no longer read whole.

## Rejected

- **`Whole.of(state)`,** the issue's own proposal. The short call stays the wrong one, the reader keeps its guess for everything unmarked, and whether a mark reaches the values inside has to be ruled on.
- **An option, `{ whole: ['state'] }`.** It names a slot by a string, far from the value, and cannot speak of a part inside a part.
- **Checking the state against its Schema to find out.** `{ n: 1 }` passes whether `spare` is absent or untold. Only the caller knows.
- **A word of ours for "holds nothing" (`Expr.nothing`).** `null` already is that value in every term.

## What was checked

The types: every call above, and calls with a policy's slices, a tagged union of states, a record, a keyed list, `affordances` and a generic caller, were compiled against the package with the new functions declared and not written. Each call that should fail does. An error planted beside them was reported. The `Unknown` answers were run on `b0f4bfc10`. Not checked: whether any stored evidence holds a judge's answer, which would need a new version; and what the smaller reader saves on a page.
