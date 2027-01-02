/**
 * The whole of a value takes no step, so a path composed with it on either side
 * is that path: the same term, whatever the place holds.
 *
 * `pnpm mutate packages/metakit/test/path-identity.mutations.ts`.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Path } from '../src/index.js'

const Struct = Schema.Struct({ n: Schema.Int, u: Schema.Unknown })
const held = {
  struct: { n: 1, u: Option.some(2), extra: 3 },
  record: { a: Option.some(1) },
  list: [Option.some(1), Option.none()],
  unknown: { a: Option.some(1) },
  option: Option.some(1),
  scalar: 1,
}
const Env = Schema.Struct({
  struct: Struct,
  record: Schema.Record(Schema.String, Schema.Option(Schema.Int)),
  list: Schema.Array(Schema.Option(Schema.Int)),
  unknown: Schema.Unknown,
  option: Schema.Option(Schema.Int),
  scalar: Schema.Int,
})
type Env = typeof Env.Type
const typed = Path.from(Env)
const free = Path.of<Env>()
const places: ReadonlyArray<readonly [string, Path.Path<Env, unknown>]> = [
  ['a struct', typed.struct],
  ['a record', typed.record],
  ['a list', typed.list],
  ['a value nothing describes', typed.unknown],
  ['an Option', typed.option],
  ['a scalar', typed.scalar],
  ['a struct, untyped', free.struct],
  ['a record, untyped', free.record],
  ['a list, untyped', free.list],
  ['a value, untyped', free.unknown],
]

describe.each(places)('%s', (_, place) => {
  it.each([
    ['before', () => Path.compose(Path.root<Env>(), place)],
    ['after', () => Path.compose(place, Path.root<unknown>())],
  ] as const)('is itself with a root %s it', (_side, composed) => {
    expect(Node.sameTerm(Path.nodeOf(composed()), Path.nodeOf(place))).toBe(true)
    expect(Expr.evaluate(composed(), held)).toEqual(Expr.evaluate(place, held))
  })
})
