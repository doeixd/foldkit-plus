/**
 * How a place is read is the receiver's to say: every form at every position of
 * a path, over each kind of leaf and each kind of start. A changed form is
 * refused, so no reader of a decoded term can answer otherwise than the term it
 * came from: the changed term is also evaluated, and wherever it answers
 * otherwise the decoder must refuse it.
 */
import { describedPath } from '../src/build.js'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { fromWire } from '../src/wireRead.js'
import { HELD_READS } from '../src/heldRead.js'
import { Eq, Expr, Node, Opt, Path } from '../src/index.js'
import { wrap } from '../src/ops/core.js'
import { referenceOutcome, show } from './support/holdLaw.js'

/** A leaf's Schema and states of it; `spelled` names the key Effect knows an `Option` by. */
const leaf = <S extends Schema.Top>(schema: S, ...values: ReadonlyArray<S['Type']>) => ({
  schema,
  values,
})
const key = { '~effect/Option': Schema.String }
const leaves = {
  int: leaf(Schema.Int, 5, 0),
  'a struct tagged None': leaf(Schema.Struct({ _tag: Schema.Literal('None') }), { _tag: 'None' }),
  'a struct tagged Some': leaf(Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int }), {
    _tag: 'Some',
    value: 5,
  }),
  nullable: leaf(Schema.NullOr(Schema.Int), null, 5),
  'undefined or': leaf(Schema.UndefinedOr(Schema.Int), undefined, 5),
  option: leaf(Schema.Option(Schema.Int), Option.none(), Option.some(5)),
  'an Option or null': leaf(
    Schema.NullOr(Schema.Option(Schema.Int)),
    null,
    Option.none(),
    Option.some(5),
  ),
  unknown: leaf(Schema.Unknown, null, 5, Option.some(5), { _tag: 'None' }),
  'text by key': leaf(Schema.Record(Schema.String, Schema.String), { a: 'x' }),
  'a None spelled in data': leaf(Schema.Struct({ ...key, _tag: Schema.Literal('None') }), {
    '~effect/Option': 'x',
    _tag: 'None',
  }),
  'a Some spelled in data': leaf(
    Schema.Struct({ ...key, _tag: Schema.Literal('Some'), value: Schema.Int }),
    { '~effect/Option': 'x', _tag: 'Some', value: 5 },
  ),
}

/**
 * Asks `decode` for `term` with each form at each position of its one path.
 * `taken` says which are the receiver's.
 */
const everyForm = async <Env>(
  term: Expr.Expr<Env, unknown>,
  decode: (raw: unknown) => Effect.Effect<Expr.Expr<Env, unknown>, { readonly _tag: string }>,
  envs: ReadonlyArray<Env>,
  taken: (position: number, form: Node.HeldRead, own: Node.HeldRead) => boolean,
): Promise<{ readonly otherwise: number }> => {
  const outcomes = (of: Expr.Expr<Env, unknown>) => envs.map(env => referenceOutcome(of, env))
  const wire = await Effect.runPromise(Artifact.encodeExpr(term))
  const paths = wire.nodes.filter(entry => entry._tag === 'Path')
  expect(paths).toHaveLength(1)
  const { forms: read, segments } = paths[0]!
  const { positions: own, terminal } = fromWire(read, segments.length)
  expect(terminal).toBe('declared')
  expect(own).toHaveLength(segments.length + 1)
  let otherwise = 0
  for (const position of own.keys()) {
    for (const form of HELD_READS) {
      const forms = own.map((each, at) => (at === position ? form : each))
      const nodes = wire.nodes.map(entry => (entry._tag === 'Path' ? { ...entry, forms } : entry))
      const decoded = await Effect.runPromise(Effect.result(decode({ ...wire, nodes })))
      const changed = wrap<Env, unknown>(
        Node.mapPaths(Path.nodeOf(term), path =>
          describedPath({ segments, ast: path.ast, forms: { positions: forms, terminal } }),
        ),
      )
      const alike = show(outcomes(changed)) === show(outcomes(term))
      if (!alike) otherwise++
      expect([position, form, Result.isSuccess(decoded)]).toEqual([
        position,
        form,
        alike && taken(position, form, own[position]!),
      ])
      if (Result.isFailure(decoded))
        expect(decoded.failure).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read' })
      else expect(outcomes(decoded.success)).toEqual(outcomes(term))
    }
  }
  return { otherwise }
}

describe('a form no Schema of the receiver gives', () => {
  it.each(Object.entries(leaves))('is refused at each position over %s', async (_, given) => {
    // One Schema for every leaf: the test asks what a decoder does with each, not what it infers.
    const schema: Schema.Top = given.schema
    const values: ReadonlyArray<unknown> = given.values
    const Row = Schema.Struct({ a: schema })
    const inRow = { row: Row }
    const result = Schema.Boolean
    const asSlice = Path.from(Schema.Struct(inRow)).row.a
    const asField = Path.from(Row).a
    for (const ask of [Opt.isNone, Opt.isSome]) {
      await everyForm(
        ask(asSlice),
        raw => Artifact.decodeExpr(raw, { env: inRow, result }),
        values.map(a => ({ row: { a } })),
        // The record of slices is no Schema's, and reads alike as the struct it is.
        (position, form, own) => form === own || (position === 0 && form === 'storage'),
      )
      await everyForm(
        ask(asField),
        raw => Artifact.decodeForSchema(raw, { schema: Row, result }),
        values.map(a => ({ a })),
        (_position, form, own) => form === own,
      )
    }
  })

  const starts = {
    'a struct': leaf(Schema.Struct({ a: Schema.Int }), { a: 5 }),
    'an Option': leaf(
      Schema.Option(Schema.Struct({ a: Schema.Int })),
      Option.none(),
      Option.some({ a: 5 }),
    ),
    'a None spelled in data': leaf(
      Schema.Struct({ ...key, _tag: Schema.Literal('None'), a: Schema.Int }),
      { '~effect/Option': 'x', _tag: 'None', a: 5 },
    ),
    'a Some spelled in data': leaf(
      Schema.Struct({ ...key, _tag: Schema.Literal('Some'), value: Schema.Int, a: Schema.Int }),
      { '~effect/Option': 'x', _tag: 'Some', value: 7, a: 5 },
    ),
  }
  it.each(Object.entries(starts))('is refused where a term starts in %s', async (_, given) => {
    const schema: Schema.Top = given.schema
    const a = Path.make<unknown, unknown>([], Option.some(schema.ast))
    const field = Path.compose(a, Path.make<unknown, unknown>(['a'], Option.some(Schema.Int.ast)))
    for (const term of [Opt.isNone(field), Opt.isSome(field), Eq.is(field, 5)])
      await everyForm(
        term,
        raw => Artifact.decodeForSchema(raw, { schema, result: Schema.NullOr(Schema.Boolean) }),
        given.values,
        (_position, form, own) => form === own,
      )
  })
})
