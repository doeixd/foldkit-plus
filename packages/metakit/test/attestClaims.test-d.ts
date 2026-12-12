import { Option, Schema } from 'effect'
import { Expr, type Node } from '@doeixd/metakit'
import { attestClaims, sameAnswer, type ClaimResult } from '@doeixd/metakit/build'
// @ts-expect-error the public build entry exposes checks, not the evidence issuer
import { issueForeignEvidence } from '@doeixd/metakit/build'
import * as Operation from '@doeixd/metakit/operation'

const op = Operation.define({
  id: 'attest.types',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: { commutative: true },
})
const table = Operation.implementations(
  'integer add',
  Operation.implement(op, (a, b) => a + b),
)
const { results, evidence } = attestClaims(op.descriptor, table, { commutative: [[1, 2]] })
const outcome: ClaimResult | undefined = results[0]
if (Option.isSome(evidence)) {
  Expr.RewritePolicy.applies(
    Expr.RewritePolicy.verified([evidence.value]),
    op.descriptor,
    'commutative',
    table,
  )
}
if (outcome?._tag === 'Broken') {
  const agrees: boolean = sameAnswer(outcome.actual, outcome.expected)
  void agrees
  // @ts-expect-error broken results carry a counterexample and cannot supply evidence
  Expr.RewritePolicy.verified([outcome.evidence])
}
declare const bare: Node.ForeignOp
// @ts-expect-error attestation needs a descriptor with argument Schemas
attestClaims(bare, table, {})
// @ts-expect-error the evidence type has no public constructor value
new Expr.ForeignRewriteEvidence()
void issueForeignEvidence
