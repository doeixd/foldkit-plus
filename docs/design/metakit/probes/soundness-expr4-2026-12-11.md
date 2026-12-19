# Soundness pass, expression core, round 4 (fresh, after fixes)

2026-12-11, by Claude (Opus 5.5), at `996d9f2bd`, read-only. A fresh pass after `a72d5d4d5`, `35c0d0e61`, `76a8ee9bb` (HoldPlan routing, `Arr.sum` overflow, -0, `arr.move`, Option ordering), `545082423` (#746, a fold outside the kernel refused by every reader) and `dd8f1a864` (#755, the prover no longer trusts a relation's cardinality). The earlier reports were read only for what they found; no probe of theirs was replayed. One question: is there an input on which a claim the code makes is false? No design or style findings.

Probes are in `packages/metakit/.rsound-expr4/` (uncommitted), each written before it was run with `npx tsx` from `packages/metakit`.

## Highs

### H1. A fold that carries a kernel fold's name but not its reading passes every check, and the readers then disagree

**Claim.** `semantics.md` §4, `Rows`: "The folds are the ten the kernel has (`Node.rowsFolds`), a closed set. A fold named outside it, which only a cast can build, is refused at once where the node is defined (`Node.Rows` throws), and, for a node built around the constructor, by every reader with the one answer of `Node.unknownFold`." So every reader reads the one kernel meaning of each fold.

**Counterexample** (`p03-fold-identity.ts`, `p03b-fold-identity-codec.ts`). The same cast #746 guards against, with a kernel name:

```ts
const Env = Schema.Struct({ xs: Schema.Array(Schema.Int) })
const good = Arr.any(Path.from(Env).xs, each => Eq.is(each, 1))
const forged = { ...anyFold, evaluate: () => true } // id 'any', another reading
const bad = Expr.fromNode(Node.Rows({ ...(good.node as Node.Rows), fold: forged } as any))
```

Over `{ xs: [] }`:

| Reader | Answer |
| --- | --- |
| `Node.Rows` | accepts it |
| `Node.unknownFold` | passes it |
| `Expr.evaluate` | `true` |
| `Expr.judge` | `False` |
| `Expr.residualize` | `false` |
| `encodeExpr` then `decodeForSchema`, evaluated | `false` |
| `Artifact.fingerprint` | equal to the kernel `any`'s |
| `Node.key` | equal to the kernel `any`'s |

Evaluation answers `true` where every other reader answers `false`. Two terms that evaluate differently share one fingerprint and one `Node.key`, so stored evidence and anything else keyed by either is served across them. A round trip through the codec changes the term's answer.

**Cause.** `src/nodeTree.ts:227` (`unknownFold`) checks only `String(rows.fold.id)` against `rowsFolds`. Evaluation then runs the reading the node carries (`src/ops/eval.ts:159`, `rows.fold.evaluate`), as residualize and judge do (`rows.fold.judge`). Meanwhile `Node.key` (`src/nodeKey.ts:132`), the fingerprint, the codec and SQL name the fold by its id alone. An `Opaque` node's key, by contrast, names its function (`opaque#${identityOf(run)}`).

**Fix.** Make `unknownFold` refuse any `Fold` object the kernel did not build. In `ops/folds.ts`, `fold(...)` can mark each fold it makes with a module-private brand: a symbol property, or a `WeakSet` in `nodeTree.ts` that `fold` registers into. Then `unknownFold` checks the brand as well as the id, so `Node.Rows`, every reader and `Node.key` refuse a forged reading with the same `unsupported` answer they give an unknown name. Tree-shaking is kept, because the brand travels with each fold and no reader imports the table. Add a mutation in which the forged fold is accepted.

### H2. `Prove.invariant` proves a goal over related rows that evaluation does not hold of the Schema's own values

**Claim.** Related rows are read the same everywhere: evaluation, residualize, judge and `Prove.invariant` agree on a row's related-rows slot. A `True` from `Prove.invariant(schema, goal)` means the goal evaluates to `true` on every value of the Schema (`semantics.md` §1, "Predicates": a rule holds only where it evaluates to true). Since #755, `test/prove-related-cardinality.test.ts` asserts `True` for `count >= 0` under every cardinality.

**Counterexample** (`p06-related-absent-slot.ts`, `p06c-decoded-slot.ts`, `p06b-related-readers.ts`):

```ts
const Order = Schema.Struct({ id: Schema.String })
const Profile = Schema.Struct({ id: Schema.String, orderId: Schema.String })
const R = Relation.make('Profile.order', Profile, { cardinality }) // 'one' | 'optional' | 'many'
const goal = Ord.gte(Relation.count(Path.from(Order), R), 0)
Prove.invariant(Order, goal) // True, for each cardinality
Expr.evalResult(goal, { id: 'o1' }) // success(null)
```

`{ id: 'o1' }` is a value of `Order` (`Schema.is` accepts it). It is also exactly what decoding gives: `Schema.decodeUnknownSync(Order)(Relation.withRows({ id: 'o1' }, R, rows))` drops the slot, because the slot is a key the Schema does not declare. Evaluation reads a slot the row does not hold as null (`ops/folds.ts:98`, "An absent key reads as null, and so do related rows a row does not hold"). So `count` is null, `count >= 0` is null, and the proved invariant does not hold. The same is true of every goal whose answer is not null-safe. `count = count` (`Eq.is`) is proved and does hold, because `Eq.is(null, null)` is true. `judge` agrees with evaluation here: it answers `Unknown`, since a completion may supply the slot.

**Cause.** `src/prove/lowerRows.ts:22-51` models the related rows as a non-negative integer `total` that always exists. The term is null only where `of` is null (`strict('num', [ofTerm], matching)`). Nothing models a row that holds no slot, so the solver never meets the null that evaluation gives.

**Fix.** Give each related slot a free boolean `held:<of>:<relation>` beside `total`, and make the `count`, `any` and `every` terms null where it is false: `strict` over `ofTerm` and a null-carrying term for the slot. `count >= 0` is then not proved, and `Opt.getOrElse(count, 0) >= 0` is. Alternatively, `Relation.count` can be defined to read an absent slot as 0 rows, with `elementsOf` changed to match. That would be a change of semantics, recorded as a decision row and followed by the evaluator, residualize, judge and SQL. Either way, add the absent slot (and a slot with `whole: false`, which evaluation refuses as `unsupported`) to the `relatedBeyondAssumed` shape that #755's generator draws.

## What held, and over how many cases

- **Generated search** (`p05-generated.ts`). Seeds 20261211, 7, 101, 202, 303 and 404 built 78,519 random terms and checked them on 314,072 (term, environment) cases, with 0 counterexamples. The grammar covers `Num` (add, sub, mul, neg, abs, min, max, clamp, div), `Ord`, `Eq.is`, `equals`, `among` and `in`, `Bool`, `Str`, `Opt`, `If`, `matchOrElse` over a nullable tag, `Sets.has`, `Arr.isEmpty` and `count`, and the folds `any`, `every`, `count`, `sum`, `min`, `max`, `find`, and `keep` under `count`, nested to depth 4 with inner bodies that read outer elements. Lists are a plain list, a nullable list, a list of floats, a list of records, a scalar `Arr.keyed` list, and a `Key.by` tuple-keyed list. Tests on the keyed lists are pinned in each form the index probe reads: a bare `is`, a conjunction, a negation, `if(pin, x, false)`, and per-part and whole-key tuple pins. Environments are Schema-valid and carry the safe-integer ends, -0, NaN, ±Infinity, 2^53, 1e300, NUL, lone surrogates, U+FFFD, astral text, `__proto__` and `constructor` (as text and as keyed-list keys), null, `Option.none`, a missing optional key, a held `undefined`, empty lists and duplicate-free keyed lists. Partial environments drop top-level slices, struct fields and fields of list rows at rates from 0 to 1. Each case checked:
  - (A) residualize over the partial environment, evaluated on the full one, equals evaluation;
  - (B) residualize over the full environment equals evaluation, keeping the held form (`Keyed` against a plain array is told apart);
  - (C) `judge` over the partial environment: `True` only where evaluation is true, `False` only where it is not, and a refusal witness only where evaluation refuses for that reason;
  - (D) `judge` over the full environment: the same, and a refusal from evaluation comes back as `False` with that reason.
- **Not counterexamples, recorded for completeness.** `judge` answered `Unknown` on about 14% of complete boolean cases, and about 13% of complete-environment residuals were not a literal. A `Keyed` list (its Schema is a declaration) and a row with a missing optional key are never "whole" to `lookupPartial`, so neither residualize nor judge evaluates a fold over a keyed list. Evaluation's index probe (`ops/folds.ts`, `probe`) is therefore compared with the full scan only through probes, not through residualize.
- **Structured and scalar pins** (`p01-structured-pin.ts`): 10 cases. A refusing key part, a key part with a lone surrogate, the wrong type, a fraction, NaN or NUL, a missing key beside a refusing conjunct, and `every` over `if(pin, x, false)`. The index probe agreed with the full scan and with residualize in each.
- **Null writes and held forms through a patch** (`p02-patch-holds.ts`): the eight field Schemas of the "No value" table, each written through `Transition.set`, `patchWhere` over a plain list and `patch` over a keyed list (null onto a held value, null onto an absent key, a value): 72 steps. Each writer stored the same thing. A self-write of a `Sets.of` field and an `Option`-of-struct field kept both held forms, kept the row's identity, and kept the list `Keyed`. The table's `refused` entries are the prover's and checker's (`NullWritePolicy`), not a runtime refusal, and the test that reads the table says so.
- **Key's laws** (`p04-key-laws.ts`): 21,000 random pairs over text, Int, boolean, a literal set, a tuple, a struct and a nested struct key, with -0, the safe-integer ends, astral text against U+FFFF, combining marks, `/`, `"`, `\`, U+0001, `__proto__` and `constructor`. For every pair: equivalence agrees with `Eq.is`; order is zero exactly where they are equal, is antisymmetric and follows the declared rule (text by code point); equal keys hash equally; there is one text per key and the segments are injective; the text, JSON and segment encodings each round trip. Each decoder refused `1.0`, `-0`, `01` and padded texts. No counterexample.
- **Edges** (`p07-edges.ts`): 17 cases. A `__proto__` record key from `JSON.parse`, a `constructor` path on `{}`, a sparse list under `count`, `sum`, `find` and `Arr.count`, a set of three `Option`s, `Match` on a wire number or boolean, `Opt.getOrElse` and `Opt.map` beside refusals with partial environments, and -0 through `neg`, `mul`, `find` and `min`. Evaluation and residualize agreed in every case, and no -0 escaped.
- **Related rows** (`p06b-related-readers.ts`): 40 cases, over four goals and ten slot states (no slot, 0 to 3 rows whole, 0 to 2 rows with `whole: false`, a slot without `whole`, a malformed slot). Evaluation, residualize and judge agreed wherever the slot is whole. Where the slot holds some rows (`whole: false`), judge and residualize decide `any` and `every` by monotonicity while evaluation of that same environment refuses as `unsupported`. That is sound against completions, which supply the rest of the rows, so it is not a finding. H2 is the prover's side of the same slot.

## Fixed

- H1 in `f8ad733a9`: the kernel records each fold it builds (`kernelFold` in `nodeTree.ts`, called by `ops/folds.ts` and `Machine.each`'s two folds), and `Node.unknownFold` refuses a fold it did not record, kernel name or not.
- H2 in `83068e591`: `lowerRows` models a row holding no related slot (the fold is null) and a slot evaluation refuses (`whole: false`, or no `{ rows, whole }`), so no goal over a relation's folds is proved `True` of every value of a Schema.
