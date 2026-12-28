# History codec confirmation, 2026-12-27

Codex reviewed `History.encode`, `History.decode` and `History.schema` at
`2acc5f3cc4122edba17ecef30b0a63ec568d4f37`, after `4957fb6a8`.
**No High or Medium from [round 2](./reader-review-history-confirm2-codex-2026-12-21.md) reproduced.**
One Low remains about the compatibility evidence. This checks functional
agreement with the supplied state and the reference runner. It covers
neither the rest of item 80 nor a full cross-reader review.

## Which answers held?

All 57 tests in three files passed. The [generated test](../../../../packages/metakit/test/history-codec-conformance.test.ts)
ran seed 20261322 over 400 machines plus 40 histories with awkward numbers.
It got 113 histories back and 327 declines. Replay agreed on 678 entries,
including 305 refused entries. The test counted 29 escaped writes.
All 351 invalid starts produced named refusals through `encode` and issues
through the Schema, with zero defects. This supersedes the defect count
in the [inventory](../../../../packages/metakit/docs/inventory.md) at this commit.

The [round 2 tests](../../../../packages/metakit/test/soundness-history-review.test.ts)
ran in the same mirror. Paths below are in `packages/metakit/src`.

| Class | Result |
| --- | --- |
| H1, read once | Expression nodes and nested payloads passed the changing and throwing getter cases. |
| H2, mutable evidence | Date, URL, Map and Set edits left the next certificate read intact. |
| H3, keyed branch correlation | Neither field updates nor deletes could combine two branches. |
| H4, malformed containers | Verification refused non-arrays instead of treating them as empty. |
| M1, raw arrays | Subclasses failed and copying ordinary arrays bypassed their own map. |
| M2, restoration | The wrong key field and a failed rebuild both failed. Both union orders passed. |
| L2, Schema adaptation | Both redaction modules import `withContextAndChecks` from `historyBudget.ts`. |

**Low L1, historical chain evidence.** The finite v1 authored fixture
re-encoded byte for byte. The two recorded segments also retained their link.
But `Round2-L1` builds both segments today and derives the expected digest
from today's encoding. It would miss a coordinated change to that encoding
and its link. A pair of previously recorded texts and their original link
would test that stronger claim. The legacy non-finite test checks decoding
and canonical re-encoding only. These results establish no historical
non-finite link compatibility.

## Where do the readers meet?

- In `historyCodec.ts`, both decoding paths call `decodeTaken`. Both
  encoders call `encodeValue` from `historyEncode.ts`. The probe compares
  the decoded start to the original directly, since two paths sharing a
  mistake could agree with one another.
- The [seam map](../../../../packages/metakit/docs/seams.md) names absence,
  refusal and step order. `historyRedact.ts` uses `absenceOf` and `heldOption`.
  It asks `historyMember.ts` to distinguish union members with the same text.
  `historyEscape.ts` distinguishes a caller's record from a wire marker.
  `historyFlow.ts` and `historyValueCodec.ts` share `matchingKeyedBranches`.
- The inventory's Artifact readers supply `decodeForSchema` and `decodeExpr`
  for invariants and postconditions in `historyCodec.ts`. The reference
  runner in `historyRunner.ts` calls `transitionRun.ts` for a step.
  `historyWire.ts` consumes the step's `Why` and `CheckingStages`.
  The generated replay test checks the outcomes against that runner.
  It does not run the inventory's compiled machine or loaded interpreter.

## What did the 17 fresh cases show?

Every input passed `Schema.is`. Row 267 H's undeclared shapes are still
hand cases here. The machine generator does not count them.

| Cases | Observed result |
| --- | --- |
| extra | Both encoders refused the extra key. |
| some, none, record | Both refused the undeclared Option. The text API gave `HistoryEncodeError`. |
| hidden | `History.schema` refused Unknown at construction with `unguarded-dynamic`. |
| optional | The key stayed present with value undefined after null on the wire. |
| escaped | A record spelling `metakit/Member` came back as data via `metakit/Escape`. |
| text, nested | NUL, a lone surrogate and three non-finites inside Some survived. |
| url, four cases | List elements kept URL versus text in both union orders. |
| date, four cases | Some kept Date versus ISO text with URL as a third arm in both orders. |

The last eight are the new representation mismatch. The objects and their
strings share JSON text. Each wire member index followed the selected arm.
All twelve successful encodings agreed with the Schema and re-encoded
identically. The first run reached the expected Unknown refusal earlier
than the probe assumed. I asserted it at construction, added three Option
cases and an optional key, then reran with explicit expected refusals.

## Reproduce the run

I wrote the probe below before running it. A temporary Node script called
`mirror({ root: process.cwd(), env: process.env, tree: commit + '^{tree}' })`
from `scripts/rules-tree.mjs` with the commit above. It wrote the block as
`packages/metakit/test/confirm3-history-1227.test.ts` in the locked mirror.
It ran this command there with the mirror environment and `MEASURE_SHAPES=1`,
then called `release()` in `finally`. This excludes local edits to History.
Vitest transpiled the temporary probe without a typecheck.

```sh
pnpm exec vitest run --silent=false packages/metakit/test/confirm3-history-1227.test.ts packages/metakit/test/soundness-history-review.test.ts packages/metakit/test/history-codec-conformance.test.ts
```

```ts
import { deepStrictEqual, equal, throws } from 'node:assert/strict'
import { Effect, Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'

const url = new URL('https://example.com/')
const date = new Date(1234)
const record = Schema.Struct({ _id: Schema.String, value: Schema.String })
const cases = [
  ['extra', Schema.Struct({ n: Schema.Int }), { n: 1, spare: 2 }],
  ['some', Schema.Struct({ value: Schema.Int }), Option.some(7)],
  ['none', Schema.Struct({}), Option.none()],
  ['record', Schema.Record(Schema.String, Schema.Int), Option.some(7)],
  ['optional', Schema.Struct({ n: Schema.optional(Schema.Int) }), { n: undefined }],
  ['escaped', record, { _id: 'metakit/Member', value: 'x' }],
  ['text', Schema.Array(Schema.String), ['\u0000', '\ud800']],
  ['nested', Schema.Option(Schema.Array(Schema.Number)), Option.some([NaN, Infinity, -Infinity])],
] as const

it('hidden', () => {
  const state = Schema.Struct({ p: Schema.Unknown })
  equal(Schema.is(state)({ p: Option.some(7) }), true)
  const m = Machine.make({ state, transitions: {} })
  throws(() => History.schema(m), /unguarded-dynamic/)
})
function probe<S extends Schema.Top>(name: string, s: S, p: S['Type']) {
  it(name, async () => {
    const state = Schema.Struct({ p: s })
    equal(Schema.is(state)({ p }), true)
    const m = Machine.make({ state, transitions: {} })
    const h = History.author(m, { p }).done()
    const codec = History.schema(m)
    const encoded = await Effect.runPromise(Effect.result(History.encode(m, h)))
    const direct = Schema.encodeUnknownResult(codec)(h)
    const declined = ['some', 'none', 'record', 'extra'].includes(name)
    equal(Result.isFailure(encoded), declined)
    equal(Result.isFailure(direct), declined)
    if (Result.isFailure(encoded)) {
      equal(encoded.failure._tag, 'HistoryEncodeError')
      console.log(name, encoded.failure._tag, encoded.failure.detail)
      return
    }
    const text = encoded.success
    console.log(name, text)
    equal(JSON.stringify(Result.getOrThrow(direct)), text)
    const back = await Effect.runPromise(History.decode(m, text, { maxBytes: 10000, maxDepth: 64 }))
    const viaSchema = Schema.decodeUnknownSync(codec)(JSON.parse(text))
    deepStrictEqual(back.start, { p })
    deepStrictEqual(viaSchema.start, { p })
    equal(await Effect.runPromise(History.encode(m, back)), text)
  })
}
for (const [name, s, p] of cases) probe(name, s, p)
for (const reverse of [false, true]) {
  const pair = reverse ? Schema.Union([Schema.String, Schema.URL]) : Schema.Union([Schema.URL, Schema.String])
  for (const v of [url, url.href]) probe('url ' + reverse + typeof v, Schema.Array(pair), [v])
  const triple = reverse ? Schema.Union([Schema.String, Schema.Date, Schema.URL]) : Schema.Union([Schema.URL, Schema.Date, Schema.String])
  for (const v of [date, date.toISOString()]) probe('date ' + reverse + typeof v, Schema.Option(triple), Option.some(v))
}
```
