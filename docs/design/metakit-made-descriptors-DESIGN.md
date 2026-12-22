# MetaKit: evaluation runs only what MetaKit made

**Status (2026-12-21).** Proposed as [row 305](./metakit/decisions/305.md). Not built. [Gemini's review](./metakit/probes/design-review-made-descriptors-gemini-2026-12-21.md) of the first version said *rework*. Its nine findings were checked against the code and are answered in the last section. A prototype was then measured, and it moved two parts of the design. One round by Codex is owed, and the build waits for it. The build lands before commits E and F of [row 304](./metakit/decisions/304.md), on top of its commit A. It answers W12 item [75](./metakit/workstreams/W12/item-75.md) (a), a path's read forms required.

## The problem

**A page pays for terms it does not have.** `evalNode` (`ops/eval.ts`) imports three readers whatever terms the page holds:

- *the foreign call* (`ops/foreignCall.ts`, `readerOptions.ts`): runs an operation defined with `Operation.define`;
- *the Schema-free read* (`logicalDomain.ts`): reads a value no Schema describes;
- *the caller's view* (`callerView.ts`, `ops/opaqueView.ts`): shows an `Expr.opaque` body its environment.

`judge` and `Expr.evaluate` also import the reader of a rewrite policy (`readerPolicy.ts`), needed only where a policy is given.

**Evaluation runs functions nobody checked.** A term carries functions. `Node.apply` calls `op.evaluate` off whatever descriptor the node holds, so a copy of a core operator with another `evaluate` answers for the real one. SQL and the prover translate an operator by its id, so they disagree with evaluation about one term. The same holds for a fold, a policy and an entry of an implementation table.

If each part of a term brought its own reader and nothing were checked, the second fault would spread to the new readers. So the two problems have one answer.

## The decision

**A term is made of parts MetaKit made. A part that needs a reader brings it. Evaluation runs a part's functions only if MetaKit made that part, and refuses any other by name.**

A caller's own code runs in two declared places: an opaque body, and an implementation given to `Operation.implement`. A check in a caller's Schema runs too, inside the guard compiled from it.

### 1. The parts

| Part | Made by | Functions it carries |
| --- | --- | --- |
| a core operator | its definition in `ops/` | `evaluate`, `refuses`, its rewrite rule |
| a custom operation's descriptor | `Operation.define`, `Operation.derived` | the compiled guards of its arguments and result |
| an implementation | `Operation.implement`, `Operation.derived` | `run`, `mismatch`, and **new** `call`, the foreign call |
| a table of implementations | `Operation.implementations`, `override`, `restrict` | none; it holds implementations |
| a fold | its definition | `evaluate`, `judge` |
| what an opaque node gives | the constants behind `Expr.opaque` and `Transition.opaque` | for a term, **new** `view`; for a stored state, none |
| the end of an untyped path | the constant behind `Path.untyped` | **new** `read`, the Schema-free read |
| a rewrite policy | `RewritePolicy.trusted`, `RewritePolicy.verified` | its members |
| a held field's rule | `Rec.make`, the write plan, the decoders | `hold` |

**The foreign call sits on the implementation, not on the operation.** The first version put it on the operation. The prototype showed that a page which only defines an operation then goes 9.3k over its ceiling. It is also the better boundary: an operation stays data and guards, and the only thing that can run is an entry of a table MetaKit made.

### 2. How a part is known to be made

One leaf module, `made.ts` (being written with row 304's term commit), holds a private map from an object to its kind. `made(kind, value)` records it, and `madeAs(value)` gives the kind or nothing. No entry of the package exports either. The map's methods are captured when the module loads, so a page that replaces `WeakMap.prototype.get` later changes nothing.

Rules for a constructor that calls `made`:

- It records an object it built itself from own data properties, never one the caller passed. A getter survives `Object.freeze`, so a caller's object could still run code.
- It freezes every level MetaKit owns: an operator's `properties`, a descriptor's `args`, `checkArgs`, each guard and `definition`, an implementation and its entry. `verified` copies its evidence.
- A `Map` cannot be frozen, so the table's list of entries leaves the table (`IMPLEMENTATIONS_META`) for a private map.

What follows:

- A copy of a part, a cast, a value from `JSON.parse` and a proxy over a part are not in the map, and are refused.
- A part in the wrong place has the wrong kind, and is refused.
- A part from a second copy of the package is refused. The message says what to do: "… is not one this copy of MetaKit built; install one version of @doeixd/metakit and load every entry from one build". MetaKit becomes a peer dependency of our packages first, so that our own installs hold one copy.

### 3. Which marks may stay registered symbols

A mark is a symbol key on a value. `Symbol.for(name)` gives every copy of the package the same symbol, which is why several marks use it. It also gives it to data: Effect's JSON codec turns the text `Symbol(name)` back into `Symbol.for(name)`, as a key and as a value. The rule, agreed with row 304's lane:

1. A mark is registered only if code that does not import this copy must read it.
2. A registered mark that stays may only name a value in a refusal or a tool's output. It never decides how a value is read, which checks run or which function runs.
3. Where a function on the value is run, or a check is skipped because of it, `made.ts` must hold the value.

**Who can bring a wrong value.** *Data*: decoded from outside, it can carry a registered symbol but no function and no unregistered symbol. *Code in the page*: it can build any object. Rule 2 stops data. Rule 3 stops code, by accident or on purpose, at the cost of a lookup.

Five places run a function off a value that only a registered mark or nothing vouches for. Each needs a function on the value, so data reaches none of them.

| Place | Read at | Answer |
| --- | --- | --- |
| a held field's rule (`Rec.keyedHold`) | `writeHoldRun.ts:141`, called at `ops/rec.ts:98` | a made part |
| a held list's methods | `pathStore.ts:80`, `rowsOf` and the list operators | a made part (row 304's lane) |
| a fold (`Fold.built`), and `ownFold`, which `./build` exports | `nodeTree.ts:290`, `build.ts:85` | a made part; `ownFold` leaves `./build`, since `machineEachFold.ts` is its one caller outside tests |
| an implementation written by hand | `operationImplementations.ts:241` | `implementations` takes only made implementations, `requires` included |
| a set's `read` and `write` on a path node | `ops/partial.ts:512`, `path.ts:346` and `:401` | row 304's commit F deletes the field; until then it is copied only from a path MetaKit made |

`Absent`, the mark that deletes a key, was a registered symbol that data could spell. It is fixed on its own.

### 4. A forged part has no key and no fingerprint

`Node.key` and the artifact codec see an operator's id and not its functions. A copy of an operator would share the real one's key, equality and hash, and would come back from an artifact as the real one. A fold already has the rule for this (#746), and it now covers every part: `Node.Call`, `Node.Path`, `Node.Opaque` and `Node.Rows` refuse a part MetaKit did not make where the node is built, `Node.key` throws on one, and the artifact and history codecs refuse it as an unsupported node. Readers check again, since a cast can go round a constructor.

`Conformance.checkOpSoundness` is given an operator with another's `evaluate` by one test (`conformance.test.ts:26`). Once every reader refuses it in the same words, the check would find agreement and pass. So it refuses an operator MetaKit did not make, by name, and the test keeps its purpose by checking a candidate through an argument of its own, as `propertyChecks.ts` does for claims.

### 5. A path names a place, or reads one

Today `Path.of<State>()` and `Path.make(segments)` take no Schema, and can still be read. The read then guesses: it opens anything shaped like an `Option`. That guess has cost us #927 and row 303. The prototype showed its price too: put on `Path.of`, the Schema-free read takes the `path` page 8.3k over; on `Path.make`, it costs the `machine` page 3.9k. Most uses only name a place.

So there are two types:

| | Built with | Can be read |
| --- | --- | --- |
| `Path.Path<Env, A>`, a term | `Path.forSchema` (`Path.from`), `Path.forEnv`, `Path.make(segments, ast)`, `Path.untyped<Env>()` | yes |
| `Path.Place<Env, A>`, a name | `Path.of<Env>()`, `Path.place(segments)` | no |

A path is accepted wherever a place is: `Transition.lift`, `Machine.lift`, `rowPrefix`, the graph's `modelPath` and `rowPath`, `Path.format`. A place is not accepted where a term is read. The error is on that argument and names the fix (probed with the package's own operators):

```
Num.add(Path.of<State>().n, 1)
        ~~~~~~~~~~~~~~~~~~ Type 'Place<State, number>' is not assignable to type 'Path<State, number>'.
          … Type '{ readonly 'only names a place: to read it, build it with Path.forSchema(schema),
          or with Path.untyped() where no Schema describes it': never }' is missing …
```

`Opt.isSome` and `Opt.isNone` take any value, so a place slips through them as a literal. Their parameter is narrowed so that it does not; probed, with a union of paths still inferred. A place that gets past the types is refused by name where the term is built.

**The common cases stay as short:**

| Case | Before | After |
| --- | --- | --- |
| a machine's transition | `apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))]` | the same: these paths come from Schemas |
| a rule over a Struct | `Ord.gt(Path.from(Account).balance, 0)` | the same |
| a quick term over a plain type | `Num.add(Path.of<State>().n, 1)` | `Num.add(Path.untyped<State>().n, 1)` |
| lifting a transition | `Transition.lift(Path.of<App>().account, Withdraw)` | the same: `lift` needs the place, and reads through the child's own Schema |
| placing a machine (designed, not built) | `Machine.place(Counter)` | the same: `state` is built from `Counter`'s Schema |

**What the callers become.** `Path.of` is on 59 lines of MetaKit's tests, 5 of its source and 1 of `foldkit-remote-drizzle`. No example, README, guide or skill page uses it. Of the 59:

| Lines | What they do | Become |
| --- | --- | --- |
| 17 | name a place: 15 lift, 2 give `rowPrefix` | unchanged |
| 2 | annotate the result in a type test | the type becomes `Path.Place` |
| 7 | comments and test titles | reworded where they are no longer true |
| 33 | build a term with no Schema, each to test that case | `Path.untyped` |

Of the six source lines, five name SQL's row and are unchanged; the sixth is a comment. `Path.make` with no Schema is used by the graph, `foldkit-surface`, `foldkit-remote` and `packages/successor` to name places (`Path.place`), and by about 20 test lines to read (`Path.untyped`).

**A property the Schema does not declare** is refused where it is read, and still names a place. No Schema below a described place is a case a caller asks for by composing: `Path.compose($.meta, Path.untyped<Meta>().colour)`. The words: `"row.colour" is not declared by the Schema this path was made from; declare it, or read it with Path.untyped`.

**First, the declared places that look undeclared must be described.** A probe of HEAD: these reads are allowed by the types and declared by the Schema, and still carry no Schema, so the refusal would take them too.

| Read | On HEAD | Must become |
| --- | --- | --- |
| a record's key, `$.prices.apple` | no Schema | the record's value Schema, optional |
| a list's position, `$.rows[0].id` | no Schema | the element's Schema, optional |
| a key of a struct with a rest | no Schema | the rest's value Schema, optional |
| a field only some variants declare | no Schema | that field's Schema, or the union of the variants' Schemas for it, optional |
| below `Schema.Unknown` or `Schema.Any`; an undeclared name; a list's `length` | no Schema | refused by name |

**The rule for the first four.** Each is read as an optional field of the type it declares, so it reads as null when it is not there: no such key, a position past the end, or a value that is another variant. Only the read is optional. A write takes the place's own type, so writing null there is refused and never deletes the key, and a field of one variant is still refused where the value holds another (`variantWrite.ts`). An `Option` in one variant reads null both when it is none and when the value is another variant, as every form of absence does (`docs/semantics.md`, "No value").

`PathSchema.field` answers all four, in place of the two functions that read a struct's fields and a union's shared ones, so there is still one walk. It stays with `Path.forSchema`: a page whose paths come from `Path.make` holds none of it. A field name of the path's own (`pipe`, `toString`) and the check for an index by an expression (#727) ask for a field declared by name, or a record would answer to any.

Tried on a copy of the source with a record of integers, a record of `Option`s, a list, a union and a struct with a rest, each with the place there and not there:

| Reader | Before and after |
| --- | --- |
| evaluation | the same |
| the judge | the same, but one better: whether `$.rows[0]` is null was unknown for a list that has it, and is now decided |
| a step's write | the same, refusals and their words included |
| the prover | the same: it does not prove such a place is there |
| SQL | more is translated. A comparison with a record's key, a variant's field or a list's position was refused for want of a Schema, and now lowers with the declared type, null where it is absent |

**The SQL row is read, not run**: no database has answered it, and MetaKit's own tests have not been run on the copy. Before the build lands, each kind is run in SQLite and Postgres against evaluation, with the place there, not there, null and in another variant, under `not` and `or` too; and the four kinds join the fixtures the agreement check draws from.

### 6. How a path says it is read

`PathNode.forms` is optional today, and leaving it out means "read with no Schema". One required field replaces it:

```ts
type DeclaredRead = 'option' | 'value' | 'exact'
type HeldRead = DeclaredRead | 'storage'
type ReadEnd =
  | { _tag: 'Form'; form: DeclaredRead }     // F of row 304 replaces this by the Schema's read plan
  | { _tag: 'Untyped'; read: SchemaFreeRead } // a made part
  | { _tag: 'Place' }                         // named, never read
interface PathNode { …; readonly read: { readonly way: ReadonlyArray<HeldRead>; readonly end: ReadEnd } }
```

- `way` has one form for each position before the end. `'storage'` there needs no reader: a step through it opens an `Option` or a set by its shape, as now.
- `Place` is a variant and not a missing reader, because checkers use such nodes. The prover, the abstract interpreter and SQL build about 60 paths with no Schema (`ast: Option.none()`) as names in goals and keys. Those that are evaluated (`aggregatesRun.ts:61`, `foldChecks.ts:72`, `keptFolds.ts:81` and others) must say `Untyped` or carry a Schema. The build sorts all of them, and `Node.Path` does not compile without the field.
- `Schema.Unknown` stays a declared form. It refuses an Effect `Option`, where an untyped read opens one, so the two cannot be one plan. A plan that needs a deep walk brings it as a made part, as `Untyped` does.
- 109 calls build a `Node.Path` in `src`, and 23 lines in `foldkit-entity`, `foldkit-guard`, `foldkit-remote` and `foldkit-remote-drizzle` build a path or an opaque node.

**On the wire** the bytes do not change:

| `read` | `forms` on the wire |
| --- | --- |
| a `Form` end | `[...way, form]` |
| an `Untyped` end, every step `'storage'` | left out |
| an `Untyped` end below a described place | `[...way, 'storage']` |
| a `Place` end | not encodable: refused by name |

Reading them back: the artifact decoder gives `Untyped` only under `allowUntypedReads: true`, as now, and refuses otherwise. **`Interpreter.load` refuses such a path by name** and holds no Schema-free read. It has no option for it: a page that must read what no Schema describes decodes an artifact instead.

**One answer changes.** A read that goes on past what the Schema declares keeps the declared forms of its way today, and its end is then treated as declared too. A class instance comes through as stored, where a path with no Schema refuses it. After this, such a read is refused by name or, through `Path.untyped`, reads as every untyped path does.

The compiled reader (`compileNode.ts:700`) lowers `'storage'` by opening an `Option` and does not check the rest of the value. It refuses an `Untyped` end by name, as SQL does.

### 7. A table of implementations is a made value

Today the evaluator copies `foreign` before it starts, so that nothing can change it during an evaluation. The copy moves to where the table is made, which reads each entry once and freezes the result. Evaluation then copies nothing.

Three ordinary operations make a table, and each takes and gives made ones:

```ts
Operation.implementations('shop', Operation.implement(Price, sku => prices.get(sku) ?? 0), taxTable)
Operation.override(base, changes)      // an entry of `changes` wins
Operation.restrict(table, [Price])     // only these operations
```

`implementations` accepts tables beside implementations, and refuses an operation bound twice, as now. These are enough for every place in the source that builds a table by hand today, with no exception for any of them:

| Caller | Today | Becomes |
| --- | --- | --- |
| `Interpreter.withAllowlist` | copies the allowed entries | `restrict` |
| a step's own `foreign` over an interpreter's | spreads both | `override` |
| `attestClaims` | copies the table so that a sample cannot change it | the table as given |
| the `reduce` fold, `abstract/replay.ts:430` | `{}` where none is given | the one empty table |
| `foldkit-entity`'s `foreignOf` | a record of `run` functions | keeps the operation `Operation.define` gave it, and calls `implement` and `implementations` |

Making a table costs 0.9 µs for one operation and 3.4 µs for ten on HEAD, before the freezing moves there. `foldkit-entity` makes one for each evaluation, so it must keep them by reading, and the build measures it.

**An implementation can no longer be replaced between two evaluations** by assigning to the table. Make another table. A rewrite policy follows the same rule, and the readers stop copying it.

### 8. Who reads these parts

| Reader | What changes |
| --- | --- |
| `evalNode`, `evaluateWith`, `Expr.evaluate` | ask `madeAs`, then call the part's own reader; import none of the readers above |
| `judge`, `residualize`, `residualJudge`, `leftover`, `partialRows` | the same, through one small module that reads the two options as own properties and checks their kinds |
| the prepared interpreter, the `reduce` fold, kept folds, the checker's replay, claim attestation | run an implementation's `call` |
| the decoders (artifact, history, bundle, `load`) | resolve every name to a made part. No outside value reaches a function: a decoder that finds one refuses |
| the compiled reader, SQL, the prover | never run an operator's functions; ask `madeAs` once, where they take the term |
| printing, `Node.key`, hashes, equality | see the tag; refuse an unmade part (section 4) |

`ops/opaqueView.ts` becomes a `value` in `valuesAndReaders.ts`: it is handed the reader that walks a body, once it stops importing `ops/eval.ts`. `callerView.ts` becomes `shared`: it interprets no term, and `guardExplain.ts` uses it too.

**What a transform does to a part.** Lifting, composing, substituting, residualizing, specialising, rerooting, narrowing by a `Match` and the history's snapshot all build new nodes. The nodes are new and the parts are not: an operator, a fold, an opaque node's `gives` and a path's untyped end are carried by identity, never copied, spread or rebuilt, so the record still holds them. A node is built only through the `Node` constructors, which ask `madeAs`, so a transform that did copy a part fails on the line that did it. A path's `read` is a new object at each join. Only the helpers beside `formsJoined` build one, and they keep the last part's `end`; they gain one for dropping the first position, which three places do by hand today (`machineEachRewrite.ts`, `relationScope.ts`, `prove/patchRows.ts`). A table changes only through the three operations of section 7. The composition table's test runs each transform over a term with every kind of part.

*Seams* (rule 47). **How a value is read:** the kernel stays `heldRead.ts` and `logicalDomain.ts`, and a reader reaches the second through the path. **What a call answers:** `applyForeign`, reached through the implementation. **Refusal of an unmade part:** one function, `unmadePart`, beside `madeAs`. A generated test holds them: a wrong part of each kind, put to every reader in `reader-agreement.test.ts`, is refused by each in one form.

## What it saves

Measured on a prototype, for bytes only; no test was run on it. Bytes over the ceiling, Rolldown / esbuild; negative is under.

| Page | Before | Prototype |
| --- | --- | --- |
| `compare` | 14,502 / 14,659 | −956 / −1,252 |
| `judge` | 21,372 / 20,050 | −2,362 / −4,019 |
| `stepAlone` | 7,866 / 7,772 | −1,145 / −1,454 |
| `step` | 9,059 / 8,065 | 335 / −933 |
| `counter` | 9,079 / 8,078 | 346 / −929 |
| `cart` | 9,002 / 10,594 | 245 / 1,537 |
| `keyedStep` | 10,461 / 11,750 | 1,695 / 2,701 |
| `machine` | 12,265 / 10,871 | 3,548 / 1,873 |
| `load` | 13,075 / 13,483 | 4,345 / 4,581 |
| cold step | 2,924 | 588 |
| `path` | −273 / −310 | −199 / −235 |
| `operation` | −4,992 / −3,689 | −4,894 / −3,583 |

These count a small unrelated helper in `ops/eval.ts`, about 100 a page. They count the described places of section 5, which made `step`, `counter` and `cart` about 150 smaller. They do not count the freezing of section 2 or the checks of section 4 where a node is built. So the design does not bring `step` and `counter` fully under by itself, and the build measures again.

**What it costs at run time.** One lookup for each call, fold, opaque node and untyped read that evaluation meets. It is held to item 66's step-time gates. If it shows, a term is checked once where it is first taken, and remembered.

## Not chosen

- **An option passed at the call** (`evaluate(term, env, { foreignCalls })`). A caller can forget it, each reader needs its own, and two calls can disagree about one term.
- **Marking the reader function and not the part.** A copied part holding a real reader would pass, with false guards and a false null rule.
- **A brand in the type only.** A cast removes it, and row 298 forbids relying on one.
- **Copying the table at the first call that needs it.** The caller's code may run before that.
- **Leaving core operators as they are.** The check would guard the new door and leave the old one open.
- **The Schema-free read on every path with no Schema.** It is what the first version said. Pages that only name places pay for it, and a guess is made where nobody asked for one.

## Breaks

- `Path.of` and a path from bare segments name places and are not terms. `Path.untyped` and `Path.place` are new; `Path.make` requires a Schema.
- A property the Schema does not declare is refused when read.
- `foreign` and `rewritePolicy` take only values MetaKit made. `Operation.override` and `Operation.restrict` are new.
- `Interpreter.load` refuses a path with no Schema.
- `Node.Path` requires `read`, and `Node.Opaque`'s `gives` is a value and not a string.
- `ownFold` leaves `@doeixd/metakit/build`.
- A term from another copy of the package is refused.
- `structuredClone` of an untyped path now throws. A path with a Schema already does, since a Schema holds functions.

The change is large and mostly mechanical, and lands in one commit for every reader (row 302).

## Done when

- A wrong part of each kind, a right part in the wrong place, a part from a second copy and a part changed after it was made are each refused in one form by every reader, or cannot be made.
- One test for each decoder: no decoded value carries a function to evaluation, and a registered symbol in it decides nothing.
- Type tests: a place is refused by each operator family, `Opt.isSome` included, on its argument; the message names `Path.untyped` and `Path.forSchema`.
- Tests written on HEAD first: each read of section 5's second table; a table changed by an opaque body and by an implementation during an evaluation; a class instance read past a declared place.
- No page of the budget test that lacks a custom operation, an opaque body or an untyped path holds their readers, and the module lists say so.
- The wire, `Node.key` and every hash of a term MetaKit made are unchanged, held by their golden files.
- Mutations: `madeAs` always gives the kind asked for; the kind not compared; a part not frozen; a table not frozen; a `Place` end read; `load` accepting an untyped path; `Node.key` of an unmade operator.

## The first review's findings

Each was checked by reading the code at `51338fe5d`. The review's own probes were not run again.

| | Finding | Checked | Answer |
| --- | --- | --- | --- |
| 1 | Five places still run a function nobody checked | true, all five | section 3 |
| 2 | The savings do not hold | true: the first estimates were sums of module sizes | sections 1 and 5, measured above |
| 3 | Freezing is shallow; the map's methods are not captured | the shallow freezing is true; `made.ts` now takes captured methods | section 2 |
| 4 | A copied operator keeps the real one's key and hash | true for `Node.key` and the artifact codec | section 4 |
| 5 | Made tables break five callers in the source | true | section 7 |
| 6 | Readers and builders of `forms` were missed; the compiled reader would differ | true; 109 builders in `src` | section 6 |
| 7 | `checkOpSoundness` would pass a swapped operator | true by reading | section 4 |
| 8 | `callerView.ts` is `shared`, and `ops/opaqueView.ts` is the `value` | true | section 8 |
| 9 | The sentence about `structuredClone` was wrong | taken from the review's probe | "Breaks" |

Its answers to the open questions are taken: an untyped read and `Schema.Unknown` stay apart (section 6), and a wrong part is refused both where a term is built and where it is read (section 4).

## Open questions for the review

1. Is there still a way to run a function MetaKit did not make, or to have a registered symbol in data decide something?
2. Is `Place` right as a variant of a node's read, or should a node that is only a name be another node?
3. Is reading the four kinds of section 5's second table as optional fields right for every reader, beyond the ones tried there?
4. `Interpreter.load` has no way to accept an untyped path. Is refusing it right for a page that loads a term written elsewhere?
