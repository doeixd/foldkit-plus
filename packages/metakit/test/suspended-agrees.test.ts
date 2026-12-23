/**
 * A Schema and the same Schema with `Schema.suspend` put in at drawn places
 * describe the same values. So each reader says the same of both, or refuses
 * the second by name: `losses` lists the readers that may, and no other does.
 * A reader that says more of the second (a proof, a term made, a step run) has
 * read it as a wider Schema.
 *
 * Every row first shows that its readers answer for the plain Schema, so none
 * passes by comparing nothing.
 * `pnpm mutate packages/metakit/test/suspended-agrees.mutations.ts`.
 */
import { Effect, Option, Result, Schema, SchemaAST, Struct } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  For,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  Str,
  Transition,
} from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { acceptsAny } from '../src/artifactResultChecks.js'
import { guardPlan } from '../src/fnGuardPlan.js'
import { sampleArg } from '../src/operationChecksSamples.js'
import { astWithin } from '../src/ops/lawsSchema.js'
import { oneOfAsts } from '../src/pathSchema.js'

/** What puts suspends round a Schema: any number of them, none included. */
type Lazily = <S extends Schema.Top>(schema: S) => S
const plainly: Lazily = schema => schema
const once: Lazily = <S extends Schema.Top>(schema: S) =>
  // cast: a suspended Schema takes and gives the type of the one it holds
  Schema.suspend(() => schema as unknown as Schema.Codec<unknown>) as unknown as S

/** None, one or two suspends round each Schema given, drawn from `seed`. */
const drawn = (seed: number): Lazily => {
  let state = seed
  return schema => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff
    const layers = (state >> 16) % 3
    return layers === 0 ? schema : layers === 1 ? once(schema) : once(once(schema))
  }
}
const ways: Readonly<Record<string, () => Lazily>> = {
  'one suspend round each': () => once,
  'two suspends round each': () => schema => once(once(schema)),
  ...Object.fromEntries(
    [1, 2, 3, 4].map(seed => [`suspends drawn from ${seed}`, () => drawn(seed)]),
  ),
}

const NonNegative = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const shapeOf = (lazily: Lazily) => {
  const Row = Schema.Struct({ id: Schema.String, q: lazily(NonNegative) })
  const Off = Schema.Struct({ _tag: Schema.Literal('Off') })
  const On = Schema.Struct({ _tag: Schema.Literal('On'), n: lazily(NonNegative) })
  return Schema.Struct({
    n: lazily(NonNegative),
    maybe: lazily(Schema.NullOr(lazily(NonNegative))),
    option: lazily(Schema.Option(lazily(NonNegative))),
    word: lazily(Schema.String.check(Schema.isMinLength(3))),
    kind: lazily(Schema.Union([lazily(Schema.Literal('a')), lazily(Schema.Literal('b'))])),
    list: lazily(Schema.Array(lazily(NonNegative)).check(Schema.isMinLength(1))),
    rows: lazily(Schema.Array(lazily(Row))),
    keyed: lazily(Arr.keyed(Row, row => row.id)),
    set: lazily(Sets.of(Schema.Int)),
    pair: lazily(Schema.Tuple([lazily(NonNegative), lazily(Schema.String)])),
    record: lazily(Schema.Struct({ a: lazily(NonNegative), b: Schema.NullOr(Schema.Int) })),
    union: lazily(Schema.Union([lazily(Off), lazily(On)])),
  })
}
type State = ReturnType<typeof shapeOf>
const paths = (schema: State) => Path.from(schema)
type Paths = ReturnType<typeof paths>

const PlainRow = Schema.Struct({ id: Schema.String, q: NonNegative })
const start: State['Type'] = {
  n: 1,
  maybe: null,
  option: Option.some(2),
  word: 'abc',
  kind: 'a',
  list: [1, 2],
  rows: [{ id: 'a', q: 1 }],
  keyed: Keyed.make(
    Arr.keyed(PlainRow, row => row.id),
    [{ id: 'a', q: 1 }],
  ),
  set: new Set([1, 2]),
  pair: [3, 'x'],
  record: { a: 4, b: null },
  union: { _tag: 'On', n: 5 },
}

/** Rules that hold of every value of the Schema, that hold of some, and that read each field. */
const rules: Readonly<Record<string, ($: Paths) => Expr.Expr<State['Type'], unknown>>> = {
  'a bound a check gives': $ => Num.gte($.n, 0),
  'a bound no check gives': $ => Num.gte($.n, 1),
  'a bound under null': $ => Bool.or(Opt.isNone($.maybe), Num.gte($.maybe, 0)),
  'a bound in an Option': $ => Num.gte(Opt.getOrElse($.option, 0), 0),
  'the length of a text': $ => Num.gte(Str.len($.word), 3),
  'a member of a union of literals': $ => Bool.or(Eq.is($.kind, 'a'), Eq.is($.kind, 'b')),
  'one literal of two': $ => Eq.is($.kind, 'a'),
  'a match on a literal': $ => Expr.match($.kind, { a: 1, b: 2 }),
  'the length of a list': $ => Num.gte(Arr.count($.list), 1),
  'every element of a list': $ => Arr.every($.list, each => Num.gte(each, 0)),
  'an element of a list': $ => Num.gte(Arr.at($.list, 0), 0),
  'every row': $ => Arr.every($.rows, row => Num.gte(row.q, 0)),
  'every keyed row': $ => Arr.every($.keyed, row => Num.gte(row.q, 0)),
  'a row by its key': $ => Opt.isSome(Arr.byKey($.keyed, 'a')),
  'an element of a set': $ => Sets.has($.set, 1),
  'a set and itself': $ => Eq.is($.set, $.set),
  'an element of a tuple': $ => Num.gte(Arr.at($.pair, 0), 0),
  'each element of a tuple by its place': $ => For.every($.pair, ({ index }) => Num.gte(index, 0)),
  'a field of a record': $ => Num.gte($.record.a, 0),
}

const Input = Schema.Struct({
  int: Schema.Int,
  word: Schema.String,
  row: Schema.Struct({ id: Schema.String, q: Schema.Int }),
})
const plainRecord = Schema.Struct({ a: Schema.Int, b: Schema.NullOr(Schema.Int) })
/** Writes that may break a check of the place written, and writes that keep it. */
const stepsOf = (schema: State) => {
  const on = { state: schema, input: Input }
  return {
    'an unchecked number': Transition.make({
      ...on,
      apply: ({ state, input }) => [Transition.set(state.n, input.int)],
    }),
    'a checked number': Transition.make({
      ...on,
      apply: ({ state }) => [Transition.set(state.n, state.record.a)],
    }),
    'an unchecked number under null': Transition.make({
      ...on,
      apply: ({ state, input }) => [Transition.set(state.maybe, input.int)],
    }),
    'an unchecked number in an Option': Transition.make({
      ...on,
      apply: ({ state, input }) => [Transition.set(state.option, input.int)],
    }),
    'an unchecked text': Transition.make({
      ...on,
      apply: ({ state, input }) => [Transition.set(state.word, input.word)],
    }),
    'an empty list': Transition.make({
      ...on,
      apply: ({ state }) => [Transition.set(state.list, [])],
    }),
    'an unchecked element': Transition.make({
      ...on,
      apply: ({ state, input }) => [Transition.append(state.list, input.int)],
    }),
    'an unchecked row': Transition.make({
      ...on,
      apply: ({ state, input }) => [Transition.append(state.rows, input.row)],
    }),
    'an unchecked keyed row': Transition.make({
      ...on,
      apply: ({ state, input }) => [Transition.insert(state.keyed, input.row)],
    }),
    'an unchecked field of a row': Transition.make({
      ...on,
      apply: ({ state, input }) => [Transition.patch(state.keyed, 'a', () => ({ q: input.int }))],
    }),
    'an unchecked record': Transition.make({
      ...on,
      apply: ({ state, input }) => [
        Transition.set(state.record, Rec.make(plainRecord, { a: input.int, b: null })),
      ],
    }),
    'an element of a set': Transition.make({
      ...on,
      apply: ({ state, input }) => [Transition.include(state.set, input.int)],
    }),
  }
}
type Step = Transition.Transition<State['Type'], typeof Input.Type>

const UNSTATED = 'UnstatedGuard'

const MACHINE_FAULTS = [TypeError, ReferenceError, RangeError]
/** What a reader answers, as text; a refusal by name says so. A fault of the test's own is thrown. */
const answered = async (ask: () => unknown): Promise<string> => {
  try {
    const answer = await ask()
    if (Result.isResult(answer)) {
      return Result.isSuccess(answer) ? JSON.stringify(answer.success) : refusal(answer.failure)
    }
    return typeof answer === 'string' ? answer : JSON.stringify(answer)
  } catch (error) {
    if (MACHINE_FAULTS.some(Fault => error instanceof Fault)) throw error
    return refusal(error)
  }
}
const refusal = (error: unknown): string =>
  `refused: ${error instanceof Error ? error.message : JSON.stringify(error)}`
const isRefusal = (answer: string) => answer.startsWith('refused: ') || answer === 'Unknown'

/** The readers that may refuse what they answer for the plain Schema, and why. */
const losses: Readonly<Record<string, string>> = {
  prove: 'a formula for a value under an inner suspend is not made',
  'Prove.transition': 'a formula for a value under an inner suspend is not made',
  'Compile.transition': 'the whole check of a state with a suspended field has no plain form',
  'Sql.toUpdate':
    'SQL does not state the check of a suspended Schema, or states one the value has met',
}

/** A statement that asks a check of a value again: `plain`, with conditions added to its own. */
const asksAgain = (plain: string, lazy: string): boolean => {
  const [sets, where = ''] = plain.split(' WHERE ')
  const [lazySets, lazyWhere = ''] = lazy.split(' WHERE ')
  const own = where.slice(0, where.indexOf('"'))
  return sets === lazySets && lazyWhere.startsWith(`(${own}) AND NOT COALESCE((NOT `)
}

/** Holds that `lazy` says what `plain` says; answers whether the plain Schema was answered for. */
const holds = (reader: string, plain: string, lazy: string): boolean => {
  if (lazy !== plain && !(reader in losses && (isRefusal(lazy) || asksAgain(plain, lazy)))) {
    expect(`${reader}: ${lazy}`).toBe(`${reader}: ${plain}`)
  }
  return !isRefusal(plain)
}

type RuleReader = (schema: State, rule: Expr.Expr<State['Type'], unknown>) => unknown
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.result(effect))
const ruleReaders: Readonly<Record<string, RuleReader>> = {
  evaluate: (schema, rule) => Expr.evaluate(rule, start),
  'Compile.expr': (schema, rule) => Compile.expr(rule)(start),
  'Abstract.checkInvariant': (schema, rule) =>
    // cast: a rule of another kind than a truth is refused, for both Schemas alike
    Abstract.checkInvariant(schema, rule as Expr.Expr<State['Type'], boolean>)._tag,
  'Sql.toValue': (_schema, rule) => Sql.toValue(rule, { dialect: 'postgres' }),
  'Artifact.encodeExpr': (_schema, rule) => run(Artifact.encodeExpr(rule)),
  'Artifact.decodeForSchema': async (schema, rule) =>
    Result.map(
      await run(
        Effect.flatMap(Artifact.encodeExpr(rule), raw =>
          Artifact.decodeForSchema(raw, { schema, result: Schema.Unknown }),
        ),
      ),
      () => 'decoded',
    ),
  prove: async (schema, rule) =>
    Result.map(
      // cast: as above
      await run(Prove.invariant(schema, rule as Expr.Expr<State['Type'], boolean>)),
      verdict => verdict._tag,
    ),
}

const inputs: ReadonlyArray<typeof Input.Type> = [
  { int: 3, word: 'long', row: { id: 'b', q: 2 } },
  { int: -1, word: '', row: { id: 'b', q: -2 } },
]
const stepReaders: Readonly<Record<string, (schema: State, step: Step) => unknown>> = {
  'Transition.step': (schema, step) =>
    inputs.map(input => Result.isSuccess(Transition.step(step, start, input))),
  'Compile.transition': (schema, step) =>
    inputs.map(input => Compile.transition(step)(start, input).ok),
  'Abstract.checkTransition': (schema, step) => Abstract.checkTransition(schema, step)._tag,
  'Prove.transition': async (schema, step) =>
    Result.map(await run(Prove.transition(schema, step)), ({ _tag }) => _tag),
  'Sql.toUpdate': (_schema, step) => Sql.toUpdate('t', step, inputs[0]!, { dialect: 'postgres' }),
}

const plain = shapeOf(plainly)
/** Asks each reader of both; each must answer for the plain Schema where `mustAnswer` says so. */
const agrees = async <T>(
  readers: Readonly<Record<string, (schema: State, asked: T) => unknown>>,
  make: (schema: State) => T,
  mustAnswer: string,
) => {
  const asked = make(plain)
  const answers = await Promise.all(
    Object.entries(readers).map(
      async ([name, ask]) => [name, ask, await answered(() => ask(plain, asked))] as const,
    ),
  )
  expect(isRefusal(answers.find(([name]) => name === mustAnswer)![2])).toBe(false)
  let compared = 0
  for (const lazily of Object.values(ways)) {
    const schema = shapeOf(lazily())
    const lazy = make(schema)
    for (const [name, ask, answer] of answers) {
      if (holds(name, answer, await answered(() => ask(schema, lazy)))) compared++
    }
  }
  expect(compared).toBeGreaterThanOrEqual(Object.keys(ways).length * 2)
}

describe('a suspended Schema is read as the Schema', () => {
  it.each(Object.entries(rules))('by every reader of a rule: %s', async (_name, rule) => {
    await agrees(ruleReaders, schema => rule(paths(schema)), 'evaluate')
  })

  it.each(Struct.keys(stepsOf(plain)))('by every reader of a step: %s', async name => {
    await agrees<Step>(stepReaders, schema => stepsOf(schema)[name], 'Transition.step')
  })

  it('and no step called safe is refused', () => {
    let safe = 0
    for (const lazily of [plainly, ...Object.values(ways).map(way => way())]) {
      const schema = shapeOf(lazily)
      for (const [name, step] of Object.entries<Step>(stepsOf(schema))) {
        if (Abstract.checkTransition(schema, step)._tag !== 'True') continue
        safe++
        for (const input of inputs) {
          const stepped = Transition.step(step, start, input)
          expect([name, Result.isSuccess(stepped)]).toEqual([name, true])
        }
      }
    }
    expect(safe).toBeGreaterThan(Object.keys(ways).length)
  })

  it('by an operation, whose parameter it is', () => {
    const Kind = (lazily: Lazily) =>
      lazily(Schema.Union([lazily(Schema.Literal('a')), lazily(Schema.Literal('b'))]))
    for (const lazily of [plainly, ...Object.values(ways).map(way => way())]) {
      const op = Operation.define({
        id: 'app/kind',
        version: 1,
        args: [Kind(lazily)],
        returns: Schema.Int,
      })
      expect(op.descriptor.args).toHaveLength(1)
      const samples = sampleArg(Kind(lazily), 1, 'strict')
      expect(samples).toEqual(sampleArg(Kind(plainly), 1, 'strict'))
      const derived = Operation.derived({
        id: 'app/next',
        version: 1,
        definition: Fn.make({ n: lazily(NonNegative) }, ({ n }) => Num.add(n, 1)).returns(
          Schema.Int,
        ),
        args: p => [p.n],
      })
      const [entry] = Object.values(Operation.implementations('derived', derived.implementation))
      expect(entry).toBeDefined()
    }
  })

  it('by the guard a function puts before its body, or one says that it cannot state it', () => {
    const Given = Schema.Struct({ n: Schema.Int, w: Schema.String })
    const given = Path.from(Given)
    const at = [
      { n: 1, w: 'a' },
      { n: -1, w: 'c' },
    ]
    const guarded = (lazily: Lazily) => {
      const Kind = lazily(Schema.Union([lazily(Schema.Literal('a')), lazily(Schema.Literal('b'))]))
      const Many = lazily(Schema.Array(lazily(NonNegative)))
      const terms: ReadonlyArray<Result.Result<Expr.Expr<typeof Given.Type, unknown>, unknown>> = [
        Fn.make({ n: lazily(NonNegative) }, ({ n }) => Num.add(n, 1)).deferred({ n: given.n }),
        Fn.make({ n: lazily(Schema.NullOr(lazily(NonNegative))) }, ({ n }) =>
          Opt.getOrElse(n, 0),
        ).deferred({ n: given.n }),
        Fn.make({ k: Kind }, ({ k }) => Eq.is(k, 'a')).deferred({
          // cast: text of any kind is given, and the guard says whether it is one of the two
          k: given.w as unknown as Expr.Expr<typeof Given.Type, 'a' | 'b'>,
        }),
        Fn.make({ many: Many }, ({ many }) => Arr.count(many)).deferred({
          many: Expr.lit([1, -1]),
        }),
      ]
      return terms.map(term =>
        Result.isFailure(term)
          ? String(term.failure).replace(/^.*(UnstatedGuard).*$/s, '$1')
          : at.map(env => {
              return Result.getOrElse(
                Result.try((): unknown => Expr.evaluate(term.success, env)),
                () => 'refused',
              )
            }),
      )
    }
    const said = guarded(plainly)
    expect(said).toEqual([
      [2, 'refused'],
      [1, 'refused'],
      [true, 'refused'],
      // No guard states the check of an element.
      UNSTATED,
    ])
    for (const lazily of Object.values(ways)) {
      for (const [index, lazy] of guarded(lazily()).entries()) {
        // None is stated for a value under a suspend.
        if (lazy !== UNSTATED) expect(lazy).toEqual(said[index])
      }
    }
  })

  it('by the Schema of the records a step emits', () => {
    const takes = (lazily: Lazily) => {
      const state = shapeOf(lazily)
      const Records = Machine.records(
        Transition.make({
          state,
          input: Input,
          apply: () => [],
          emits: ({ state: s }) => [
            Transition.emit('Seen', { n: s.n, maybe: s.maybe, kind: s.kind, list: s.list }),
          ],
        }),
      )
      const seen = { _tag: 'Seen', n: 1, maybe: null, kind: 'a', list: [1] }
      const others = [{ n: -1 }, { n: null }, { maybe: 'x' }, { kind: 'c' }, { list: [-1] }]
      return [seen, ...others.map(other => ({ ...seen, ...other }))].map(Schema.is(Records))
    }
    const said = takes(plainly)
    expect(said[0]).toBe(true)
    expect(said.slice(1)).toContain(false)
    for (const lazily of Object.values(ways)) expect(takes(lazily())).toEqual(said)
  })

  it('by a law, which never says a value fits where a check may refuse it', () => {
    const asked = (lazily: Lazily) => {
      const checked = lazily(Schema.NullOr(lazily(NonNegative)))
      const whole = Schema.NullOr(lazily(Schema.Int)).check(Schema.makeFilter(value => value !== 3))
      const never = () => false
      return [
        astWithin(NonNegative.ast, checked.ast, never, true),
        astWithin(Schema.Int.ast, checked.ast, never, true),
        astWithin(Schema.Int.ast, whole.ast, never, true),
      ]
    }
    expect(asked(plainly)).toEqual([true, false, false])
    for (const lazily of Object.values(ways)) expect(asked(lazily())).toEqual([true, false, false])
  })

  it('by a migration that carries a record', () => {
    const carried = (lazily: Lazily) => {
      const Held = lazily(
        Schema.Struct({ a: lazily(NonNegative), b: lazily(Schema.NullOr(Schema.Int)) }),
      )
      const From = Schema.Struct({ held: Held, old: Schema.Int })
      const To = Schema.Struct({ held: Held })
      const move = Migration.make({
        from: From,
        to: To,
        transform: ({ from }) => Migration.carry(from, To, {}),
      })
      return [move.isTotal, Migration.run(move, { held: { a: 1, b: null }, old: 2 }, {})]
    }
    expect(carried(plainly)[0]).toBe(true)
    for (const lazily of Object.values(ways)) expect(carried(lazily())).toEqual(carried(plainly))
  })

  it('by a machine whose state is a union', () => {
    const machineOf = (lazily: Lazily) => {
      const Phase = lazily(
        Schema.Union([
          lazily(Schema.TaggedStruct('Off', {})),
          lazily(Schema.TaggedStruct('On', { n: lazily(NonNegative) })),
        ]),
      )
      const Tick = Transition.make({
        state: Phase,
        input: Schema.Struct({ to: Schema.Int }),
        // cast: a typed path names no field that one variant alone declares; a definition read from data may
        apply: ({ state, input }) => [
          Transition.set(
            (state as unknown as { readonly n: typeof input.to }).n as never,
            input.to as never,
          ),
        ],
      })
      const machine = Machine.make({ state: Phase, transitions: { Tick } })
      const from = [
        [{ _tag: 'On', n: 0 }, 1],
        [{ _tag: 'On', n: 0 }, -1],
        [{ _tag: 'Off' }, 1],
      ] as const
      return from.map(([held, to]) =>
        Result.isSuccess(Machine.dispatch(machine, held, { _tag: 'Tick', input: { to } })),
      )
    }
    expect(machineOf(plainly)).toEqual([true, false, false])
    for (const lazily of Object.values(ways))
      expect(machineOf(lazily())).toEqual([true, false, false])
  })
})

describe('a check around a union, an Option or null', () => {
  /** A kind, a value its Schema takes, and that the check around it refuses. */
  const kinds: Readonly<Record<string, readonly [Schema.Codec<any, any>, unknown]>> = {
    'a number': [Schema.Int, 3],
    text: [Schema.String, 'odd'],
    'a truth': [Schema.Boolean, true],
    'a literal': [Schema.Literals(['a', 'b']), 'b'],
    'a record': [Schema.Struct({ x: Schema.Int }), { x: 3 }],
    'a list': [Schema.Array(Schema.Int), [3]],
    'a set': [Sets.of(Schema.Int), new Set([3])],
  }
  const around: Readonly<Record<string, (held: Schema.Codec<any, any>) => Schema.Codec<any, any>>> =
    {
      'or null': held => Schema.NullOr(held),
      'or another': held => Schema.Union([held, Schema.TaggedStruct('Other', {})]),
      'or null, suspended': held => Schema.NullOr(Schema.suspend(() => held)),
    }
  const refuses = (bad: unknown) =>
    Schema.makeFilter<unknown>(
      value => JSON.stringify(plainOf(value)) !== JSON.stringify(plainOf(bad)),
    )
  const plainOf = (value: unknown): unknown => (value instanceof Set ? [...value] : value)

  it.each(
    Object.entries(kinds).flatMap(([kind, [held, bad]]) =>
      Object.entries(around).map(([how, make]) => [`${kind} ${how}`, held, bad, make] as const),
    ),
  )('is claimed by no reader to pass what it refuses: %s', async (_name, held, bad, make) => {
    const to = make(held).check(refuses(bad))
    const state = Schema.Struct({
      from: held,
      to,
      all: Schema.Array(to),
      row: Schema.Struct({ to }),
    })
    const input = Schema.Struct({ given: held })
    const good = Schema.is(to)(null) ? null : { _tag: 'Other' }
    const start = { from: bad, to: good, all: [good], row: { to: good } }
    const writes = {
      'a field’s value': Transition.make({
        state,
        input,
        apply: ({ state: s }) => [Transition.set(s.to, s.from)],
      }),
      'an input': Transition.make({
        state,
        input,
        apply: ({ state: s, input: i }) => [Transition.set(s.to, i.given)],
      }),
      'an element': Transition.make({
        state,
        input,
        apply: ({ state: s }) => [Transition.append(s.all, s.from)],
      }),
      'a field of a record': Transition.make({
        state,
        input,
        apply: ({ state: s }) => [
          Transition.set(s.row, Rec.make(Schema.Struct({ to: held }), { to: s.from })),
        ],
      }),
    }
    for (const [name, step] of Object.entries(writes)) {
      expect([name, Result.isSuccess(Transition.step(step, start, { given: bad }))]).toEqual([
        name,
        false,
      ])
      expect([name, Abstract.checkTransition(state, step)._tag]).not.toEqual([name, 'True'])
      const proved = await run(Prove.transition(state, step))
      const verdict = Result.isSuccess(proved) ? proved.success._tag : 'refused'
      expect([name, verdict]).not.toEqual([name, 'True'])
    }
  })
})

describe('whether a Schema takes any value, null too', () => {
  // The Schema inside an `Option` says nothing of null itself.
  it.each([
    ['Unknown', Schema.Unknown, true, true],
    ['Unknown or null', Schema.NullOr(Schema.Unknown), true, true],
    ['a number or null', Schema.NullOr(Schema.Number), false, true],
    ['a number', Schema.Number, false, false],
    ['an Option of Unknown', Schema.Option(Schema.Unknown), false, false],
    ['an Option of a number', Schema.Option(Schema.Number), false, false],
  ] as const)('%s', (_name, schema, any, takesNull) => {
    for (const each of [schema, once<Schema.Top>(schema)]) {
      expect(acceptsAny(each.ast)).toBe(any)
      expect(guardPlan(each).admitsExplicitNull).toBe(takesNull)
    }
  })
})

describe('a suspended Schema with a check of its own', () => {
  it('is held to it: Effect builds none, a tree made by hand may', () => {
    const three = Schema.makeFilter<number>(value => value !== 3)
    const suspended = Schema.suspend(() => NonNegative).ast
    if (!SchemaAST.isSuspend(suspended)) throw new Error('not suspended')
    const byHand = Object.assign(Object.create(Object.getPrototypeOf(suspended)), suspended, {
      checks: [three],
    })
    const checked = Schema.make<Schema.Codec<number>>(byHand)
    const state = Schema.Struct({ n: checked })
    const step = Transition.make({
      state,
      input: Schema.Struct({ to: NonNegative }),
      apply: ({ state: $, input }) => [Transition.set($.n, input.to)],
    })
    expect(Abstract.checkTransition(state, step)._tag).not.toBe('True')
    expect(astWithin(NonNegative.ast, checked.ast, () => false, true)).toBe(false)
    expect(Expr.rulesOfExact(state).rules).toHaveLength(1)
    const under = Expr.rulesOfExact(Schema.Struct({ n: NonNegative })).unread
    expect(Expr.rulesOfExact(state).unread).toHaveLength(under.length + 1)
    // Two variants share a field where it is one Schema; that Schema with a check more is another,
    // and the field then holds what either says.
    const shared = (ofA: Schema.Top, ofB: Schema.Top) => oneOfAsts([ofA.ast, ofB.ast])
    expect(SchemaAST.isUnion(shared(once(NonNegative), once(NonNegative)))).toBe(false)
    const either = shared(NonNegative, checked)
    if (!SchemaAST.isUnion(either)) throw new Error('known as one Schema')
    expect(either.types).toHaveLength(2)
    expect(either.types[0]).toBe(NonNegative.ast)
    expect(either.types[1]).toBe(checked.ast)
    expect(either.types[1]!.checks).toEqual([three])
  })
})

describe('a Schema that holds itself', () => {
  interface Tree {
    readonly n: number
    readonly kids: ReadonlyArray<Tree>
  }
  const Tree: Schema.Codec<Tree> = Schema.Struct({
    n: NonNegative,
    kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
  })
  const state = Schema.Struct({ tree: Tree })
  const $ = Path.from(state)

  it('is read to its first level, and no reader proves what a deeper one may refuse', async () => {
    expect(Abstract.checkInvariant(state, Num.gte($.tree.n, 0))._tag).toBe('True')
    // A list's elements are not read for rules; a link that may be null is.
    interface Link {
      readonly n: number
      readonly next: Link | null
    }
    const linked = (n: Schema.Codec<number>) => {
      const Link: Schema.Codec<Link> = Schema.Struct({
        n,
        next: Schema.NullOr(Schema.suspend((): Schema.Codec<Link> => Link)),
      })
      return Expr.rulesOfExact(Link).unread.filter(({ at }) => at[0] === 'next')
    }
    expect(linked(Schema.Number)).toEqual([])
    expect(linked(NonNegative)).toMatchObject([
      { at: ['next'], describe: 'a check in a Schema that holds itself' },
    ])
    const step = Transition.make({
      state,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state: s, input }) => [
        Transition.append(s.tree.kids, Rec.make(Tree, { n: input.n, kids: [] })),
      ],
    })
    expect(Abstract.checkTransition(state, step)._tag).not.toBe('True')
    const proved = await run(Prove.transition(state, step))
    expect(Option.exists(Result.getSuccess(proved), ({ _tag }) => _tag === 'True')).toBe(false)
    const stepped = (n: number) =>
      Result.isSuccess(Transition.step(step, { tree: { n: 0, kids: [] } }, { n }))
    expect([stepped(1), stepped(-1)]).toEqual([true, false])
  })
})
