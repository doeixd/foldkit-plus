import { Effect, Option, Schema as S } from 'effect'
import { expect, it } from 'vitest'
import { Path, Sets, Arr } from '../src/index.js'
import * as Kept from '../src/kept.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import { ownValue } from '../src/collectionOrigin.js'
import { schemaFingerprint } from '../src/schemaInterface.js'
import { keptFingerprint } from '../src/keptHash.js'

const row = S.Struct({ id: S.Int })
const selector = Key.by((r: { id: Key.SelectedField<'id', number> }) => [r.id] as const)
const good = Arr.keyed(row, selector)
const source = S.Struct({ list: good, set: Sets.of(S.Int) })
const input = S.Struct({ child: source })
const rows = S.Array(input)
const map = Kept.map(input, () => Path.of<typeof input.Type>().child)
const entries = [
  ['a', { child: { list: Keyed.make(good, [{ id: 1 }]), set: new Set([1]) } }] as const,
]
const pipeline = (rec: S.Schema<typeof source.Type>) =>
  Kept.pipe(
    rows,
    map,
    Kept.filter(rec, () => true),
  )
const hash = (rec: S.Schema<typeof source.Type>) => keptFingerprint(pipeline(rec))
const unidentified = {
  reason: 'unidentified',
  detail: expect.stringContaining('a collection without its factory identity'),
}

it('retains the canonical collection interface across documentation and type projection', () => {
  const a = Effect.runSync(hash(source))
  expect(Kept.evaluatePipeline(pipeline(source), entries)._tag).toBe('Value')
  expect(
    Effect.runSync(
      hash(S.Struct({ list: S.toType(good), set: Sets.of(S.Int).annotate({ title: 'named' }) })),
    ),
  ).toEqual(a)
  expect(
    Effect.runSync(
      hash(
        S.Struct({
          list: Arr.keyed(row, selector).annotate({ title: 'named' }),
          set: source.fields.set,
        }),
      ),
    ),
  ).toEqual(a)
})

it('does not give a throwing keyed or raw set receiver a working pipeline identity', () => {
  const hand: typeof selector = { 'Key.by': ast => ({ ...selector['Key.by'](ast) }) }
  const custom = S.Struct({ list: Arr.keyed(row, hand), set: source.fields.set })
  const raw = S.Struct({ list: good, set: S.ReadonlySet(S.Int) })
  for (const [rec, reason] of [
    [custom, /untrusted keyed selector/],
    [raw, /use Sets.of/],
  ] as const) {
    expect(() => Kept.evaluatePipeline(pipeline(rec), entries)).toThrow(reason)
    expect(Effect.runSync(Effect.flip(hash(rec)))).toMatchObject(unidentified)
  }
})

it('declines a set masked as an opaque parser even when both pipelines evaluate', () => {
  const witness = { representation: { id: 'test/set', payload: null } }
  const item = S.Option(S.Int)
  const original = S.Struct({ set: Sets.of(item) })
  const s = S.Struct({ child: original })
  const data = [['a', { child: { set: new Set([Option.some(1)]) } }] as const]
  const projection = Kept.map(s, () => Path.of<typeof s.Type>().child)
  const receiver = (set: typeof original.fields.set) =>
    Kept.pipe(
      S.Array(s),
      projection,
      Kept.filter(S.Struct({ set }), () => true),
    )
  const made = receiver(original.fields.set.annotate(witness))
  const opaque = receiver(S.ReadonlySet(item).annotate(witness))
  expect(Kept.evaluatePipeline(made, data)).toStrictEqual(
    Kept.keptValue([{ set: new Set([Option.some(1)]) }]),
  )
  expect(Kept.evaluatePipeline(opaque, data)).toStrictEqual(Kept.keptValue([{ set: [1] }]))
  expect(Effect.runSync(Effect.flip(keptFingerprint(made)))).toMatchObject(unidentified)
  expect(Effect.runSync(keptFingerprint(opaque))).toMatch(/^sha256:/)
})

it('refuses a key swapped by annotation and keeps the original payload immutable', () => {
  const row = S.Struct({ id: S.Int, n: S.Int })
  const byId = Arr.keyed(row, r => r.id)
  const byN = Arr.keyed(row, r => r.n)
  const representation = byN.ast.annotations?.representation
  if (!representation) throw Error('keyed representation missing')
  const disguised = byId.annotate({ representation })
  expect(Effect.runSync(Effect.flip(schemaFingerprint(disguised)))).toMatchObject(unidentified)
  expect(Effect.runSync(schemaFingerprint(byId))).not.toEqual(
    Effect.runSync(schemaFingerprint(byN)),
  )
  expect(Object.isFrozen(representation)).toBe(true)
  expect(Object.isFrozen(ownValue(representation, 'payload'))).toBe(true)
})

it('refuses a reserved declaration id hidden on the prototype or behind a getter without reading it', () => {
  const forged = 'metakit/keyed'
  let reads = 0
  for (const representation of [
    Object.create({ id: forged }, { payload: { value: null } }),
    {
      get id() {
        reads++
        return forged
      },
      payload: null,
    },
  ]) {
    const schema = S.ReadonlySet(row).annotate({ representation })
    expect(Effect.runSync(Effect.flip(schemaFingerprint(schema)))).toMatchObject({
      reason: 'unidentified',
    })
  }
  expect(reads).toBe(0)
})
it('refuses a raw parser claiming a genuine keyed identity', () => {
  const representation = good.ast.annotations?.representation
  if (!representation) throw Error('missing keyed identity')
  const raw = S.ReadonlySet(row).annotate({ representation })
  expect(Effect.runSync(Effect.flip(schemaFingerprint(S.Struct({ raw, good }))))).toMatchObject(
    unidentified,
  )
})

it('projects the id authenticated at declaration traversal', () => {
  const id = 'test/opaque'
  const rep = new Proxy(
    { id, payload: null },
    {
      get(target, key) {
        return key === 'id' ? 'metakit/keyed' : Reflect.get(target, key)
      },
    },
  )
  const masked = S.ReadonlySet(row).annotate({ representation: rep })
  const explicit = S.ReadonlySet(row).annotate({ representation: { id, payload: null } })
  expect(Effect.runSync(schemaFingerprint(masked))).toEqual(
    Effect.runSync(schemaFingerprint(explicit)),
  )
})
