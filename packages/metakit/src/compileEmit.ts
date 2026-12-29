import { Option } from 'effect'
import * as J from './compileJs.js'
import { lower } from './compileNode.js'
import { fresh, hoist, planJs, refuser, use, useHold, type Scope } from './compileScope.js'
import { printableHoldPlan } from './passes/heldPrinted.js'
import type { EmitDestination } from './transitionDestination.js'
import { destinationOf } from './transitionEmit.js'
import type { EmitSpec } from './transitionShape.js'
import { portableCheck } from './valueCheck.js'

/** A fresh write has no prior value or target path. Refuse it in EmitValues, before any write. */
const placedEmit = (
  at: Scope,
  destination: EmitDestination,
  push: (record: J.Js) => J.Statement,
): ReadonlyArray<J.Statement> => {
  const { unit } = at
  const ast = destination.schema.ast
  const reject = refuser(at, destination.record)
  const check = Option.getOrElse(portableCheck(destination.check), () =>
    reject('an emitted record whose whole check has no plain form'),
  )
  const record = lower(at, destination.record, 'term', Option.some(ast))
  const stored = Option.match(destination.hold, {
    onNone: () => record,
    onSome: ({ plan }) => {
      const printed = printableHoldPlan(plan, reject, [ast])
      return J.invoke(useHold(unit, printed), [record, hoist(unit, 'h', planJs(unit, printed))])
    },
  })
  const placed = fresh(unit, 'placed')
  const result = fresh(unit, 'event')
  return [
    J.constant(placed, stored),
    J.constant(
      result,
      J.invoke(use(unit, 'writtenRoot'), [
        hoist(unit, 'k', J.value(check)),
        J.value(undefined),
        J.name(placed),
        J.list([]),
      ]),
    ),
    J.when(J.not(J.member(J.name(result), 'ok')), [
      J.returns(
        J.invoke(use(unit, 'refused'), [
          J.invoke(use(unit, 'ill'), [
            J.value('emit'),
            J.value('a record of the declared Schema'),
            J.name(placed),
          ]),
        ]),
      ),
    ]),
    push(J.member(J.name(result), 'state')),
  ]
}

export const lowerEmit = (at: Scope, entry: EmitSpec): ReadonlyArray<J.Statement> => {
  const { unit } = at
  const push = (value: J.Js) => J.run(J.invoke(use(unit, 'push'), [J.name('emitted'), value]))
  const destination = destinationOf(entry)
  const body =
    destination === undefined
      ? [
          push(
            J.record([
              ['_tag', J.value(entry.tag)],
              ...entry.fields.map(([field, node]) => [field, lower(at, node)] as const),
            ]),
          ),
        ]
      : placedEmit(at, destination, push)
  return Option.match(entry.when, {
    onNone: () => body,
    onSome: when => [J.when(J.binary('===', lower(at, when), J.value(true)), body)],
  })
}
