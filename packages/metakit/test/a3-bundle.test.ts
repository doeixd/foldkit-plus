import { Effect, Option, Schema } from 'effect'
import { describedPath } from '../src/build.js'
import { describe, expect, it } from 'vitest'
import {
  Bool,
  Eq,
  Expr,
  Node,
  Opt,
  Num,
  Ord,
  Path,
  Str,
  Transition,
  type Expression,
} from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Build from '@doeixd/metakit/build'
import { Money, Text } from '@doeixd/metakit/domain'
import * as Language from '@doeixd/metakit/language'
import { transitionFingerprint } from '../src/transitionHash.js'

const profile = Language.safeIntK3
const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)
const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
  Effect.runPromise(Effect.flip(effect))

// The slice of the adapter plan, section 7.
const State = Schema.Struct({
  count: Schema.Int,
  limit: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
  note: Schema.NullOr(Schema.String),
})
const Message = Schema.Union([
  Schema.TaggedStruct('Increment', {}),
  Schema.TaggedStruct('Decrement', {}),
  Schema.TaggedStruct('SetCount', { count: Schema.Int }),
  Schema.TaggedStruct('Add', { delta: Schema.Int }),
])
const Input = Schema.Struct({ msg: Message })
const env = { state: State }
type Paths = Transition.TransitionPaths<typeof State.Type, typeof Input.Type, Transition.NoSupplied>
type Env = Path.EnvOf<typeof env>

const remaining = Expr.in(env, ({ state }) => Num.sub(state.limit, state.count))
const canIncrement = Expr.in(env, ({ state }) =>
  Bool.and(Eq.is(state.status, 'open'), Ord.lt(state.count, state.limit)),
)
const noteLen = Expr.in(env, ({ state }) => Opt.getOrElse(Str.len(Str.trim(state.note)), 0))

const UpdateCounter = Transition.make({
  state: State,
  input: Input,
  when: ({ state, input }) => {
    const next = nextCount(state, input)
    return Bool.and(
      Eq.is(state.status, 'open'),
      Bool.and(Ord.lte(0, next), Ord.lte(next, state.limit)),
    )
  },
  apply: ({ state, input }) => [Transition.set(state.count, nextCount(state, input))],
  emits: ({ state, input }) => [
    Transition.emit(
      'CountChanged',
      { previous: state.count, next: nextCount(state, input) },
      { when: Eq.isNot(nextCount(state, input), state.count) },
    ),
  ],
})
// Built afresh at each use: the table states it once all the same.
function nextCount(
  state: Paths['state'],
  input: Paths['input'],
): Expression<Transition.TransitionEnv<typeof State.Type, typeof Input.Type>, number> {
  return Expr.matchTagsExhaustive(input.msg, {
    Increment: () => Num.add(state.count, 1),
    Decrement: () => Num.sub(state.count, 1),
    SetCount: ({ count }) => count,
    Add: ({ delta }) => Num.add(state.count, delta),
  })
}

const Freeze = Transition.make({
  state: State,
  input: Schema.Struct({}),
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state }) => [Transition.set(state.status, 'frozen')],
  emits: () => [Transition.emit('Frozen', {})],
})

const int = (...path: Array<string>) => ({ path, kind: 'int', nullable: false })
const nullableInt = (...path: Array<string>) => ({ path, kind: 'int', nullable: true })
const status = {
  path: ['state', 'status'],
  kind: 'text',
  nullable: false,
  literals: ['frozen', 'open'],
}

const exprBundle = (expr: Expression<Env, unknown>) =>
  run(Artifact.encodeExprBundle(expr, { env, profile }))
const transitionEnv = (state: Schema.Top, input: Schema.Top) => ({
  state,
  input,
  supplied: Schema.Struct({}),
})

describe('the five CounterAccount bundles', () => {
  it('write their slots in path order, each with its kind, nullability and literals', async () => {
    expect((await exprBundle(remaining)).slots).toEqual([
      int('state', 'count'),
      int('state', 'limit'),
    ])
    expect((await exprBundle(canIncrement)).slots).toEqual([
      int('state', 'count'),
      int('state', 'limit'),
      status,
    ])
    expect((await exprBundle(noteLen)).slots).toEqual([
      { path: ['state', 'note'], kind: 'text', nullable: true },
    ])
    const update = await run(Artifact.encodeTransitionBundle(UpdateCounter, { profile }))
    expect(update.slots).toEqual([
      {
        path: ['input', 'msg', '_tag'],
        kind: 'text',
        nullable: false,
        literals: ['Add', 'Decrement', 'Increment', 'SetCount'],
      },
      // Read against the whole message, not the variant the case narrowed it to.
      nullableInt('input', 'msg', 'count'),
      nullableInt('input', 'msg', 'delta'),
      int('state', 'count'),
      int('state', 'limit'),
      status,
    ])
    expect(update.writes).toEqual([
      {
        target: ['count'],
        kind: 'int',
        absence: { write: 'refused', forms: [] },
        way: 'set',
        value: update.writes[0]!.value,
      },
    ])
    expect(update.emits.map(e => [e.tag, e.when !== undefined, e.fields.map(([f]) => f)])).toEqual([
      ['CountChanged', true, ['previous', 'next']],
    ])
    const freeze = await run(Artifact.encodeTransitionBundle(Freeze, { profile }))
    expect(freeze.slots).toEqual([status])
    expect(freeze.writes.map(({ target, kind, way }) => [target, kind, way])).toEqual([
      [['status'], 'text', 'set'],
    ])
    expect(freeze.emits).toEqual([{ tag: 'Frozen', fields: [] }])
  })

  it('carry the definition hash, and decode to an equal bundle with the same hash', async () => {
    for (const expr of [remaining, canIncrement, noteLen]) {
      const bundle = await exprBundle(expr)
      expect(bundle.fingerprint).toBe(await run(Artifact.fingerprint(expr)))
      expect(
        await run(Artifact.decodeBundle(JSON.parse(JSON.stringify(bundle)), { env, profile })),
      ).toEqual(bundle)
    }
    const roundTrip = async (
      bundle: Artifact.PortableTransitionBundle,
      hash: string,
      input: Schema.Top,
    ) => {
      expect(bundle.fingerprint).toBe(hash)
      const decoded = await run(
        Artifact.decodeBundle(JSON.parse(JSON.stringify(bundle)), {
          env: transitionEnv(State, input),
          profile,
        }),
      )
      expect(decoded).toEqual(bundle)
    }
    await roundTrip(
      await run(Artifact.encodeTransitionBundle(UpdateCounter, { profile })),
      await run(transitionFingerprint(UpdateCounter)),
      Input,
    )
    await roundTrip(
      await run(Artifact.encodeTransitionBundle(Freeze, { profile })),
      await run(transitionFingerprint(Freeze)),
      Schema.Struct({}),
    )
  })

  it('state a subterm used four times once, and encode byte-equal twice', async () => {
    const bundle = await run(Artifact.encodeTransitionBundle(UpdateCounter, { profile }))
    // nextCount: in the guard twice, the write and the emit's field and condition, each built apart.
    expect(bundle.nodes.filter(entry => entry._tag === 'Match')).toHaveLength(1)
    const again = await run(Artifact.encodeTransitionBundle(UpdateCounter, { profile }))
    expect(JSON.stringify(again)).toBe(JSON.stringify(bundle))
    const paths = bundle.nodes
      .filter(
        (entry): entry is Extract<Artifact.ArtifactEntry, { _tag: 'Path' }> =>
          entry._tag === 'Path',
      )
      .map(entry => entry.segments.join('.'))
    // `state.count`, read in the guard, the write, the emit and each case, is one entry.
    expect(paths.sort()).toEqual([
      'input.msg._tag',
      'input.msg.count',
      'input.msg.delta',
      'state.count',
      'state.limit',
      'state.status',
    ])
  })
})

describe('a write by addition', () => {
  const By = Schema.Struct({ by: Schema.Int })
  const Bump = Transition.make({
    state: State,
    input: By,
    apply: ({ state, input }) => [Transition.add(state.count, input.by)],
  })
  const options = { env: transitionEnv(State, By), profile }

  it('is stated as add, and decodes as add', async () => {
    const bundle = await run(Artifact.encodeTransitionBundle(Bump, { profile }))
    expect(bundle.writes.map(({ way, kind }) => [way, kind])).toEqual([['add', 'int']])
    expect(await run(Artifact.decodeBundle(JSON.parse(JSON.stringify(bundle)), options))).toEqual(
      bundle,
    )
  })

  it('is refused where the bundle states another way or kind than its value and env give', async () => {
    const bundle = JSON.parse(
      JSON.stringify(await run(Artifact.encodeTransitionBundle(Bump, { profile }))),
    )
    bundle.writes[0].way = 'set'
    expect(await failureOf(Artifact.decodeBundle(bundle, options))).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: [
        {
          at: 'write:count',
          reason: 'write',
          detail: 'the bundle states set of a int; its env and value give add of a int',
        },
      ],
    })
  })

  // Row 290 C: what a null stores is the receiver's Schema's to say, so a bundle's own is compared.
  it.each([
    ['a null that leaves the key out', { write: 'omit', forms: ['omitted'] }],
    ['a null stored as given', { write: 'null', forms: ['null'] }],
    ['the refusal with a form it does not admit', { write: 'refused', forms: ['undefined'] }],
  ])(
    'is refused where the bundle states %s at a place that holds no absence',
    async (_, absence) => {
      const bundle = JSON.parse(
        JSON.stringify(await run(Artifact.encodeTransitionBundle(Bump, { profile }))),
      )
      expect(bundle.writes[0].absence).toEqual({ write: 'refused', forms: [] })
      bundle.writes[0].absence = absence
      expect(await failureOf(Artifact.decodeBundle(bundle, options))).toMatchObject({
        _tag: 'BundleRefusedError',
        refusals: [
          {
            at: 'write:count',
            reason: 'write',
            detail: `the bundle states a null that stores ${absence.write}, at a place admitting [${absence.forms.join(', ')}]; its env gives a null that stores refused, at a place admitting []`,
          },
        ],
      })
    },
  )

  it.each([
    ['optionalKey', Schema.optionalKey(Schema.Int), { write: 'omit', forms: ['omitted'] }],
    ['optional', Schema.optional(Schema.Int), { write: 'omit', forms: ['omitted', 'undefined'] }],
    ['UndefinedOr', Schema.UndefinedOr(Schema.Int), { write: 'undefined', forms: ['undefined'] }],
    ['NullOr', Schema.NullOr(Schema.Int), { write: 'null', forms: ['null'] }],
    ['Int', Schema.Int, { write: 'refused', forms: [] }],
  ])('states what a null written at a place of %s stores', async (_, field, absence) => {
    const Holding = Schema.Struct({ o: field })
    const SetO = Transition.make({
      state: Holding,
      input: Schema.Struct({ o: Schema.NullOr(Schema.Int) }),
      apply: ({ state, input }) => [Transition.set(state.o, input.o)],
    })
    const bundle = await run(Artifact.encodeTransitionBundle(SetO, { profile }))
    expect(bundle.writes.map(write => write.absence)).toEqual([absence])
  })
})

describe('what the fingerprint covers', () => {
  const hashOf = async <S, I, E, Sup, Services>(
    transition: Transition.Transition<S, I, E, Sup, Services>,
  ) => (await run(Artifact.encodeTransitionBundle(transition, { profile }))).fingerprint

  it('changes when two emits change places, and not when a variable is renamed', async () => {
    const twoEmits = (first: 'A' | 'B') =>
      Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: () => [],
        emits: ({ state }) => {
          const a = Transition.emit('A', { n: state.count })
          const b = Transition.emit('B', { n: state.limit })
          return first === 'A' ? [a, b] : [b, a]
        },
      })
    expect(await hashOf(twoEmits('A'))).not.toBe(await hashOf(twoEmits('B')))

    const renamed = Expr.in(env, ({ state: s }) => {
      const otherName = s.limit
      return Num.sub(otherName, s.count)
    })
    expect((await exprBundle(renamed)).fingerprint).toBe((await exprBundle(remaining)).fingerprint)
  })

  it('changes when a field becomes nullable, and its slot says so', async () => {
    const Nullable = Schema.Struct({ ...State.fields, limit: Schema.NullOr(Schema.Int) })
    const over = Expr.in({ state: Nullable }, ({ state }) => Num.sub(state.limit, state.count))
    const bundle = await run(Artifact.encodeExprBundle(over, { env: { state: Nullable }, profile }))
    expect(bundle.fingerprint).not.toBe((await exprBundle(remaining)).fingerprint)
    expect(bundle.slots).toContainEqual(nullableInt('state', 'limit'))
  })
})

describe('slots', () => {
  /** `isNull(<read>)` over `fields`, the path built bare so any Schema can stand behind it. */
  const isNullOf = (read: ReadonlyArray<string>) =>
    Opt.isNone(Expr.fromNode<unknown, unknown>(Node.Path({ segments: read, ast: Option.none() })))
  const slotsOver = async (fields: Readonly<Record<string, Schema.Top>>, read: Array<string>) => {
    const Env = Schema.Struct(fields)
    const path = read.reduce<Path.Path<typeof Env.Type, unknown>>(
      (at, name) => Path.at(at, name),
      Path.from(Env),
    )
    return (await run(Artifact.encodeExprBundle(Opt.isNone(path), { env: fields, profile }))).slots
  }

  it.each([
    ['NullOr', { a: Schema.NullOr(Schema.Int) }, ['a'], true],
    ['optional', { a: Schema.optional(Schema.Int) }, ['a'], true],
    ['optionalKey', { a: Schema.optionalKey(Schema.Int) }, ['a'], true],
    ['a nullable parent', { a: Schema.NullOr(Schema.Struct({ b: Schema.Int })) }, ['a', 'b'], true],
    [
      'an optional parent',
      { a: Schema.optionalKey(Schema.Struct({ b: Schema.Int })) },
      ['a', 'b'],
      true,
    ],
    ['a plain field', { a: Schema.Struct({ b: Schema.Int }) }, ['a', 'b'], false],
  ] as const)('%s is nullable: %s', async (_, fields, read, nullable) => {
    expect(await slotsOver(fields, [...read])).toEqual([{ path: read, kind: 'int', nullable }])
  })

  it('admits an annotated integer, Text.schema and a single literal', async () => {
    expect(await slotsOver({ a: Money.make('USD') }, ['a'])).toEqual([int('a')])
    expect(await slotsOver({ a: Text.schema }, ['a'])).toEqual([
      { path: ['a'], kind: 'text', nullable: false },
    ])
    expect(await slotsOver({ a: Schema.Literal('x') }, ['a'])).toEqual([
      { path: ['a'], kind: 'text', nullable: false, literals: ['x'] },
    ])
    expect(await slotsOver({ a: Schema.Boolean }, ['a'])).toEqual([
      { path: ['a'], kind: 'bool', nullable: false },
    ])
  })

  it.each([
    ['a float', Schema.Number, [], /a number without the integer check/],
    ['a list', Schema.Array(Schema.Int), [], /is a list/],
    ['a struct read whole', Schema.Struct({ b: Schema.Int }), [], /a struct read whole/],
    ['an Option', Schema.Option(Schema.Int), [], /an Option/],
    [
      'read through an Option',
      Schema.Option(Schema.Struct({ b: Schema.Int })),
      ['b'],
      /through an Option/,
    ],
    [
      'a ranged integer',
      Schema.Int.check(Schema.isGreaterThan(0)),
      [],
      /a check a slot cannot carry/,
    ],
    [
      'a patterned text',
      Schema.String.check(Schema.isMinLength(1)),
      [],
      /a check a slot cannot carry/,
    ],
    ['a literal set holding a NUL', Schema.Literals(['a', 'b\u0000']), [], /holds a NUL/],
  ] as const)('refuses %s, naming the path', async (_, schema, rest, detail) => {
    const read = ['a', ...rest]
    const error = await failureOf(
      Artifact.encodeExprBundle(isNullOf(read), { env: { a: schema }, profile }),
    )
    expect(error._tag).toBe('BundleRefusedError')
    if (error._tag !== 'BundleRefusedError') return
    expect(error.refusals).toHaveLength(1)
    expect(error.refusals[0]).toMatchObject({ at: read.join('.'), reason: 'slot' })
    expect(error.refusals[0]!.detail).toMatch(detail)
  })
})

describe('what a bundle refuses', () => {
  const refusalsOf = async (effect: Effect.Effect<unknown, Artifact.BundleError>) => {
    const error = await failureOf(effect)
    if (error._tag !== 'BundleRefusedError')
      throw new Error(`expected a refusal, got ${error._tag}`)
    return error.refusals
  }

  it.each([
    ['1.5', Num.add(1, 1.5), '$.args[1]', /1\.5 is not a safe integer/],
    ['2 ** 53', Num.add(2 ** 53, 1), '$.args[0]', /9007199254740992 is not a safe integer/],
    ['a NUL in text', Str.concat('a\u0000', 'b'), '$.args[0]', /holds a NUL/],
  ])('refuses the literal %s, located', async (_, expr, at, detail) => {
    const [refusal, ...rest] = await refusalsOf(Artifact.encodeExprBundle(expr, { env, profile }))
    expect(rest).toEqual([])
    expect(refusal).toMatchObject({ at, reason: 'unsupported-node' })
    expect(refusal!.detail).toMatch(detail)
  })

  it('refuses an Opaque node as unhashable, with its typed reason', async () => {
    const error = await failureOf(
      Artifact.encodeExprBundle(
        Expr.opaque({ name: 'secret' }, () => 1),
        { env, profile },
      ),
    )
    expect(error).toBeInstanceOf(Artifact.Hash.Unhashable)
    expect(error).toMatchObject({ reason: 'opaque' })
  })

  it('refuses Transition.opaque as unhashable', async () => {
    const Opaque = Transition.opaque({
      name: 'bump',
      state: State,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.count],
      writes: ({ state }) => [state.count],
      run: s => ({ ...s, count: s.count + 1 }),
    })
    expect(await failureOf(Artifact.encodeTransitionBundle(Opaque, { profile }))).toMatchObject({
      _tag: 'Unhashable',
      reason: 'opaque',
    })
  })

  // #768: the step checks a carried Schema at its place, and a bundle has no field to state one in.
  it('refuses a transition that carries a Schema of its own, at its place', async () => {
    const Lifted = Transition.lift(Path.from(Schema.Struct({ inner: State })).inner, Freeze)
    expect(await refusalsOf(Artifact.encodeTransitionBundle(Lifted, { profile }))).toContainEqual({
      at: 'state.inner',
      reason: 'slot',
      detail: 'the transition carries a Schema of its own here, which a bundle cannot state',
    })
  })

  it('refuses a list write by its way, and a transition with no input Schema', async () => {
    const Listed = Transition.make({
      state: Schema.Struct({ items: Schema.Array(Schema.Int) }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.append(state.items, 1)],
    })
    const refusals = await refusalsOf(Artifact.encodeTransitionBundle(Listed, { profile }))
    expect(refusals).toContainEqual({
      at: 'write:items',
      reason: 'write',
      detail: 'a write by way of "append" is outside the profile',
    })
    const noInput = Transition.assemble({ ...Freeze, inputSchema: Option.none() })
    expect(await refusalsOf(Artifact.encodeTransitionBundle(noInput, { profile }))).toMatchObject([
      {
        at: '$',
        reason: 'slot',
        detail: expect.stringMatching(/no state, input or supplied Schema/),
      },
    ])
  })
})

describe('decoding applies the build checks', () => {
  const encoded = () => exprBundle(remaining).then(b => JSON.parse(JSON.stringify(b)))
  const decodeFailure = (raw: unknown, over = env) =>
    failureOf(Artifact.decodeBundle(raw, { env: over, profile }))

  it('refuses an operator outside the profile as encoding would, at the same place', async () => {
    const raw = await encoded()
    const sub = raw.nodes.findIndex((entry: { op?: { id: string } }) => entry.op?.id === 'num.sub')
    raw.nodes[sub].op = { _tag: 'Core', id: 'time.daysBetween' }
    const byDecode = await decodeFailure(raw)
    const outside = Expr.in(env, ({ state }) =>
      Build.call<Env, number>(Build.coreOps['time.daysBetween'], [state.limit, state.count]),
    )
    const byEncode = await failureOf(Artifact.encodeExprBundle(outside, { env, profile }))
    expect(byDecode).toEqual(byEncode)
    expect(byDecode).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: [{ at: '$', reason: 'unsupported-node' }],
    })
  })

  it('refuses a path the env reads as no slot as encoding would', async () => {
    const floats = { state: Schema.Struct({ ...State.fields, limit: Schema.Number }) }
    const byDecode = await decodeFailure(await encoded(), floats)
    const byEncode = await failureOf(Artifact.encodeExprBundle(remaining, { env: floats, profile }))
    expect(byDecode).toEqual(byEncode)
    expect(byDecode).toMatchObject({ refusals: [{ at: 'state.limit', reason: 'slot' }] })
  })

  it('refuses a case label holding a NUL (K27)', async () => {
    const raw = await run(Artifact.encodeTransitionBundle(UpdateCounter, { profile })).then(b =>
      JSON.parse(JSON.stringify(b)),
    )
    const match = raw.nodes.find((entry: { _tag: string }) => entry._tag === 'Match')
    match.cases[0][0] = 'Add\u0000'
    const error = await failureOf(
      Artifact.decodeBundle(raw, { env: transitionEnv(State, Input), profile }),
    )
    expect(error).toMatchObject({
      _tag: 'ArtifactDecodeError',
      detail: expect.stringMatching(/holds a NUL/),
    })
  })

  // #768: the step checks its state, so a bundle states the state Schema and a receiver's must be it.
  it('carries the state interface, and refuses a receiver whose state Schema is another', async () => {
    const bundle = await run(Artifact.encodeTransitionBundle(Freeze, { profile }))
    expect(bundle.state).toEqual(await run(Artifact.schemaInterface(State)))
    const Tighter = State.check(
      Schema.makeFilter(({ count }) => count <= 9, {
        representation: { id: 'test/countAtMostNine', payload: null },
      }),
    )
    expect(
      await failureOf(
        Artifact.decodeBundle(JSON.parse(JSON.stringify(bundle)), {
          env: transitionEnv(Tighter, Schema.Struct({})),
          profile,
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactClaimError', at: '$.state' })
  })

  it('refuses a tampered bundle whose content does not give its fingerprint', async () => {
    const raw = await exprBundle(
      Num.add(
        Expr.in(env, ({ state }) => state.count),
        1,
      ),
    ).then(b => JSON.parse(JSON.stringify(b)))
    const one = raw.nodes.findIndex(
      (entry: { _tag: string; value?: unknown }) => entry._tag === 'Lit',
    )
    raw.nodes[one].value = 2
    expect(await decodeFailure(raw)).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: [{ at: '$.fingerprint', reason: 'fingerprint' }],
    })
  })

  it('refuses slots out of order or listed twice, and an entry stated twice', async () => {
    const raw = await encoded()
    expect(await decodeFailure({ ...raw, slots: [...raw.slots].reverse() })).toMatchObject({
      refusals: [{ at: '$.slots', reason: 'slot' }],
    })
    expect(await decodeFailure({ ...raw, slots: [...raw.slots, raw.slots[0]] })).toMatchObject({
      refusals: [{ at: '$.slots', reason: 'slot' }],
    })
    const doubled = { ...raw, nodes: [...raw.nodes, raw.nodes[0]] }
    expect(await decodeFailure(doubled)).toMatchObject({ _tag: 'ArtifactDecodeError' })
    expect(await decodeFailure({ ...raw, extra: 1 })).toMatchObject({ _tag: 'ArtifactDecodeError' })
    expect(await decodeFailure({ ...raw, profile: 'metakit/other@1' })).toMatchObject({
      _tag: 'ArtifactDecodeError',
      detail: expect.stringMatching(/of profile metakit\/other@1/),
    })
  })
})

describe('one size bound, counted the same both ways (K7)', () => {
  // `count + 1 + 1 + …`: each `+` is an entry, the path one, and the literal `1` one entry, counted once (K37).
  const sum = (terms: number) => {
    let expr: Expression<Env, number> = Expr.in(env, ({ state }) => state.count)
    for (let i = 0; i < terms; i++) expr = Num.add(expr, 1)
    return expr
  }
  const small = (maxNodes: number) => ({ ...profile, limits: { ...profile.limits, maxNodes } })

  it('admits a table at the limit and refuses one past it, encoding and decoding alike', async () => {
    // 2 + n entries for n additions: 10 at n = 8.
    const atLimit = sum(8)
    const past = sum(9)
    await run(Artifact.encodeExprBundle(atLimit, { env, profile: small(10) }))
    // Each side stops counting at the first node past the limit, so both report 11.
    const byEncode = await failureOf(Artifact.encodeExprBundle(past, { env, profile: small(10) }))
    const wide = await run(Artifact.encodeExprBundle(past, { env, profile }))
    const byDecode = await failureOf(Artifact.decodeBundle(wide, { env, profile: small(10) }))
    expect(byDecode).toEqual(byEncode)
    expect(byDecode).toMatchObject({
      _tag: 'ArtifactLimitError',
      kind: 'nodes',
      limit: 10,
      actual: 11,
    })
    const narrow = await run(Artifact.encodeExprBundle(atLimit, { env, profile }))
    await run(Artifact.decodeBundle(narrow, { env, profile: small(10) }))
  })

  it('counts a shared entry once, as the table states it and the hash covers it', async () => {
    const leaf = Expr.in(env, ({ state }) => Num.add(state.count, 1))
    const twice = Num.add(leaf, leaf)
    const bundle = await run(Artifact.encodeExprBundle(twice, { env, profile }))
    expect(bundle.nodes).toHaveLength(4)
    // The tree it stands for is 7 nodes; the table, 4 entries.
    await run(Artifact.decodeBundle(bundle, { env, profile: small(4) }))
    expect(
      await failureOf(Artifact.decodeBundle(bundle, { env, profile: small(3) })),
    ).toMatchObject({
      kind: 'nodes',
      actual: 4,
    })
    expect(
      await failureOf(Artifact.encodeExprBundle(twice, { env, profile: small(3) })),
    ).toMatchObject({
      kind: 'nodes',
      actual: 4,
    })
  })

  it('counts a string the same both ways, keys included (K26)', async () => {
    const tight = { ...profile, limits: { ...profile.limits, maxStringLength: 4 } }
    expect(
      await failureOf(Artifact.encodeExprBundle(Str.concat('abcde', 'x'), { env, profile: tight })),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'string' })
    const key = { [`${'k'.repeat(5)}`]: 1 }
    expect(
      await failureOf(Artifact.encodeExpr(Expr.lit(key), { limits: { maxStringLength: 4 } })),
    ).toMatchObject({ kind: 'string', actual: 5 })
    const artifact = await run(Artifact.encodeExpr(Expr.lit(key)))
    expect(
      await failureOf(
        Artifact.decodeExpr(artifact, {
          env: {},
          result: Schema.Unknown,
          limits: { maxStringLength: 4 },
        }),
      ),
    ).toMatchObject({ kind: 'string', actual: 5 })

    // A bundle's own keys count too, before its shape is read.
    const bundle = await exprBundle(remaining)
    expect(
      await failureOf(
        Artifact.decodeBundle({ ...bundle, ['x'.repeat(70_000)]: 1 }, { env, profile }),
      ),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'string', actual: 70_000 })
  })
})

describe('the artifact codec applies the build label checks (K27)', () => {
  const nulLabel = Node.Match({
    on: describedPath({ segments: ['s'], ast: Option.some(Schema.String.ast) }),
    cases: [['a\u0000', Node.Lit({ value: 1 })]],
    otherwise: Option.some(Node.Lit({ value: 0 })),
  })

  it('refuses a case label holding a NUL on encode and on decode', async () => {
    expect(await failureOf(Artifact.encodeExpr(Expr.fromNode(nulLabel)))).toMatchObject({
      _tag: 'ArtifactDecodeError',
      detail: expect.stringMatching(/holds a NUL/),
    })
    const match = (label: string) => ({
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        {
          _tag: 'Path',
          segments: ['s'],
          read: { _tag: 'String', checks: [] },
          forms: ['storage', 'exact'],
        },
        { _tag: 'Lit', value: 1 },
        { _tag: 'Lit', value: 0 },
        { _tag: 'Match', on: 0, cases: [[label, 1]], otherwise: 2 },
      ],
    })
    const wire = match('a\u0000')
    expect(
      await failureOf(
        Artifact.decodeExpr(wire, { env: { s: Schema.String }, result: Schema.Number }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', detail: expect.stringMatching(/holds a NUL/) })
    const labelled = match('a')
    await run(Artifact.decodeExpr(labelled, { env: { s: Schema.String }, result: Schema.Number }))
  })
})

it('refuses a bundle whose read does not say how each position is read', async () => {
  const bundle = JSON.parse(
    JSON.stringify(await run(Artifact.encodeExprBundle(remaining, { env, profile }))),
  )
  const read = bundle.nodes.find((node: { _tag: string }) => node._tag === 'Path')
  expect(read.forms).toBeDefined()
  delete read.forms
  const failed = await failureOf(Artifact.decodeBundle(bundle, { env, profile }))
  expect(failed).toMatchObject({ _tag: 'ArtifactClaimError' })
  expect(failed.message).toMatch(/carries no forms/)
})
