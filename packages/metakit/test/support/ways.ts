/**
 * The ways a path may reach a field, and every state of each: a struct, each
 * form that may hold nothing, a union one variant of which lacks the field, a
 * tuple, a Suspend, alone and one below another, to each kind of leaf.
 */
import { Option, Schema } from 'effect'
import { Path } from '../../src/index.js'

const LEFT_OUT = Symbol('left out')
export const keyed = (key: string, value: unknown) => (value === LEFT_OUT ? {} : { [key]: value })

/** A holder of one field, `key`, whose Schema is `inner`: its own Schema, and a value of it for each value of the field. */
interface Way {
  readonly key: string
  readonly schema: (inner: Schema.Top) => Schema.Top
  readonly values: (inner: ReadonlyArray<unknown>) => ReadonlyArray<unknown>
}
const Holder = (k: Schema.Top) => Schema.Struct({ k })
const all = (inner: ReadonlyArray<unknown>) => inner.map(value => keyed('k', value))
const tagged = (tag: string) => (value: unknown) => ({ _tag: tag, ...keyed('k', value) })

const ways: Readonly<Record<string, Way>> = {
  struct: { key: 'k', schema: Holder, values: all },
  NullOr: {
    key: 'k',
    schema: inner => Schema.NullOr(Holder(inner)),
    values: inner => [null, ...all(inner)],
  },
  UndefinedOr: {
    key: 'k',
    schema: inner => Schema.UndefinedOr(Holder(inner)),
    values: inner => [undefined, ...all(inner)],
  },
  Option: {
    key: 'k',
    schema: inner => Schema.Option(Holder(inner)),
    values: inner => [Option.none(), ...all(inner).map(Option.some)],
  },
  optional: {
    key: 'k',
    schema: inner => Schema.optional(Holder(inner)),
    values: inner => [LEFT_OUT, undefined, ...all(inner)],
  },
  optionalKey: {
    key: 'k',
    schema: inner => Schema.optionalKey(Holder(inner)),
    values: inner => [LEFT_OUT, ...all(inner)],
  },
  suspend: { key: 'k', schema: inner => Schema.suspend(() => Holder(inner)), values: all },
  'suspend(NullOr)': {
    key: 'k',
    schema: inner => Schema.suspend(() => Schema.NullOr(Holder(inner))),
    values: inner => [null, ...all(inner)],
  },
  'a union one variant of which lacks it': {
    key: 'k',
    schema: inner =>
      Schema.Union([Schema.TaggedStruct('A', { k: inner }), Schema.TaggedStruct('B', {})]),
    values: inner => [{ _tag: 'B' }, ...inner.map(tagged('A'))],
  },
  'a union each variant of which has it': {
    key: 'k',
    schema: inner =>
      Schema.Union([
        Schema.TaggedStruct('A', { k: inner }),
        Schema.TaggedStruct('B', { k: inner }),
      ]),
    values: inner => inner.flatMap(value => [tagged('A')(value), tagged('B')(value)]),
  },
  'a tuple position': {
    key: '0',
    schema: inner => Schema.Tuple([inner]),
    values: inner => inner.map(value => (value === LEFT_OUT ? [] : [value])),
  },
}

type Leaves = Readonly<Record<string, readonly [Schema.Top, ReadonlyArray<unknown>]>>
export const leaves: Leaves = {
  Int: [Schema.Int, [1]],
  'NullOr(Int)': [Schema.NullOr(Schema.Int), [null, 1]],
  'Option(Int)': [Schema.Option(Schema.Int), [Option.none(), Option.some(1)]],
  'optionalKey(Int)': [Schema.optionalKey(Schema.Int), [LEFT_OUT, 1]],
}

const chains = Object.keys(ways).flatMap(outer => [
  [outer],
  ...Object.keys(ways).map(inner => [outer, inner]),
])
export const cellsOf = (at: Leaves) =>
  chains.flatMap(chain =>
    Object.entries(at).map(([leaf, [schema, values]]) => {
      let at = { schema, values, keys: [] as ReadonlyArray<string>, asts: [schema.ast] }
      for (const name of [...chain].reverse()) {
        const way = ways[name]!
        const holder = way.schema(at.schema)
        at = {
          schema: holder,
          values: way.values(at.values),
          keys: [way.key, ...at.keys],
          asts: [holder.ast, ...at.asts],
        }
      }
      return { leaf, chain, name: `${leaf} through ${chain.join(', then ')}`, ...at }
    }),
  )

export const cells = cellsOf(leaves)
export const Leaf = Schema.Struct({ n: Schema.Int })
/** The same ways to a record; a path has no Schema for a field one variant lacks, so `Rec` reads none there. */
export const records = cellsOf({ 'a record': [Leaf, [{ n: 1 }]] }).filter(
  ({ chain }) => !chain.includes('a union one variant of which lacks it'),
)

/** The read of the leaf in the field `x` of `root`, each step a field of the one before, as an accessor or a phase makes it. */
export const readFrom = <Env>(root: Path.Path<Env, unknown>, cell: (typeof cells)[number]) =>
  ['x', ...cell.keys].reduce((path, key, at) => Path.child(path, key, cell.asts[at]!), root)
