/**
 * The hash of a read. A read's plan always holds how it ends; the wire leaves that
 * out where it wrote nothing before, so a definition written earlier keeps its hash.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { exprHash } from '../src/artifactCanonical.js'
import { transitionFingerprint } from '../src/transitionHash.js'

const Row = Schema.Struct({
  v: Schema.Option(Schema.Int),
  n: Schema.Int,
  tags: Schema.Array(Schema.String),
})
const typed = Path.from(Schema.Struct({ row: Row }))
const free = Path.of<{ readonly row: typeof Row.Type }>()
const whole = Path.root<typeof Row.Type>()
const hashOf = ({ node }: { readonly node: Node.Node }) => Effect.runPromise(exprHash(node))

describe('a definition written before a read held how it ends', () => {
  // Taken from the commit before; a change here gives every kept definition a new identity.
  it.each([
    [
      'a typed record',
      typed.row,
      'sha256:7b7874158c190e4088390a9459e4c49461ca0449b6207867067d00e97ba005d2',
    ],
    [
      'a typed number',
      typed.row.n,
      'sha256:0f1261b7421837afa7723240b0dfbda0bec8a56777505e44f2ec89f6acbe7923',
    ],
    [
      'a typed Option',
      typed.row.v,
      'sha256:68d8fcff964c08c4b4619ab1e32d05b75349bd0a671a286f5efed13e8bb41e84',
    ],
    [
      'a free record',
      free.row,
      'sha256:073a2e59af4508acfb279d67c85b660d8608917c7dd473022c6843f08805f066',
    ],
    [
      'a free number',
      free.row.n,
      'sha256:eae493bfd4b9301612080ef4ba80a2a8cd8f2afcb59da7195765e858981df87d',
    ],
    [
      'a call of a typed read',
      Num.add(typed.row.n, 1),
      'sha256:028fce774a89b4ffd1f0181745afd56be45f17fa3c5e920d45b809257d84b7b2',
    ],
    [
      'a call of a free read',
      Num.add(free.row.n, 1),
      'sha256:51ac59623407f79ade9866890bed5b033ec2a563cf485294b21cdb372a58a040',
    ],
    [
      'a typed read under a free one',
      Expr.lift(free.row, Path.from(Row).v),
      'sha256:a14628a8ce98990bb07b9ac70c829bcbb72d2a8cccc7677fd5e028736cc27cfe',
    ],
  ])('%s keeps its hash', async (_, expr, hash) => {
    expect(await hashOf(expr)).toBe(hash)
  })

  it('a step keeps its hash', async () => {
    const step = Transition.make({
      state: Row,
      input: Schema.Struct({ by: Schema.Int }),
      when: ({ input }) => Ord.gt(input.by, 0),
      apply: ({ state, input }) => [Transition.add(state.n, input.by)],
    })
    expect(await Effect.runPromise(transitionFingerprint(step))).toBe(
      'sha256:0940652916054106297b7f1cdda37cbdd1481795115af29a14106a927cec0dcb',
    )
  })
})

it('a read by a Schema put under the place it describes is the read of that place', async () => {
  expect(() => Expr.lift(typed.row, whole)).toThrow('is read by its Schema')
  const placed = Expr.lift(typed.row, Path.forSchema(Row))
  expect(await hashOf(placed)).toBe(await hashOf(typed.row))
  const env = { row: { v: Option.some(1), n: 1, tags: [] } }
  expect(Expr.evaluate(placed, env)).toEqual(Expr.evaluate(typed.row, env))
})
