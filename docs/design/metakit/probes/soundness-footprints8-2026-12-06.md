# Soundness review: footprints, eighth (fresh, after fixes) (`packages/metakit`)

- **Date:** 2026-12-06
- **Commit reviewed:** `335c76c19` (after the seventh pass's fix `30b1c9549`, which put the root in the value and the type)
- **Reviewer:** Claude Sonnet 5.5 (the brief was written for Gemini 4 Neon; no source or test file was changed)
- **Probes:** `packages/metakit/.rsound-footprints8/` (`probe-01-roots.ts` to `probe-09-access.ts`, `results-*.txt`; the generators are `gen8.body.txt` and the `p*.txt` parts the probes were assembled from). The harness helpers are the seventh pass's `.rsound-footprints7/common.ts` and `generic.ts`, imported and not changed.
- **The one question:** is there an input on which a claim the code makes is false?
- **Verdict:** **0 Highs in footprints' own claims** (`Graph.disjoint`, `Graph.readsOf`, `Expr.reads`, `Transition.footprint` read and write coverage), **0 Highs in neighbouring code** (replay, `Machine.stepObserved`, `Graph.analyze`, `Machine.each`, `Machine.states`). One **Medium**, reported below so the coordinator can decide whether it blocks item 3: the root of an expression or a path is declared by the caller and checked against nothing, so a wrongly declared root reproduces the seventh pass's wrong `disjoint` through one argument.

---

## Highs in footprints' own claims

None found.

## Highs in neighbouring code

None found.

## Medium (not counted as a High): the root passed to `readsOf` and `access` is a claim the caller makes, and nothing checks it

- **Claim:** "a mixed pair is a type error, and refused with an `Error` where the types were bypassed" (`packages/metakit/src/footprint.ts`, `disjoint`; `docs/design/metakit/workstreams/W12/item-02.md:54`).
- **Counterexample** (`.rsound-footprints8/probe-09-access.ts`, exits as printed):
  - `S` is the `State` of the harness; `T` is `Transition.set(state.n, Num.add(state.n, 1))`.
  - `envExpr = Expr.in({ state: State }, ({ state }) => Num.add(state.n, 0))`, an expression over the environment (its reads are `['state','n']`).
  - `Graph.disjoint(Graph.ofState(Transition.footprint(T)).writes, Graph.readsOf(envExpr, 'state'))` returns **`true`**, and the value of `envExpr` is `1` before the step and `2` after.
  - `Graph.access(Transition.footprint(T).reads, Path.from(State).n, 'env')` returns `Untouched` for a place that is read and written (a path over the state, labelled as environment-rooted).
- **Cause:** `readsOf(expr, root)` and `access(reads, path, root)` take `root` as a plain argument. The expression and the path carry no root of their own (`readsOf` takes `{ node }`; `Path` has no root), so the pair of labels is consistent while the places are not. The code cannot verify it, since a state may have a field named `state`.
- **Why it is not counted:** every input on which the claim fails has a caller who passed a root that is false of their own expression; with the root stated correctly, 0 counterexamples were found in over 3.3 million generated checks below. `Graph.analyze` passes the right root itself (`Root.State` for its `Expr<State, _>` bindings), and so do the in-repository callers (`machinePhaseGraph.ts`, `temporalObligations.ts`).
- **Why it is raised:** it is the same footgun the seventh pass's High removed, moved from the types of two footprints to one argument, and item 3's decider will call `Graph.readsOf(P, root)` for each derived value `P`. If derived values over `Expr.in({ state, input })` are in item 3's scope, a wrong label gives a wrong *disjoint*.
- **Recommended fix:** derive the root from the type of the expression instead of taking it: `readsOf` over an `Expr<Env, _>` whose `Env` is the state's type is rooted at the state, and over one whose `Env` has a `state` slice is rooted at the environment (a conditional type on `Env`), with the argument kept only as an override that must agree. For `access`, take a `Path<Env, _>` and the same rule. Size: two signatures and their callers in `graph.ts`, `machinePhaseGraph.ts`, `temporalObligations.ts` and tests.

---

## What held, and over how many cases

Every probe is seeded and reproducible by seed. Probes 01 and 09 report the Medium above, so they can fail; probes 02 to 08 use oracles that compare real before and after values (this pass did not run a sabotage of its own; the seventh pass ran one on the same oracle shapes).

1. **The new root handling** (probe 01, 68 checks, 0 failures except the mislabel above, which is the Medium). For each of the transitions (`set`, input-only guard, whole-list write, opaque with wrong declared reads, opaque with undeclared reads, nested `Option`/grid writes, every arm of a `Machine.each`, a `Transition.lift`): `Transition.footprint` is rooted `env` on both sides; `ofState` roots both sides at `state`, is idempotent, keeps every `state` write and drops no `state` place, keeps unknown reads unknown, turns a whole-state place into the empty place (which meets everything); a mixed `disjoint`, a mixed `writesOverlapReads` and a mixed `access` each throw at run time; the memo for the same node under both roots keeps the roots apart. A hand-built footprint with one side rooted `env` and the other `state` is converted side by side by `ofState`.
2. **`Graph.readsOf` and `Expr.reads` cover what evaluation reads** (probe 02, a grammar new to this pass). Each term was evaluated on a state and on a generic perturbation of it (a replacement by a donor's value at each place, a removal, an insertion, a reversal, a scalar changed), and wherever the value or the refusal changed, `readsOf` had to meet the changed place with a literal `Key` segment compared against the concrete key (so a wrong "rows k1 and k2 are apart" would fail it), and `Expr.reads` had to meet it. **About 1.76 million perturbation checks** (10 seeds of 250 terms, 6 to 8 states each; over 30,000 of them changed a value), **0 failures**. The grammar: `Arr.at` and `Arr.with` at a dynamic index (`state.n`, `state.m`, `n + 1`), `Arr.has`, `Opt.getOrElse`, `Opt.map`, `Opt.match`, `Opt.filter`, `Rec.pick`, `Rec.merge`, `Rec.get` over `byKey` at a pin, a concat and a derived list, set operations (`union`, `difference`, `count`) over row sets, `Str.contains`, `Str.lowerAscii`, `Str.len`, `For.range` with `Arr.at(l, i)`, nested folds whose inner test reads the outer row and a second list, a conditional choosing between folds over lists chosen by a count, a list derived from `Opt.getOrElse(maybe.rows, derived)`, and grid access at a dynamic index.
3. **`Graph.disjoint` against steps** (probes 03, 04, 05). 1,200 generated transitions in all (guards and writes of the kinds: `set` of a scalar from a fold, `set` of a whole list from `keep`, from `with` at a dynamic index and from a conditional between lists, `patchWhere` and `patch` with row patches that read other lists and rename the key (`id: concat(id, 'x')`, `id: 'k2'`), `removeWhere`, `setAt` and `move` at a dynamic index and key, `insert`, `set` of the pin from a `find`, `patchWhere` over structured keys, two-write steps) against 150 generated terms each, run on 6 to 8 states each. **1,022,400 (transition, term, state) pairs, 450,456 of them answered `disjoint = true`; in every one the term's value (a refusal included) was equal before and after the step. 0 failures.**
4. **Read coverage of a transition** (probes 03, 04, 05). For each step, a half of the generic perturbations were applied to the pre-state at a place no read meets, the step re-run, and the outcome (success or refusal text) and the post-state off the perturbed place compared: **249,458 perturbation checks, 0 failures.**
5. **Write coverage** (probes 03, 04, 05). On every successful step the changed places (a tree diff before and after) met a `must` or `may` write: **6,029 diffs, 0 failures.**
6. **`Machine.stepObserved` and replay** (probe 05). On 1,920 steps the observed outcome (success or refusal) equalled `Transition.step`'s, the observed state equalled it, every observed write met the footprint's writes, and `applyObserved` rebuilt the post-state on **1,179 successful steps**: 0 failures.
7. **`Graph.analyze` and `writesOverlapReads`** (probe 04). 40-transition machines with 150 bindings each, 16 runs: whenever a step changed a binding's value (**30,109 changed values**), the binding was in `affectedBy[tag]`, `writesOverlapReads` was `true` and `disjoint` was `false`: 0 failures.
8. **Where-forms and key renames** (probe 06). 23 `where` forms of `patchWhere`, `removeWhere` and `patch` (a pin, the pin flipped, negated, `or`, `and` with a pin, two contradictory pins, a conditional between pins, a pin in a `true` arm, `gte`, a concat and a state pin, a double negation, `== true`, `== false`, a pin in a `match` on the tag, a pin in an `Opt.match`, a pin in a nested `any`) times 13 row patches (a plain field, a state read, renames to a literal, to the same key, to `trim`, to a conditional, to `concat(id, '')`, to `lowerAscii`, a rename with another field, a nested list) against 56 reads (`byKey` field, whole-row `Eq`, `find`, `any`, a negated count per key for `k1`, `k2`, `k3`, `k9`, `zz`; a count, sums, `at`, a pin read, a nested count, a list equality, `any`), 40 states each: **1,081,755 pairs, 167,920 answered `true`, 0 changed values.**
9. **Structured keys** (probe 07). Where-forms over a `[org, seq]` key (both pins in either order, one part, `or` of two keys, a negated key, a pin on a state read, row equality, `gt`) times 7 row patches (including a rename of one part, of both, of one part to itself and through a conditional), `patch` at a literal key and at `[pick, state.n]`, against 26 reads (`byKey` at five tuple keys, a `find` by both parts in either order, `any`, a per-org sum, a count, `at`): **258,604 pairs, 20,340 answered `true`, 0 changed values.**
10. **`Machine.states` and `Machine.each` under terms over the state union** (probe 08). Two machines (`Inner` of three variants with a `Machine.each` of rows; `Outer` holding `Inner`) with 12 arms, terms over `Path.from(machine.stateSchema)` (variant fields, a fold over `items` and `hist`, a `find` by key, list equality), 150 states each, every arm stepped three times per state: **46,389 pairs, 19,570 answered `true`, 0 changed values.**

Total: about **4.3 million checks** (sweep 02: about 1.76 million; sweeps 03 to 05: 1,022,400 pairs and 249,458 perturbations; sweep 06: 1,081,755; 07: 258,604; 08: 46,389; the small ones above).

## Not covered

- `Related` folds and `Machine.each` placements whose child reads a sibling row through a parent-supplied value: no way to build them from the harness's grammar.
- `Arr.byKey` over a list reached through a path of a union (`Path.from(unionSchema).items`) refuses at build time ("the list has no key declared with Arr.keyed"); this is a limitation, not a wrong answer, and is why probe 08 uses `find` for those lists.
- A custom operation's claimed laws and `Expr.opaque` reads: the declared reads are a trusted bound by design (probe 01 shows a wrongly declared `opaque` is trusted, as documented).
- A transition's footprint with a hand-built `Writes`/`Reads` whose `root` field is absent (a value deserialised from JSON): two absent roots compare equal at run time and pass `refuseMixed`. The types keep such a value from being built; the wire format of a footprint does not exist yet.
- Kept collections: not attacked (they do not touch `footprint.ts` or `footprintWalk.ts`).

## The gate for W12 item 3

Met for footprints' own claims: 0 Highs in `Graph.disjoint`, `Graph.readsOf`, `Expr.reads` and `Transition.footprint`. The one Medium above is a precondition of `readsOf` and `access` that the types do not state; fixing it before item 3's decider is written would close the last route to the seventh pass's wrong answer.
