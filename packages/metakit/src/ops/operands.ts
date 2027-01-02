/** How a call reads its operands before applying the operator. */
import type { Copying } from '../copyWalk.js'
import * as Node from '../node.js'
import { readsMade } from '../pathRead.js'
import { isReading } from '../placeReading.js'
import { comparingFields } from '../plainOption.js'
import { comparesWhole } from '../readOnce.js'

/** Comparisons must see declared symbol fields while each operand is being read. */
export const readOperands = <A>(op: Node.AnyOp, reads: Copying, run: () => A): A =>
  !Node.isForeign(op) && comparesWhole(op.id) ? comparingFields(reads.reads?.shape, run) : run()

// Once a held list has been ruled out, a reading can only give rows by opening
// the collection first. Set members in particular are read before ordering.
export const rowsOpened = (value: unknown, path: Node.PathNode, reads: Copying): boolean =>
  isReading(value) || readsMade(path, reads)
