/**
 * W4 step C2 (decision rows 8 and 97 of the MetaKit plan): a Schema's
 * interface, and the fingerprints that now cover what a definition reads (K16).
 */
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Opt, Path } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { Id, Money, Text } from '../src/domain.js'
import { recompute } from './support/nodeHash.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)
const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
  Effect.runPromise(Effect.flip(effect))

const hashOf = (schema: Schema.Top) => run(Artifact.schemaFingerprint(schema))

const positive = Schema.Number.check(
  Schema.makeFilter((n: number) => (n > 0 ? undefined : 'not positive'), {
    expected: 'a positive number',
  }),
)

describe('Artifact.schemaInterface', () => {
  it('gives two Schemas built apart one interface', async () => {
    const build = () =>
      Schema.Struct({
        id: Id.make('User'),
        name: Text.schema,
        age: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 150 }))),
        kind: Schema.Union([
          Schema.TaggedStruct('A', { x: Schema.Int }),
          Schema.TaggedStruct('B', {}),
        ]),
      })
    expect(await run(Artifact.schemaInterface(build()))).toEqual(
      await run(Artifact.schemaInterface(build())),
    )
    expect(await hashOf(build())).toBe(await hashOf(build()))
  })

  it('leaves out documentation, identifiers and field order', async () => {
    const plain = Schema.Struct({ a: Schema.Int, b: Schema.String })
    const documented = Schema.Struct({
      b: Schema.String.annotate({ identifier: 'Name', examples: ['x'] }),
      a: Schema.Int.annotate({ title: 'Quantity', description: 'How many', expected: 'a count' }),
    }).annotate({ title: 'Row' })
    expect(await hashOf(documented)).toBe(await hashOf(plain))
  })

  it.each([
    [
      'a range',
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
    ],
    ['a literal set', Schema.Literals(['a', 'b']), Schema.Literals(['a', 'c'])],
    [
      'an optional key',
      Schema.Struct({ a: Schema.Int }),
      Schema.Struct({ a: Schema.optionalKey(Schema.Int) }),
    ],
    [
      'a union member',
      Schema.Union([Schema.TaggedStruct('A', {}), Schema.TaggedStruct('B', {})]),
      Schema.Union([Schema.TaggedStruct('A', {}), Schema.TaggedStruct('C', {})]),
    ],
    ["Money's currency", Money.make('USD'), Money.make('EUR')],
    ['Money against a bare integer', Money.make('USD'), Schema.Int],
    ["Text's no-NUL check", Text.schema, Schema.String],
    ["an Id's entity", Id.make('User'), Id.make('Org')],
    ['a nullable value', Schema.NullOr(Schema.Int), Schema.Int],
  ])('changes with %s', async (_, a, b) => {
    expect(await hashOf(a)).not.toBe(await hashOf(b))
  })

  it("reads a transformation's decoded side, which a definition reads", async () => {
    expect(await hashOf(Schema.NumberFromString)).toBe(await hashOf(Schema.Number))
    expect(await hashOf(Schema.Struct({ n: Schema.NumberFromString }))).not.toBe(
      await hashOf(Schema.Struct({ n: Schema.String })),
    )
  })

  it('writes an Expr.refine rule as its artifact, so two rules have two hashes', async () => {
    const atLeast = (n: number) =>
      Schema.Struct({ lo: Schema.Int, hi: Schema.Int }).pipe(
        Expr.refine($ => Opt.isNone($.lo)),
        Expr.refine($ => Opt.isNone(n === 0 ? $.lo : $.hi)),
      )
    expect(await hashOf(atLeast(0))).not.toBe(await hashOf(atLeast(1)))
    expect(await hashOf(atLeast(1))).toBe(await hashOf(atLeast(1)))
  })

  it('hashes a recursive Schema, writing the cycle by distance', async () => {
    interface Tree {
      readonly kids: ReadonlyArray<Tree>
    }
    const build = (): Schema.Codec<Tree> => {
      const Tree: Schema.Codec<Tree> = Schema.Struct({
        kids: Schema.Array(Schema.suspend(() => Tree)),
      })
      return Tree
    }
    expect(await run(Artifact.schemaInterface(build()))).toMatchObject({
      properties: [{ name: 'kids', type: { rest: [{ _tag: 'Recursive', depth: 0 }] } }],
    })
    expect(await hashOf(build())).toBe(await hashOf(build()))
  })

  it('refuses a check with no representation identity as Unhashable, naming the field', async () => {
    const error = await failureOf(
      Artifact.schemaInterface(Schema.Struct({ item: Schema.Struct({ price: positive }) })),
    )
    expect(error).toBeInstanceOf(Artifact.Hash.Unhashable)
    expect(error).toMatchObject({
      reason: 'unidentified',
      detail: 'a check with no representation identity at item.price (expected: a positive number)',
    })
  })

  it('refuses a declaration with no representation identity, such as a Class', async () => {
    class Point extends Schema.Class<Point>('Point')({ x: Schema.Int }) {}
    expect(await failureOf(Artifact.schemaInterface(Schema.Struct({ at: Point })))).toMatchObject({
      reason: 'unidentified',
      detail: 'a declaration with no representation identity at at',
    })
  })
})

describe('Artifact.fingerprint covers what the definition reads (K16)', () => {
  it('gives one tree over Int and over String two fingerprints', async () => {
    const over = (x: Schema.Top) =>
      run(Artifact.fingerprint(Expr.in({ x }, ({ x }) => Opt.isNone(x))))
    expect(await over(Schema.Int)).not.toBe(await over(Schema.String))
    expect(await over(Schema.Int)).toBe(await over(Schema.Int.annotate({ title: 'X' })))
  })

  it('ignores a field the definition does not read', async () => {
    const over = (y: Schema.Top) =>
      run(Artifact.fingerprint(Expr.in({ x: Schema.Int, y }, ({ x }) => Opt.isNone(x))))
    expect(await over(Schema.Int)).toBe(await over(Schema.String))
  })

  it('reads a path with no Schema as one whose read is null, and an artifact carries each read', async () => {
    const untyped = Opt.isNone(Path.of<{ readonly x: number }>().x)
    const typed = Expr.in({ x: Schema.Int }, ({ x }) => Opt.isNone(x))
    const encoded = await run(Artifact.encodeExpr(typed))
    expect(await run(Artifact.fingerprint(encoded))).toBe(await run(Artifact.fingerprint(typed)))
    expect(await run(Artifact.fingerprint(typed))).not.toBe(
      await run(Artifact.fingerprint(untyped)),
    )
    expect((await run(Artifact.encodeExpr(untyped))).nodes[0]).toMatchObject({ read: null })
  })

  it("writes each path's interface in that path's own node", async () => {
    const expr = Expr.in(
      { flag: Schema.Boolean, a: Schema.Int, b: Schema.String },
      ({ flag, a, b }) => Expr.when(flag, { then: a, else: b }),
    )
    const path = (name: string, read: string) =>
      recompute(
        'metakit/expr@4',
        `{"_tag":"Path","forms":["storage","exact"],"read":${read},"segments":["${name}"]}`,
      )
    const cond = path('flag', '{"_tag":"Boolean","checks":[]}')
    const then = path(
      'a',
      '{"_tag":"Number","checks":[{"id":"effect/schema/isInt","payload":null}]}',
    )
    const otherwise = path('b', '{"_tag":"String","checks":[]}')
    expect(await run(Artifact.fingerprint(expr))).toBe(
      recompute(
        'metakit/expr@4',
        `{"_tag":"If","cond":"${cond}","otherwise":"${otherwise}","then":"${then}"}`,
      ),
    )
  })

  it('has no hash for a definition reading a field with an unidentified check', async () => {
    const expr = Expr.in({ row: Schema.Struct({ price: positive }) }, ({ row }) =>
      Opt.isNone(row.price),
    )
    expect(await failureOf(Artifact.fingerprint(expr))).toMatchObject({
      reason: 'unidentified',
      detail: 'a check with no representation identity at row.price (expected: a positive number)',
    })
  })

  it("puts a target's schema fingerprint in the evidence key", async () => {
    const fingerprint = await run(Artifact.fingerprint(Expr.in({ x: Schema.Int }, ({ x }) => x)))
    const keyFor = async (schema: Schema.Top) =>
      run(
        Artifact.evidenceKey({
          fingerprint,
          reader: { id: 'metakit/sql', version: '1' },
          schemaFingerprint: await hashOf(schema),
        }),
      )
    expect(await keyFor(Money.make('USD'))).not.toEqual(await keyFor(Money.make('EUR')))
  })
})
