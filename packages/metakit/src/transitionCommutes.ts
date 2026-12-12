/**
 * `commutes` checks whether two transitions give one state, one set of
 * emitted records and one refusal in either order. It reads their
 * footprints and the shapes of their writes.
 *
 * 1. A footprint that may read anything (an opaque term with no declared
 *    reads) is `Unknown`.
 * 2. Paths meet by prefix, `*` matching any one segment.
 * 3. A write of one meeting a read of the other (in its guard, a written
 *    value or an emitted record) is `Unknown`. The reads that belong to a way
 *    of writing on the path it writes (the total `add` adds to; the key, test
 *    and `set` of a list write) are left to point 4.
 * 4. Two writes whose targets meet commute only where `writeProperties`
 *    lists their ways as commuting, on its condition; any other pair is
 *    `Unknown`. A condition read off an operation's claims holds only where
 *    the rewrite policy given applies them.
 * 5. Two `add`s commute only where the total and both amounts are integers
 *    and the checker shows every total either order passes through is in
 *    the safe range.
 * 6. Otherwise `True`.
 *
 * It never answers `False`: only a run finds a counterexample. An `Unknown`
 * carries an obligation of the kind `walk`, a test that runs the pair in
 * both orders.
 */
import { Option } from 'effect'
import * as Node from './node.js'
import type { ReaderOptions } from './expr.js'
import { readsOfNode } from './ops/reads.js'
import * as Path from './path.js'
import { writeProperties } from './properties.js'
import { readingNodes, writtenPaths, type Transition } from './transition.js'
import { Way } from './transitionWay.js'
import * as Verdict from './verdict.js'
import {
  claimed,
  elementFieldsRead,
  fieldsSet,
  holds,
  meetsAny,
  setFieldsRead,
  stateReads,
  steady,
  touches,
  waysOf,
  walk,
  type AnyTransition,
} from './transitionWrites.js'

/**
 * Whether `a` and `b` give one state, one set of emitted records and one
 * refusal in either order. Two `combine`s with one operation commute only
 * where its `commutative` and `associative` claims apply under
 * `options.rewritePolicy`: with no policy no claim applies, and the pair is
 * `Unknown`.
 */
export const commutes = <State, InputA, EmitA, SuppliedA, InputB, EmitB, SuppliedB>(
  a: Transition<State, InputA, EmitA, SuppliedA>,
  b: Transition<State, InputB, EmitB, SuppliedB>,
  options?: ReaderOptions,
): Verdict.Verdict<never> => {
  // cast: the readers take the erased AnyTransition; State, Input and Supplied are invariant in a Transition (schemas and env), so no overlap is found
  const [x, y] = [a as unknown as AnyTransition, b as unknown as AnyTransition]
  for (const transition of [x, y]) {
    if (readingNodes(transition).some(node => Option.isNone(readsOfNode(node)))) {
      return walk('an opaque term may read anything')
    }
  }
  const writesX = waysOf(x)
  const writesY = waysOf(y)
  for (const [reader, readsByWay, writer] of [
    [x, writesX, y],
    [y, writesY, x],
  ] as const) {
    const met = meetsAny(stateReads(reader, readsByWay), writer.writes.flatMap(writtenPaths))
    if (met !== undefined) return walk(`one writes "${Path.format(met)}", which the other reads`)
  }
  for (const wa of writesX) {
    for (const wb of writesY) {
      if (!Path.meets(wa.target, wb.target)) continue
      const [tagA, tagB] = [wa.way._tag, wb.way._tag]
      const condition = writeProperties[tagA].commutes[tagB]
      const same = wa.target.length === wb.target.length
      if (!same || condition === undefined || !holds(condition, x, wa, y, wb, options)) {
        return walk(`a ${tagA} and a ${tagB} of "${Path.format(wa.target)}" do not decide`)
      }
    }
  }
  return Verdict.True()
}

const opaqueIn = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Call: ({ args }) => args.some(opaqueIn),
    If: ({ cond, then, otherwise }) => opaqueIn(cond) || opaqueIn(then) || opaqueIn(otherwise),
    Match: ({ on, cases, otherwise }) =>
      opaqueIn(on) ||
      cases.some(([, branch]) => opaqueIn(branch)) ||
      Option.match(otherwise, { onNone: () => false, onSome: opaqueIn }),
    Opaque: () => true,
    Rows: rows => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)].some(opaqueIn),
  })

/**
 * Whether `transition` run twice in a row, with the same input and supplied
 * values, leaves the state once leaves, decided from its footprint and the
 * ways its writes name, never by running it:
 *
 * 1. An opaque term (ordinary code, or a term that may read anything) is `Unknown`.
 * 2. A transition that emits records emits them twice: `Unknown`.
 * 3. A read of a path it writes (in its guard or a written value) may give
 *    another answer the second time, or refuse it: `Unknown`.
 * 4. Each write's way must list `idempotent` in `writeProperties`, and meet
 *    its condition; an `add` or an `append` does not list it.
 * 5. Otherwise `True`. (A transition never writes a path and one under it,
 *    so no write undoes another.)
 *
 * A `combine` meets point 4 only where its operation's `idempotent` and
 * `associative` claims apply under `options.rewritePolicy`, as in `commutes`.
 *
 * It never answers `False`. A copy delivered later, after other writes, is
 * a question of `commutes` as well; this answers the copy that follows at once.
 */
export const idempotent = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  options?: ReaderOptions,
): Verdict.Verdict<never> => {
  // cast: same erasure as in commutes above
  const x = transition as unknown as AnyTransition
  if (readingNodes(x).some(node => Option.isNone(readsOfNode(node)) || opaqueIn(node))) {
    return walk('an opaque term may do anything')
  }
  if (x.emits.length > 0) return walk('it emits records each time it runs')
  const writes = waysOf(x)
  const met = meetsAny(stateReads(x, writes), x.writes.flatMap(writtenPaths))
  if (met !== undefined) return walk(`it writes "${Path.format(met)}", which it also reads`)
  for (const write of writes) {
    const tag = write.way._tag
    const condition = writeProperties[tag].idempotent
    if (condition === undefined) {
      return walk(`${ofWay(tag)} of "${Path.format(write.target)}" twice is not once`)
    }
    if (condition === 'idempotent-operation') {
      if (
        !Way.$is('combine')(write.way) ||
        !claimed(write.way.op, ['idempotent', 'associative'], options)
      ) {
        return walk(
          `a combine of "${Path.format(write.target)}" with "${Way.$is('combine')(write.way) ? Node.foreignName(write.way.op) : 'unknown'}" twice is not once`,
        )
      }
    }
    if (condition === 'sets-unread') {
      if (touches(setFieldsRead(write), fieldsSet(write))) {
        return walk(
          `${ofWay(tag)} of "${Path.format(write.target)}" sets a field from the field itself`,
        )
      }
      if (touches(elementFieldsRead(write), fieldsSet(write)) && !steady(write)) {
        return walk(
          `${ofWay(tag)} of "${Path.format(write.target)}" writes a field its selection reads, which may refuse on a second run`,
        )
      }
    }
  }
  return Verdict.True()
}

const ofWay = (tag: string): string => (/^[aeiou]/.test(tag) ? `an ${tag}` : `a ${tag}`)
