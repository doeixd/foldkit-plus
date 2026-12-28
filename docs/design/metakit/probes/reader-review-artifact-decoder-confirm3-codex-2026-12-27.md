# An artifact decoded as Boolean can return null

**Keep the review open. One High.** Codex, 2026-12-27, `6e04d4a797951defa5313e92c5af75e86502738a`. The [previous review](./reader-review-artifact-decoder-confirm2-codex-2026-12-21.md) found that list operations could produce absence without a nullable operand. After `2945778e1`, the named list cases pass. The same class remains in arithmetic, membership and projection.

## High — Both expression decoders accept an impossible result contract

I ran this case through the public encoder, JSON and decoder in a temporary Vitest file. Evaluation returned `Success(null)` where the receiver required `Schema.Boolean`.

```ts
import { Eq, Expr } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { Effect, Schema } from 'effect'
import { it } from 'vitest'

it('confirm3 minimal', async () => {
  const env = { row: Schema.Struct({ d: Schema.Int }) }
  const term = Expr.in(env, ({ row }) => Eq.among(row.d, [2, null]))
  const wire = JSON.parse(JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(term))))
  const decoded = await Effect.runPromise(Artifact.decodeExpr(wire, { env, result: Schema.Boolean }))
  console.log(Expr.evalResult(decoded, { row: { d: 0 } }))
})
```

The candidate list is present. Its null element makes an unsuccessful search return null. The sender's expression type accounts for that possibility (`src/ops/eq.ts:196–206`). The decoder loses it.

I tested each row twice, with `Expr.in` and `decodeExpr` over slices, then `Path.from` and `decodeForSchema` over a struct. Both decoders accepted every requested result below. Each decoded term agreed with the original on both inputs. The first result violates the requested Schema in all ten cases.

| Expression over row r | Result requested | d = 0, x = null | d = 2, x = 5 |
| --- | --- | --- | --- |
| `Eq.among(r.d, [2, null])` | Boolean | null | true |
| `Num.div(7, r.d, { rounding: 'floor', onZero: 'null' })` | Number | null | 3 |
| `Num.rem(7, r.d, { onZero: 'null' })` | Int | null | 1 |
| `Num.add` of that remainder and 1 | Number | null | 2 |
| `Num.add(Rec.get(r, f => f.x), 1)` | Number | null | 6 |

Here `x` has Schema `NullOr(Int)`. With a nullable result all five terms decoded and met their contracts. With the default zero policy, remainder gave an ill-typed refusal and 1. With `Opt.getOrElse` around the nullable remainder, the answers were 9 and 1. Both controls satisfied `Int` on every success.

## Where the proof loses the operator's rule

The [inventory](../../../../packages/metakit/docs/inventory.md) calls for a term that means what was sent and a check of the receiver's claims. Agreement of evaluations alone misses this defect. The [seams](../../../../packages/metakit/docs/seams.md) here are absence, path read forms and what the result Schema admits.

- Both expression decoders ask `fitsResult` with the receiver's reads (`src/artifactDecode.ts:631`). Its kind check depends on `makeMayBeNull` (`artifactResult.ts:148,311`). That walk defaults to asking whether any operand may be null (`artifactResultChecks.ts:110–141`). A zero divisor, a null element and an absent field all escape that test.
- The operators already declare these rules in `ops/divRem.ts:112,132`, `ops/eq.ts:119` and `ops/recGet.ts:35`. The shared walk `ops/mayGive.ts` reads them. I ran `mayGiveNull` with `placeOfAst(path.ast)` on the original terms. It returned true for every failing row and false for both controls. Other consumers include `ops/passedOn.ts` and `ops/compared.ts`.
- A repair should use that walk with the **receiver's** place information. A control showed why. With a required integer under a nullable parent, consulting only the leaf AST gave false for possible null. Both decoders correctly refused `Int` there. Preserve that outcome and the receiver's checks on list elements and wrappers.

Add the five rows to the result agreement tests. For each successful evaluation, include null in the check against the result contract. The helper in `test/artifact-round-trip.test.ts` currently skips null. Check each operator's declared null rule, including nested calls, before repeating the review.

## Other results

- **R2.1 and R2.2.** Both decoders refused `Int` at phase `type` for a mixed nullable path, its nullable-ancestor counterpart, index 0 and maximum on an array. With `NullOr(Int)` each gave null on the first input and respectively 5, 6, 3 and 3 on the second. Lists were empty and [3]. The existing cases covered find, the, minimum and coalescing.
- **R2.3.** A suspended list check requiring a positive first item when present refused the result of replacing position 0 with −1, even with a nullable target. The original refused the empty list and yielded [−1] on [3]. The existing wrapper regression passed. `provenList` now serves both list and element queries. `listMembers` consults the checks returned by `membersOf`.
- **R2.4.** Source inspection only. `artifactSchema.ts` now checks own data descriptors for record keys and array positions. This functional round-trip review did not execute the separate getter test.
- **[Row 267 H](../decisions/267.md).** I gave a path declared Unknown an undeclared `Option.some(4)` and `Option.none()`. Both decoders accepted the term for Unknown and nullable Unknown. Each evaluation matched the original unsupported refusal, including its details.
- **Bundles.** A `safeIntK3` expression bundle for adding 1 to an integer decoded equal to the original after JSON. The existing definition-hash round trip also passed. The finding concerns the expression decoders' requested result.

## Reproduction

I wrote both probes before running them. The final run used `mirror` from `scripts/rules-tree.mjs` with the commit above as its tree. I ran the following at the mirror root, removed the temporary probe and released the mirror.

```text
pnpm exec vitest run --silent=false packages/metakit/test/decode-confirm3-1227.test.ts packages/metakit/test/soundness-artifact-decoder-review.test.ts packages/metakit/test/artifact-round-trip.test.ts packages/metakit/test/a3-bundle.test.ts -t "confirm3|R2[.][123]:|agrees on generated terms of every shape|carry the definition hash"
```

Four files loaded, seven tests passed and the filter skipped 102. Five were existing tests. The two probes logged the outcomes above. The matrix asserted equality with the original and separately recorded successful values outside the requested result Schema.
