/**
 * What each core operator says it refuses of an operand (`screens`) is what
 * its own evaluation refuses, over every argument of every operator: text
 * holding a NUL as `unportable`, a NaN as `non-finite`. SQL and the shape
 * queries read `screens` and run no operator, so an operator that says less
 * than it does would answer in SQL where evaluation refuses.
 * `pnpm mutate packages/metakit/test/operator-screens.mutations.ts`
 */
import { describe, expect, it } from 'vitest'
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
