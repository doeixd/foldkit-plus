/**
 * What each core operator says it refuses of an operand (`screens`) is what
 * its own evaluation refuses, over every argument of every operator: text
 * holding a NUL as `unportable`, a NaN as `non-finite`. SQL and the shape
 * queries read `screens` and run no operator, so an operator that says less
 * than it does would answer in SQL where evaluation refuses.
 * `pnpm mutate packages/metakit/test/operator-screens.mutations.ts`
 */
import { Expr, Opt, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { refusesNaN } from '../src/abstract/values.js'
import { choices } from '../src/conformanceSamples.js'
import * as Node from '../src/node.js'
import { coreOps } from '../src/ops/table.js'

const awkward = [
  { says: 'nul', value: 'a\0b', reason: 'unportable' },
  { says: 'nan', value: Number.NaN, reason: 'non-finite' },
] as const

/** Whether `op` refuses `value` for itself at some argument, beside operands it answers for. */
const refuses = (op: Node.Op, value: unknown, reason: Node.Refusal['reason']): boolean =>
  choices(op)
    .map(chosen => chosen.map(each => each.value))
    .filter(args => !Node.isRefusal(Node.apply(op, args)))
    .some(args =>
      args.some((_, at) => {
        const answer = Node.apply(
          op,
          args.map((arg, index) => (index === at ? value : arg)),
        )
        return Node.isRefusal(answer) && answer.reason === reason
      }),
    )

describe('what an operator says it refuses of an operand', () => {
  it.each(Object.values(coreOps))('$id: as its evaluation does', op => {
    const found = Object.fromEntries(
      awkward.map(({ says, value, reason }) => [says, refuses(op, value, reason)]),
    )
    expect(found).toEqual(op.screens)
  })
})

/** Why the checker needs not ask `notNaN` of an operand an operator refuses a NaN in. */
const askedApart: Readonly<Record<string, ReadonlyArray<string>>> = {
  'its result has to be shown in range, which no NaN is': [
    'num.add',
    'num.sub',
    'num.mul',
    'num.neg',
    'num.mulScaled',
    'num.div',
    'num.rem',
  ],
  'its operands have to be shown to be days or months, which no NaN is': [
    'time.addDays',
    'time.addMonths',
    'time.daysBetween',
    'time.startOfMonth',
    'time.overlaps',
  ],
  'it takes a list, whose rows no fact shows free of a NaN, or a place in one': [
    'arr.has',
    'arr.include',
    'arr.exclude',
    'arr.move',
    'arr.at',
    'arr.with',
    'set.union',
    'set.intersect',
    'set.difference',
  ],
}

describe('what the checker asks of an operand that may be a NaN', () => {
  it('names each operator that refuses one, as asked for it or as asked apart', () => {
    const screened = Object.values(coreOps).filter(op => op.screens.nan)
    const named = [...refusesNaN, ...Object.values(askedApart).flat()]
    expect(named.sort()).toEqual(screened.map(op => op.id).sort())
  })
})

/** A number a state may hold as a NaN, at each argument in turn, beside operands `op` answers for. */
describe('no call that may refuse a NaN is said to have a value', () => {
  const State = Schema.Struct({ n: Schema.Number })
  const step = Transition.make({ state: State, input: Schema.Struct({}), apply: () => [] })
  const place = Path.nodeOf(Path.from(Schema.Struct({ state: State })).state.n)
  it.each(Object.values(coreOps))('$id', op => {
    const lists = choices(op)
      .map(chosen => chosen.map(each => each.value))
      .filter(args => !Node.isRefusal(Node.apply(op, args)))
    let asked = 0
    for (const at of new Set(lists.flatMap(values => [...values.keys()]))) {
      const values = lists
        .filter(each => at < each.length)
        .map(each => each.map((value, index) => (index === at ? Number.NaN : value)))
        .find(each => {
          const answer = Node.apply(op, each)
          return Node.isRefusal(answer) && answer.reason === 'non-finite'
        })
      if (values === undefined) continue
      asked++
      const args = values.map((value, index) => (index === at ? place : Node.Lit({ value })))
      const goal = Opt.isSome(Expr.fromNode(Node.Call({ op, args })))
      expect(Abstract.checkGoal(State, step, { goal })._tag).not.toBe('True')
    }
    expect(asked > 0).toBe(op.screens.nan)
  })
})
