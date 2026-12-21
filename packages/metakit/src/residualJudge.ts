/**
 * The reference a judge of a partly known environment is held to
 * (`@doeixd/metakit/conformance`): the value and the verdict read off the expression
 * partial evaluation leaves (`residualizeNode`). `judgeNode` and
 * `settleNode` decide without building that expression; over every node and
 * environment they must answer as these do.
 */
import { Option } from 'effect'
import * as Node from './node.js'
import * as Path from './path.js'
import * as Verdict from './verdict.js'
import type { ForeignImplementations } from './ops/eval.js'
import { EMPTY_FOREIGN, foreignEntry, snapshotForeign } from './readerOptions.js'
import { snapshotPolicy } from './readerPolicy.js'
import { foreignCallsIn, holdsOpaque } from './nodeReads.js'
import { knownVerdict, Settled } from './ops/judge.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import { readsOfNode } from './ops/reads.js'
import { residualizeNode } from './ops/residualize.js'

/** Why a residual that is not a literal is open: an opaque term, then a foreign call no implementation was given for, then what it reads. */
const openVerdict = (
  residual: Node.Node,
  foreign: ForeignImplementations,
): Verdict.Verdict<never> => {
  if (holdsOpaque(residual)) {
    return Verdict.Unknown(
      'residual contains opaque term',
      Option.some({ kind: 'opaque', detail: 'residual contains an opaque function' }),
    )
  }
  const unimplemented = foreignCallsIn(residual).find(
    op => foreignEntry(foreign, Node.foreignName(op)) === undefined,
  )
  if (unimplemented !== undefined) {
    const named = Node.foreignName(unimplemented)
    return Verdict.Unknown(
      `no implementation of ${named}`,
      Option.some({ kind: 'unsupported', detail: named }),
    )
  }
  const missing = Option.match(readsOfNode(residual), {
    onNone: () => 'unknown environment reads',
    onSome: paths => paths.map(Path.format).join(', '),
  })
  return Verdict.Unknown(
    `missing environment: ${missing}`,
    Option.some({ kind: 'missing-env', detail: missing }),
  )
}

/** `settleNode`'s answer, read off the residual. */
export const residualSettled = (
  node: Node.Node,
  partialEnv: unknown,
  foreign: ForeignImplementations = EMPTY_FOREIGN,
  rewritePolicy?: ForeignRewritePolicy,
): Settled => {
  const snapForeign = snapshotForeign(foreign)
  const snapPolicy = snapshotPolicy(rewritePolicy)
  const residual = residualizeNode(node, partialEnv, snapForeign, snapPolicy)
  return Node.$is('Lit')(residual)
    ? Settled.Known({ value: residual.value })
    : Settled.Open({ reads: readsOfNode(residual), verdict: openVerdict(residual, snapForeign) })
}

/** `judgeNode`'s answer, read off the residual. */
export const residualVerdict = (
  node: Node.Node,
  partialEnv: unknown,
  foreign: ForeignImplementations = EMPTY_FOREIGN,
  rewritePolicy?: ForeignRewritePolicy,
): Verdict.Verdict<Node.Refusal> => {
  const snapForeign = snapshotForeign(foreign)
  const snapPolicy = snapshotPolicy(rewritePolicy)
  const residual = residualizeNode(node, partialEnv, snapForeign, snapPolicy)
  if (!Node.$is('Lit')(residual)) return openVerdict(residual, snapForeign)
  return knownVerdict(residual.value)
}
