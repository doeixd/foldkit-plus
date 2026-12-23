/**
 * Normalize, the rewrite the standard front holds: a literal of `-0` becomes
 * `0` and one of `undefined` becomes `null`, which is what evaluation reads
 * them as (`valueOf`), so no target canonicalizes a literal itself. Only a
 * literal node's own value changes, never one inside a list or a record,
 * which evaluation gives back as written. A node with nothing to change comes
 * back as the same node. `pass` is the anchor a language author places a
 * rewrite after: `Pipeline.after(Normalize.pass, yours)`.
 */
import * as Node from '../node.js'
import { scalar } from '../nodeTree.js'
import { bottomUp } from './bottomUp.js'
import * as Pass from './pass.js'

/** `node` with each literal of `-0` written `0` and each of `undefined` written `null`. */
export const normalize: (node: Node.Node) => Node.Node = bottomUp(node => {
  if (!Node.$is('Lit')(node)) return node
  if (node.value === undefined) return scalar(null)
  if (Object.is(node.value, -0)) return scalar(0)
  return node
})

/** `normalize` as a rewrite pass: the one pass of `Front.standard`. */
export const pass = Pass.rewrite({ id: 'metakit.normalize', version: 1, rewrite: normalize })
