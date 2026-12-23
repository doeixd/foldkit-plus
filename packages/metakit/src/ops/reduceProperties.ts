/**
 * A `reduce` fold's properties, read from its custom operation's claims under
 * the rewrite policy. In `ops/` so a page that maintains a reduce (Remote's
 * maintained values) reaches the claim gate without the whole property table.
 */
import { readerOptions } from '../optionReads.js'
import type { ReaderOptions } from '../expr.js'
import { isAuthentic } from '../made.js'
import * as Node from '../node.js'
import type { FoldProperties } from '../properties.js'
import * as RewritePolicy from './rewritePolicy.js'
import type { ForeignClaimKind } from './rewritePolicy.js'

/**
 * Derive a `reduce` fold's properties from its custom operation's claims.
 * Its identity is the fold's definition (the answer over no element) and is
 * always read. `commutative`, `associative` and `invertible`, which let a
 * reader reorder or invert the fold, are read only where `options.rewritePolicy`
 * applies the operation's claims to the implementation `options.foreign`
 * binds; with no policy the row has none of them.
 */
export const reduceProperties = (op: Node.ForeignOp, options?: ReaderOptions): FoldProperties => {
  const { foreign, rewritePolicy } = readerOptions(options)
  if (!isAuthentic('op', op)) throw Node.unmadeOp(op)
  const claims = op.claims
  if (claims === undefined) return { from: op }
  const applies = (claim: ForeignClaimKind) =>
    RewritePolicy.applies(rewritePolicy, op, claim, foreign)
  return {
    from: op,
    ...(claims.identity !== undefined && claims.identity.side === 'both'
      ? { identity: { value: claims.identity.value } }
      : {}),
    ...(claims.associative !== undefined && applies('commutative') && applies('associative')
      ? {
          commutative: { over: 'all' as const },
          associative: {
            over: 'all' as const,
            unlessRefused: claims.associative !== true,
          },
        }
      : {}),
    ...(applies('invertible') ? { invertible: { over: 'all' as const } } : {}),
  }
}
