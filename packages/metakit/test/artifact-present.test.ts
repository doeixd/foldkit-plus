/**
 * A record is answered with the plain values it was given, so a decoder that
 * promises `{ n: Int }` must know that the value given for `n` is never null.
 * Below a place that may hold no value, it is never null only in the branch an
 * `If` takes where the place holds one. Each artifact here is the honest one of
 * `Rec.pick`, or that one with its guard moved.
 * `pnpm mutate packages/metakit/test/artifact-present.mutations.ts`.
 */
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { Expr, Path, Rec } from '../src/index.js'

const Row = Schema.Struct({ n: Schema.Int, m: Schema.Int })
const result = Schema.NullOr(Schema.Struct({ n: Schema.Int }))
type Entry = Artifact.PortableArtifact['nodes'][number]
type If = Extract<Entry, { readonly _tag: 'If' }>

const Env = Schema.Struct({
  nullable: Schema.NullOr(Row),
  option: Schema.Option(Row),
  omitted: Schema.optionalKey(Row),
  missing: Schema.optional(Row),
  flag: Schema.Boolean,
})
const env = Path.from(Env)
const picks = {
  NullOr: Rec.pick(env.nullable, row => [row.n]),
  Option: Rec.pick(env.option, row => [row.n]),
  optionalKey: Rec.pick(env.omitted, row => [row.n]),
  optional: Rec.pick(env.missing, row => [row.n]),
}

const decode = (artifact: Artifact.PortableArtifact) =>
  Effect.runPromise(Effect.result(Artifact.decodeForSchema(artifact, { schema: Env, result })))
const unproven = { _tag: 'Failure', failure: { _tag: 'ArtifactDecodeError', phase: 'type' } }

/** The table of `root` in the order an encoder writes one: each entry once, after all it reads. */
const tableOf = (entries: ReadonlyArray<Entry>, root: Entry): ReadonlyArray<Entry> => {
  const out: Array<Entry> = []
  const placed = new Map<string, number>()
  const place = (entry: Entry): number => {
    const child = (index: number) => place(entries[index]!)
    const moved: Entry =
      entry._tag === 'If'
        ? {
            ...entry,
            cond: child(entry.cond),
            then: child(entry.then),
            otherwise: child(entry.otherwise),
          }
        : entry._tag === 'Call'
          ? { ...entry, args: entry.args.map(child) }
          : entry
    const key = JSON.stringify(moved)
    const known = placed.get(key)
    if (known !== undefined) return known
    placed.set(key, out.length)
    return out.push(moved) - 1
  }
  place(root)
  return out
}

/** The artifact of `term`, whose root is an `If`, and the same one with other entries after its own, the last its root. */
const guarded = async (term: Expr.Expr<never, unknown>) => {
  const artifact = await Effect.runPromise(Artifact.encodeExpr(term))
  const root = artifact.nodes.at(-1)
  if (root?._tag !== 'If') throw new Error('expected a guarded record')
  const withRoot = (...added: ReadonlyArray<Entry>) => ({
    ...artifact,
    nodes: tableOf([...artifact.nodes, ...added], added.at(-1)!),
  })
  return { artifact, root, at: artifact.nodes.length, withRoot }
}
const not = (index: number): Entry => ({
  _tag: 'Call',
  op: { _tag: 'Core', id: 'bool.not' },
  args: [index],
})

describe.each(Object.entries(picks))('a record of a field below a place declared %s', (_, pick) => {
  it('is proven in the branch where the place holds a value', async () => {
    const { artifact, root, at, withRoot } = await guarded(pick)
    expect(await decode(artifact)).toMatchObject({ _tag: 'Success' })
    const twice = withRoot(not(root.cond), not(at), { ...root, cond: at + 1 })
    expect(await decode(twice)).toMatchObject({ _tag: 'Success' })
  })

  it('is not proven in the other branch, or under a guard turned round', async () => {
    const { root, at, withRoot } = await guarded(pick)
    const swapped: If = { ...root, then: root.otherwise, otherwise: root.then }
    expect(await decode(withRoot(swapped))).toMatchObject(unproven)
    expect(await decode(withRoot(not(root.cond), { ...root, cond: at }))).toMatchObject(unproven)
  })

  it('is asked again where the same record stands outside its guard', async () => {
    const { artifact, root, at, withRoot } = await guarded(pick)
    const [flag] = (await Effect.runPromise(Artifact.encodeExpr(env.flag))).nodes
    if (flag === undefined) throw new Error('expected a read')
    const whole = artifact.nodes.length - 1
    const under = (then: number, otherwise: number) =>
      withRoot(flag, { _tag: 'If', cond: at, then, otherwise })
    expect(await decode(under(whole, root.otherwise))).toMatchObject({ _tag: 'Success' })
    expect(await decode(under(whole, root.then))).toMatchObject(unproven)
    expect(await decode(under(root.then, whole))).toMatchObject(unproven)
  })
})

it('is not proven by a guard on another place', async () => {
  const { artifact, root, at, withRoot } = await guarded(
    Expr.when(env.flag, { then: picks.NullOr, else: picks.optionalKey }),
  )
  expect(await decode(artifact)).toMatchObject({ _tag: 'Success' })
  const [one, other] = [root.then, root.otherwise].map(index => artifact.nodes[index])
  if (one?._tag !== 'If' || other?._tag !== 'If') throw new Error('expected two guarded records')
  const crossed = withRoot(
    { ...one, then: other.then },
    { ...other, then: one.then },
    { ...root, then: at, otherwise: at + 1 },
  )
  expect(await decode(crossed)).toMatchObject(unproven)
})
