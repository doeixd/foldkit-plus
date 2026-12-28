/**
 * An implementation is given what its argument's Schema holds: the instance itself where a class is
 * declared, however the argument reaches the call, in evaluation, a judge, a residual and a prepared
 * rule. A value that is not what the Schema holds is refused, and never handed over as a plain record.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Opt, Path } from '@doeixd/metakit'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Operation from '@doeixd/metakit/operation'

class Note extends Schema.Class<Note>('Note')({ text: Schema.String }) {
  shout(): string {
    return `${this.text}!`
  }
}
class LongNote extends Note {}

const shout = Operation.define({ id: 'note.shout', args: [Note], returns: Schema.String })
const Boxed = Schema.Struct({ note: Note })
const shoutBoxed = Operation.define({ id: 'note.box', args: [Boxed], returns: Schema.String })
const Maybe = Schema.Struct({ n: Schema.Option(Schema.Int) })
const held = Operation.define({ id: 'maybe.held', args: [Maybe], returns: Schema.Int })
const foreign = Operation.implementations(
  'notes',
  Operation.implement(shout, note => note.shout()),
  Operation.implement(shoutBoxed, ({ note }) => note.shout()),
  Operation.implement(held, ({ n }) => Option.getOrElse(n, () => 0)),
)

const Env = Schema.Struct({
  note: Note,
  orNull: Schema.NullOr(Note),
  maybe: Schema.Option(Note),
  boxed: Boxed,
  notes: Schema.Array(Note),
  on: Schema.Boolean,
  n: Maybe,
})
type Env = typeof Env.Type
const $ = Path.forSchema(Env)
const note = new Note({ text: 'hi' })
const env: Env = {
  note,
  orNull: note,
  maybe: Option.some(note),
  boxed: { note },
  notes: [note],
  on: true,
  n: { n: Option.some(4) },
}

const everywhere = async (term: Expr.Expr<Env, unknown>, given: Env) => {
  const run = (expr: Expr.Expr<Env, unknown>) =>
    Result.merge(Expr.evalResult(expr, given, { foreign }))
  const prepared = await Effect.runPromise(
    Interpreter.prepare(term).pipe(Effect.provide(Interpreter.layer({ foreign }))),
  )
  const residuals = Object.keys(given).map(key => {
    const partial = Object.fromEntries(Object.entries(given).filter(([name]) => name !== key))
    return [
      `residual without ${key}`,
      run(Expr.residualize(term, partial as Expr.PartialEnv<Env>, { foreign })),
    ] as const
  })
  return [
    ['evaluation', run(term)],
    ['prepared', prepared.evaluateSync(given)],
    ['residual', run(Expr.residualize(term, given, { foreign }))],
    ...residuals,
  ] as const
}

const terms: ReadonlyArray<readonly [string, Expr.Expr<Env, string | null>]> = [
  ['a field', shout($.note)],
  ['a field that may be null', shout($.orNull)],
  ['an Option', shout($.maybe)],
  ['a record that holds one', shoutBoxed($.boxed)],
  ['a list, by its place', shout(Arr.at($.notes, 0))],
  [
    'a filtered list',
    shout(
      Arr.at(
        Arr.keep($.notes, each => Eq.is(each.text, 'hi')),
        0,
      ),
    ),
  ],
  ['the first that passes', shout(Arr.find($.notes, each => Eq.is(shout(each), 'hi!')))],
  ['an arm of an If', shout(Expr.when($.on, { then: $.note, else: $.orNull }))],
]

describe('an instance a term reads, as an argument', () => {
  it.each(terms)('is itself, read at %s', async (_, term) => {
    for (const [by, answer] of await everywhere(term, env))
      expect([by, answer]).toEqual([by, 'hi!'])
    expect(Expr.judge(Eq.is(term, 'hi!'), env, { foreign })._tag).toBe('True')
    expect(Expr.judge(Eq.is(term, 'hi'), env, { foreign })._tag).toBe('False')
  })

  it('is itself in the body of a fold', async () => {
    const term = Arr.any($.notes, each => Eq.is(shout(each), 'hi!'))
    for (const [by, answer] of await everywhere(term, env)) expect([by, answer]).toEqual([by, true])
    expect(Expr.judge(term, env, { foreign })._tag).toBe('True')
  })

  it('is itself in the body of a fold that waits for something else', async () => {
    const term = Arr.any($.notes, each =>
      Eq.is(Expr.when($.on, { then: shout(each), else: '' }), 'hi!'),
    )
    for (const [by, answer] of await everywhere(term, env)) expect([by, answer]).toEqual([by, true])
  })

  it('leaves an Option in a record as the Schema holds it', async () => {
    for (const [by, answer] of await everywhere(held($.n), env))
      expect([by, answer]).toEqual([by, 4])
  })

  it.each([
    [
      'holds a field its class does not declare',
      Object.assign(new Note({ text: 'hi' }), { more: 1 }),
    ],
    ['is of a subclass', new LongNote({ text: 'hi' })],
    ['is a plain record', { text: 'hi' } as Note], // cast: what a caller may hand over
  ])('is refused where it %s', async (_, given) => {
    for (const [by, answer] of await everywhere(shout($.note), { ...env, note: given }))
      expect([by, answer]).toMatchObject([by, { _tag: 'Refusal' }])
  })
})

/** A Schema two of whose values are read as one plain value, and one of the two. */
const twoWays: ReadonlyArray<
  readonly [string, Schema.Codec<{ readonly n?: unknown }>, { readonly n?: unknown }]
> = [
  [
    'a Some(null) whose inner Schema says nothing',
    Schema.Struct({ n: Schema.Option(Schema.Unknown) }),
    { n: Option.some(null) },
  ],
  [
    'an Option where the Schema says nothing',
    Schema.Struct({ n: Schema.Unknown }),
    { n: Option.some(5) },
  ],
  [
    'a Set where the Schema says nothing',
    Schema.Struct({ n: Schema.Unknown }),
    { n: new Set([5]) },
  ],
  [
    'a key left out that may be null',
    Schema.Struct({ n: Schema.optionalKey(Schema.NullOr(Schema.Int)) }),
    {},
  ],
  [
    'a null that may be left out',
    Schema.Struct({ n: Schema.optionalKey(Schema.NullOr(Schema.Int)) }),
    { n: null },
  ],
  ['a key left out that may be undefined', Schema.Struct({ n: Schema.optional(Schema.Int) }), {}],
]
it.each(twoWays)('hands over %s as it is held', async (_, Row, r) => {
  const Holds = Schema.Struct({ r: Row, q: Schema.NullOr(Row), on: Schema.Boolean })
  const at = Path.forSchema(Holds)
  const given: Array<unknown> = []
  const seen = Operation.define({ id: 'row.seen', args: [Row], returns: Schema.Boolean })
  const implemented = Operation.implementations(
    'seen',
    Operation.implement(seen, row => {
      given.push(row)
      return true
    }),
  )
  for (const term of [seen(at.r), seen(Opt.getOrElse(at.q, at.r))]) {
    const env = { r, q: r, on: true }
    const run = (expr: typeof term) => Expr.evaluate(expr, env, { foreign: implemented })
    const prepared = await Effect.runPromise(
      Interpreter.prepare(term).pipe(Effect.provide(Interpreter.layer({ foreign: implemented }))),
    )
    const readers = [
      () => run(term),
      () => prepared.evaluateSync(env),
      () => run(Expr.residualize(term, env, { foreign: implemented })),
      () => run(Expr.residualize(term, { r }, { foreign: implemented })),
      () => run(Expr.residualize(term, {}, { foreign: implemented })),
    ]
    for (const read of readers) {
      given.length = 0
      expect(read()).toBe(true)
      expect(given.length).toBeGreaterThan(0)
      for (const row of given) expect(row).toStrictEqual(r)
    }
  }
})
