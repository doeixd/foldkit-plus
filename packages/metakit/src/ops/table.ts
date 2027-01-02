/**
 * Closed lookup table of every core operator descriptor (`CoreOpId -> Node.Op`).
 * Arities are in `arity.ts`.
 *
 * Read by `@doeixd/metakit/conformance` and `@doeixd/metakit/artifact` so adding a primitive
 * to `Node.CoreOpId` fails to compile until its descriptor is here.
 */
import type * as Node from '../node.js'
import * as Arr from './arr.js'
import * as ArrAt from './arrAt.js'
import * as ArrIndex from './arrIndex.js'
import * as Bool from './bool.js'
import * as Eq from './eq.js'
import * as MulScaled from './mulScaled.js'
import * as Opt from './optOps.js'
import * as Num from './num.js'
import * as Ord from './ord.js'
import * as Rec from './rec.js'
import * as RecGet from './recGet.js'
import * as Sets from './set.js'
import * as Str from './str.js'
import * as Time from './time.js'
import { asOp } from './valueAs.js'

/** Every primitive's descriptor: a new `CoreOpId` fails to compile until its operator is here. */
export const coreOps: { readonly [Id in Node.CoreOpId]: Node.Op<Id> } = {
  'bool.and': Bool.andOp,
  'bool.or': Bool.orOp,
  'bool.not': Bool.notOp,
  'eq.is': Eq.isOp,
  'eq.in': Eq.inOp,
  'eq.equals': Eq.equalsOp,
  'eq.among': Eq.amongOp,
  'null.isNull': Opt.isNullOp,
  'null.coalesce': Opt.coalesceOp,
  'str.lowerAscii': Str.lowerAsciiOp,
  'str.upperAscii': Str.upperAsciiOp,
  'str.trim': Str.trimOp,
  'str.concat': Str.concatOp,
  'str.lt': Str.ltOp,
  'str.lte': Str.lteOp,
  'str.gt': Str.gtOp,
  'str.gte': Str.gteOp,
  'ord.lt': Ord.ltOp,
  'ord.lte': Ord.lteOp,
  'ord.gt': Ord.gtOp,
  'ord.gte': Ord.gteOp,
  'num.add': Num.addOp,
  'num.sub': Num.subOp,
  'num.mul': Num.mulOp,
  'num.neg': Num.negOp,
  'num.mulScaled': MulScaled.mulScaledOp,
  'num.div': Num.divOp,
  'num.rem': Num.remOp,
  'time.addDays': Time.addDaysOp,
  'time.addMonths': Time.addMonthsOp,
  'time.daysBetween': Time.daysBetweenOp,
  'time.startOfMonth': Time.startOfMonthOp,
  'time.overlaps': Time.overlapsOp,
  'str.len': Str.lenOp,
  'str.startsWith': Str.startsWithOp,
  'str.endsWith': Str.endsWithOp,
  'str.contains': Str.containsOp,
  'arr.count': Arr.countOp,
  'arr.isEmpty': Arr.isEmptyOp,
  'arr.has': Arr.hasOp,
  'arr.append': Arr.appendOp,
  'arr.include': Arr.includeOp,
  'arr.exclude': Arr.excludeOp,
  'arr.move': Arr.moveOp,
  'arr.at': ArrAt.atOp,
  'arr.with': ArrIndex.withOp,
  'set.union': Sets.unionOp,
  'set.intersect': Sets.intersectOp,
  'set.difference': Sets.differenceOp,
  'rec.make': Rec.makeOp,
  'rec.get': RecGet.getOp,
  'value.as': asOp,
}

/** True when `id` names a closed-set core operator. */
export const isCoreOpId = (id: string): id is Node.CoreOpId => Object.hasOwn(coreOps, id)
