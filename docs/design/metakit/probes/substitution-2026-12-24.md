# Substitution and storage in Step 3E, 2026-12-24

This review of [the equality design](../../metakit-equality-congruence-DESIGN.md) leaves adoption open. Keep the new read, write and constructor code reachable only from tests until the joint switch in F.

## 1. Qualify row 319 A

Keep the program, declarations and reader fixed. Swap one value in state, input or supplied data. Both complete environments must be admitted and covered. Both reads at that place must succeed and give equal logical values under the same declaration. Every storage-sensitive check reached by the program must respect that equivalence, including parameter, destination, owner and post-state checks. Establish that property independently of the outcome. An arbitrary Effect filter carries no such guarantee.

Under those conditions require equal term answers, matching refusals or successful steps with equal emitted values and equal reads of the next state. Exclude observations of raw storage and opaque code that can inspect it. Test stored identity separately.

Two covered starts differ only in signed zero. Both read as zero. Writing a Boolean from false to true enables a check requiring zero. Numeric equality accepts both and each step emits zero. A check requiring positive zero by `Object.is` rejects only the negative start as `Invalid` at the root. The two controls in `packages/metakit/test/storage-congruence.test.ts` check both the scalar read and the owner check in `writtenStage.ts`.

## 2. Require evidence for storage reuse

A matching plan alone cannot authorize reuse. In both step implementations a record self-copy replaces a lone surrogate with U+FFFD, preserves an untouched sibling's text and returns the same state on repetition. A filter admitting only the original text refuses the write. After a priming step, one `Arr.keep` written to two destinations preserved both surviving row identities in the source and normalized both rows in the copy. A whole-list self-copy normalized the changed row.

Carry origin and plan together in a private reading. Distinguish a row retained in place from a value read whole. Reuse only when the destination hold preserves storage. Test moves and patches against the original row using `placeBefore.ts`, `writeHolds.ts` and `loweredHold.ts`.

## 3. Derive one complete plan

`writeHoldsOf.ts` can omit fields needing no conversion. Its union plans alone cannot establish which members admit a value. Coordinate with row 305 Build 2. Derive one closed plan from receiver declarations using `resolvePlace`, whole checks and class reconstruction. Share admission with `covers`. Snapshot caller data once, recognize readings by private identity and keep executable checks off the wire.

## 4. Gate the three independent changes

Use one `sameTerm` over the key and complete read evidence for Effect equality and rewrites. Hold foreign arguments before `ops/foreignCall.ts` checks them, including reductions. Keep the next stage's typed row declaration even for constant expressions in `keptMakeFolds.ts`. Apply its hold in fresh and incremental `keptOperators.ts` paths.

## 5. Prove that substitution tests detect today's disagreement

A union of boxes stores either an Effect Option or an ordinary Some record in field `a`. Both boxes pass admission and coverage. With payload 1, the equality kernel calls the boxes equal. Comparing `Rec.get` of that field to 1 gives true and false in evaluation, residual evaluation and the prepared interpreter. A step writes and emits those different flags. Compilation declines `rec.get`. Keep this pair even when the new oracle distinguishes their logical values. Require equality and projection to agree.

Extend `test/support/logicalOracle.ts` and `smallEquality.ts` across the design's E reader table, including redaction below Option, history and journal emits, SQL and prover limits. Count changed-form swaps per reader, record unsupported cases separately and kill a mutation for each reader left behind.
