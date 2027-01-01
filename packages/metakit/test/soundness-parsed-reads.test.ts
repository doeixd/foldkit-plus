/**
 * A Schema rule holds of the value Effect's parser makes of storage, not of
 * storage itself (#758): a struct drops keys it does not declare, and a union
 * parses with the first member that accepts, so a rule reading a field only
 * some members declare may see nothing where storage holds a value. A rule
 * that reads through such a node is neither assumed nor proved by a checker:
 * `Expr.rulesOfExact` lists it as unread, and the answer may be `Unknown`.
 * The generated walk draws Schemas, accepted first steps and second steps,
 * and asks that every step a checker proves leaves a state `Schema.is` takes.
 * `pnpm mutate packages/metakit/test/soundness-parsed-reads.mutations.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Path, Rec, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import * as Temporal from '@doeixd/metakit/temporal'
import { covers } from '../src/abstract/domain.js'
import { refusedInvalid } from './support/refusedInvalid.js'

const options = { timeoutMs: 20_000 }

interface Child {
  readonly x: number
  readonly y?: number
}

// Typed wider than it admits, as a Schema read from data would be: this member declares no `y`.
const XOnly: Schema.Codec<Child> = Schema.Struct({ x: Schema.Int })
const XMaybeY = Schema.Struct({ x: Schema.Int, y: Schema.optionalKey(Schema.Int) })
const XY = Schema.Struct({ x: Schema.Int, y: Schema.Int })
const Positive = Schema.Int.check(Schema.isGreaterThan(0))

const stateOf = (members: ReadonlyArray<Schema.Codec<Child>>, absent: boolean) =>
  Schema.Struct({ child: Schema.Union(members), z: Positive }).pipe(
    Expr.refine($ => (absent ? Opt.isNone($.child.y) : Opt.isSome($.child.y))),
  )

type State = Schema.Schema.Type<ReturnType<typeof stateOf>>

/** Install a child as given: the input's Schema declares `y`, so storage keeps it. */
const put = (state: ReturnType<typeof stateOf>) =>
  Transition.make({
    state,
    input: Schema.Struct({ v: XMaybeY }),
    apply: ({ state, input }) => [Transition.set(state.child, input.v)],
  })

/** Set `z` to 1 where `child.y` reads absent (or present), 0 otherwise. */
const zFromY = (state: ReturnType<typeof stateOf>, absent: boolean) =>
  Transition.make({
    state,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(
        state.z,
        Expr.when(absent ? Opt.isNone(state.child.y) : Opt.isSome(state.child.y), {
          then: 1,
          else: 0,
        }),
      ),
    ],
  })

const proves = <W>(verdict: Verdict.Verdict<W>): boolean => Verdict.isTrue(verdict)

/** How many checks on the whole value `Expr.rulesOfExact` leaves unread: in these fixtures, the root rule or none. */
const rootUnread = (schema: Schema.Top): number =>
  Expr.rulesOfExact(schema).unread.filter(check => check.at.length === 0).length

describe('a rule read through a node the parser projects (#758)', () => {
  const state = stateOf([XOnly, XY], true)

  it('reads the issue’s rule as unread, not as a rule', () => {
    const { rules, unread } = Expr.rulesOfExact(state)
    expect(rules.map(rule => rule.at)).toEqual([['z']])
    expect(rootUnread(state)).toBe(1)
    expect(unread.find(check => check.at.length === 0)?.describe).toContain('"child.y"')
    expect(unread.find(check => check.at.length === 0)?.reads).toEqual(['child', 'y'])
  })

  it('proves neither the issue’s second step nor the rule it rests on', async () => {
    const start = Schema.decodeUnknownSync(state)({ child: { x: 0 }, z: 1 })
    const installed = Result.getOrThrow(Transition.run(put(state), start, { v: { x: 1, y: 7 } }))
    // The first member parses `{ x: 1 }`, so the rule sees no `y` and the state is valid.
    expect(Schema.is(state)(installed)).toBe(true)
    const next = zFromY(state, true)
    // Its writes would leave a state the Schema refuses, so the step refuses (W12 item 66).
    expect(refusedInvalid(Transition.step(next, installed, {}))).toBe(true)

    expect(proves(Abstract.checkTransition(state, next))).toBe(false)
    expect(proves(await Effect.runPromise(Prove.transition(state, next, options)))).toBe(false)
    const y = Path.forSchema(state).child.y
    expect(proves(Abstract.checkInvariant(state, Opt.isNone(y)))).toBe(false)
    expect(proves(Abstract.facts(state).decide(Path.nodeOf(Opt.isNone(y))))).toBe(false)
  })

  it('still proves the step where every member declares the field', async () => {
    const declared = stateOf([XMaybeY, XY], true)
    const next = zFromY(declared, true)
    expect(rootUnread(declared)).toBe(0)
    expect(proves(Abstract.checkTransition(declared, next))).toBe(true)
    expect(proves(await Effect.runPromise(Prove.transition(declared, next, options)))).toBe(true)
  })

  it('does not prove a write to the projected field’s struct', async () => {
    // Under `isSome(child.y)`, writing `x` keeps storage's `y`, but the first member drops it.
    const present = stateOf([XOnly, XY], false)
    const keepX = Transition.make({
      state: present,
      input: Schema.Struct({ x: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.child.x, input.x)],
    })
    expect(proves(Abstract.checkTransition(present, keepX))).toBe(false)
    expect(proves(await Effect.runPromise(Prove.transition(present, keepX, options)))).toBe(false)
  })
})

describe('a rule read at a key several signatures take (#939)', () => {
  const o = Schema.TemplateLiteral(['o_', Schema.String])
  const strings = Schema.Record(Schema.String, XMaybeY)
  const ruled = (r: Schema.Codec<{ readonly [key: string]: Child }>) =>
    Schema.Struct({ r, z: Positive }).pipe(Expr.refine($ => Opt.isNone($.r['o_a']!.y)))
  const zFrom = (state: ReturnType<typeof ruled>) =>
    Transition.make({
      state,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.z, Expr.when(Opt.isNone(state.r['o_a']!.y), { then: 1, else: 0 })),
      ],
    })
  const rest = Schema.StructWithRest
  const bare = Schema.Struct({})
  const field = Schema.Struct({ o_a: XMaybeY })
  const held = { r: { o_a: { x: 1, y: 2 } }, z: 1 }

  // The parser hands the filter what the last signature makes, so their order decides whether y is seen.
  it.each([
    ['all of it', XOnly, false],
    ['the member that declares it is not the first', Schema.Union([XOnly, XY]), true],
  ])('proves nothing by a field the last signature drops: %s', async (_, last, inDomain) => {
    const r = rest(bare, [strings, Schema.Record(o, last)])
    // Beside another reason to hold, so a start may hold y and be a value of the Schema.
    const either = Schema.Struct({ r, z: Schema.Int }).pipe(
      Expr.refine($ => Bool.or(Opt.isSome($.r['o_a']!.y), Num.gt($.z, 5))),
    )
    const step = Transition.make({
      state: either,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.z, Expr.when(Opt.isSome(state.r['o_a']!.y), { then: 1, else: 9 })),
      ],
    })
    const start = { ...held, z: 9 }
    expect(covers(either)(start)).toBe(inDomain)
    expect(refusedInvalid(Transition.step(step, start, {}))).toBe(true)
    expect(rootUnread(either)).toBe(1)
    expect(proves(Abstract.checkTransition(either, step))).toBe(false)
    expect(proves(await Effect.runPromise(Prove.transition(either, step, options)))).toBe(false)

    const state = ruled(r)
    const next = zFrom(state)
    expect(Schema.is(state)(held)).toBe(true)
    expect(rootUnread(state)).toBe(1)
    expect(proves(Abstract.checkTransition(state, next))).toBe(false)
    expect(proves(await Effect.runPromise(Prove.transition(state, next, options)))).toBe(false)
  })

  it.each([
    ['a string signature alone', rest(bare, [strings])],
    ['a string signature, then a template', rest(bare, [strings, Schema.Record(o, XMaybeY)])],
    [
      'a template that drops y, then a string signature',
      rest(bare, [Schema.Record(o, XOnly), strings]),
    ],
    // What a declared field makes is kept, whatever a signature its key falls under makes.
    ['a declared field, then a template', rest(field, [Schema.Record(o, XOnly)])],
    [
      'a declared field, then a string signature',
      rest(field, [Schema.Record(Schema.String, XOnly)]),
    ],
  ])('still proves where the last to take the key drops nothing: %s', async (_, r) => {
    const state = ruled(r)
    const next = zFrom(state)
    expect(Schema.is(state)(held)).toBe(false)
    expect(rootUnread(state)).toBe(0)
    expect(proves(Abstract.checkTransition(state, next))).toBe(true)
    expect(proves(await Effect.runPromise(Prove.transition(state, next, options)))).toBe(true)
  })

  it.each([
    ['a template', Schema.Record(o, XOnly)],
    ['a string signature', Schema.Record(Schema.String, XOnly)],
  ])(
    'proves, of a declared field, a step no start refuses, beside %s that drops part of it',
    async (_, dropping) => {
      const r: Schema.Codec<{ readonly [key: string]: Child }> = rest(field, [dropping])
      const state = Schema.Struct({ r, z: Positive }).pipe(
        Expr.refine($ => Opt.isSome($.r['o_a']!.y)),
      )
      const next = Transition.make({
        state,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.set(state.z, Expr.when(Opt.isSome(state.r['o_a']!.y), { then: 1, else: 0 })),
        ],
      })
      expect(rootUnread(state)).toBe(0)
      expect(proves(Abstract.checkTransition(state, next))).toBe(true)
      expect(proves(await Effect.runPromise(Prove.transition(state, next, options)))).toBe(true)
      // Each start holds the y that the signature drops, and one holds other keys under it too.
      const starts = [
        { r: { o_a: { x: 1, y: 2 } }, z: 3 },
        { r: { o_a: { x: 0, y: 0 }, o_b: { x: 1, y: 2 }, k: { x: 1, y: 2 } }, z: 1 },
      ]
      for (const start of starts) {
        expect(Schema.is(state)(start)).toBe(true)
        expect(Result.getOrThrow(Transition.step(next, start, {})).state).toEqual({
          ...start,
          z: 1,
        })
      }
    },
  )
})

describe('a parsed-only rule on a field written whole (#758)', () => {
  const Holder = Schema.Struct({ child: Schema.Union([XOnly, XY]) }).pipe(
    Expr.refine($ => Opt.isSome($.child.y)),
  )

  it('proves no write of the field, as no rule says what its filter reads', async () => {
    const state = Schema.Struct({ p: Holder })
    const replace = Transition.make({
      state,
      input: Schema.Struct({ p: Schema.Struct({ child: XY }) }),
      apply: ({ state, input }) => [Transition.set(state.p, input.p)],
    })
    // Storage holds `y`; the first member parses it away, so the field's rule fails: of the
    // start too, which the step refuses as the start's (row 291).
    const stepped = Transition.step(
      replace,
      { p: { child: { x: 0, y: 1 } } },
      { p: { child: { x: 1, y: 2 } } },
    )
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('State')
    expect(proves(Abstract.checkTransition(state, replace))).toBe(false)
    expect(proves(await Effect.runPromise(Prove.transition(state, replace, options)))).toBe(false)
  })

  it('proves no record written over a struct holding the field', async () => {
    // The rule sits on a list field of the record, whose rows storage keeps and the parser trims.
    const Rows = Schema.Array(Schema.Union([XOnly, XY])).pipe(
      Expr.refine(rows => Arr.every(rows, row => Opt.isSome(row.y))),
    )
    const P = Schema.Struct({ rows: Rows })
    const state = Schema.Struct({ p: P })
    const build = Transition.make({
      state,
      input: Schema.Struct({ rows: Schema.Array(XY) }),
      apply: ({ state, input }) => [Transition.set(state.p, Rec.make(P, { rows: input.rows }))],
    })
    expect(
      refusedInvalid(Transition.step(build, { p: { rows: [] } }, { rows: [{ x: 1, y: 2 }] })),
    ).toBe(true)
    expect(proves(Abstract.checkTransition(state, build))).toBe(false)
    expect(proves(await Effect.runPromise(Prove.transition(state, build, options)))).toBe(false)
  })
})

describe('a parsed-only rule still asks its store for atomic writes (#758)', () => {
  it('asks row-atomic of a write that reads no state', () => {
    // Its only rule is the parsed-only one.
    const state = Schema.Struct({ child: Schema.Union([XOnly, XY]) }).pipe(
      Expr.refine($ => Opt.isNone($.child.y)),
    )
    const replace = Transition.make({
      state,
      input: Schema.Struct({ v: XMaybeY }),
      apply: ({ state, input }) => [Transition.set(state.child, input.v)],
    })
    const machine = Machine.make({ state, transitions: { replace } })
    expect(Temporal.requirements({ machine }).map(need => need.rule)).toEqual(['replace'])
  })
})

describe('a rule that reads a struct whole (#758)', () => {
  const Point = Schema.Struct({ x: Schema.Int })
  const Wide = Schema.Struct({ x: Schema.Int, extra: Schema.Int })
  const state = Schema.Struct({ a: Point, b: Point, z: Positive }).pipe(
    Expr.refine($ => Eq.is($.a, $.b)),
  )

  it('is unread, though a read by the Schema drops the key the parser drops', async () => {
    expect(rootUnread(state)).toBe(1)
    const next = Transition.make({
      state,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.z, Expr.when(Eq.is(state.a, state.b), { then: 1, else: 0 })),
      ],
    })
    // A write no longer stores the undeclared key (#915), but a start may hold one: a step's
    // whole check admits it and carries it through (semantics.md, "What a reader's answer covers").
    // The rule and the step read the fields declared, so the two are equal and the step runs.
    const wide: typeof Wide.Type = { x: 1, extra: 2 }
    const widened: typeof state.Type = { a: wide, b: { x: 1 }, z: 1 }
    expect(Schema.is(state)(widened)).toBe(true)
    expect(Result.getOrThrow(Transition.step(next, widened, {})).state).toEqual({
      ...widened,
      z: 1,
    })
    expect(proves(Abstract.checkTransition(state, next))).toBe(false)
    expect(proves(await Effect.runPromise(Prove.transition(state, next, options)))).toBe(false)
  })
})

describe('rules whose reads agree with storage stay rules', () => {
  it('keeps a count of a list of structs and a fold over its fields', () => {
    const state = Schema.Struct({
      rows: Schema.Array(Schema.Struct({ x: Schema.Int })).check(Schema.isMaxLength(3)),
    }).pipe(Expr.refine($ => Arr.every($.rows, row => Num.gt(row.x, 0))))
    expect(rootUnread(state)).toBe(0)
    expect(Expr.rulesOfExact(state).rules.map(rule => rule.at)).toEqual([['rows'], []])
  })

  it('reads a declaration (a class) as unread, even for its presence, as its parse may build anything', () => {
    class Box extends Schema.Class<Box>('Box')({ n: Schema.Int }) {}
    const state = Schema.Struct({ box: Schema.NullOr(Box) }).pipe(
      Expr.refine($ => Opt.isSome($.box)),
    )
    expect(Expr.rulesOfExact(state).rules).toEqual([])
    expect(rootUnread(state)).toBe(1)
  })

  it('reads a fold over rows of a projecting union as unread', () => {
    const state = Schema.Struct({ rows: Schema.Array(Schema.Union([XOnly, XY])) }).pipe(
      Expr.refine($ => Arr.every($.rows, row => Opt.isNone(row.y))),
    )
    expect(Expr.rulesOfExact(state).rules).toEqual([])
    expect(rootUnread(state)).toBe(1)
  })
})

describe('a tagged union projects too (#758, row 225 A review H3)', () => {
  // The tag picks the member, and member A drops the `y` storage keeps. Typed wider than it
  // admits, as above, so a path may read `y` of either member.
  const A: Schema.Codec<{ readonly _tag: 'A'; readonly x: number; readonly y?: number }> =
    Schema.TaggedStruct('A', { x: Schema.Int })
  const child = Schema.Union([A, Schema.TaggedStruct('B', { y: Schema.Int })])
  const stored = { _tag: 'A' as const, x: 0, y: 1 }

  it('does not assume a rule a stray field of a sibling member breaks', async () => {
    const state = Schema.Struct({ child, flag: Schema.Int.check(Schema.isLessThan(1)) }).pipe(
      Expr.refine($ => Opt.isNone($.child.y)),
    )
    expect(rootUnread(state)).toBe(1)
    expect(
      Expr.rulesOfExact(state)
        .unread.filter(Expr.isProjectedRead)
        .map(check => check.reads),
    ).toEqual([['child', 'y']])
    // A start holding member A's stray `y`, as above: no write stores it since #915.
    const loaded: typeof state.Type = { child: stored, flag: 0 }
    expect(Schema.is(state)(loaded)).toBe(true)
    const raise = Transition.make({
      state,
      input: Schema.Struct({}),
      when: ({ state }) => Opt.isSome(state.child.y),
      apply: ({ state }) => [Transition.set(state.flag, 1)],
    })
    expect(refusedInvalid(Transition.step(raise, loaded, {}))).toBe(true)
    expect(proves(Abstract.checkTransition(state, raise))).toBe(false)
    expect(proves(await Effect.runPromise(Prove.transition(state, raise, options)))).toBe(false)
  })

  it('keeps a rule that reads the field only once the tag selects a member declaring it', () => {
    // Under tag B only member B parses the value, and B declares `y`.
    const guarded = Schema.Struct({ child }).pipe(
      Expr.refine($ => Bool.or(Bool.not(Eq.is($.child._tag, 'B')), Num.gt($.child.y, 0))),
    )
    expect(rootUnread(guarded)).toBe(0)
    // Under tag A the read counts, and A parses `y` away.
    const wrongTag = Schema.Struct({ child }).pipe(
      Expr.refine($ => Bool.or(Bool.not(Eq.is($.child._tag, 'A')), Num.gt($.child.y, 0))),
    )
    expect(rootUnread(wrongTag)).toBe(1)
  })

  it('narrows by a tag test in an and, a conditional, or a match on the tag', () => {
    const both = Schema.Struct({ child }).pipe(
      Expr.refine($ => Bool.not(Bool.and(Eq.is($.child._tag, 'B'), Num.lte($.child.y, 0)))),
    )
    const when = Schema.Struct({ child }).pipe(
      Expr.refine($ =>
        Expr.when(Eq.is($.child._tag, 'B'), { then: Num.gt($.child.y, 0), else: true }),
      ),
    )
    const Shape = Schema.Union([
      Schema.TaggedStruct('Circle', { r: Schema.Int }),
      Schema.TaggedStruct('Square', { side: Schema.Int }),
    ])
    const matched = Schema.Struct({ shape: Shape }).pipe(
      Expr.refine($ => Expr.matchTags($.shape, { Circle: circle => Num.gt(circle.r, 0) }, true)),
    )
    expect([both, when, matched].map(rootUnread)).toEqual([0, 0, 0])
  })

  it('does not prove a rule as a goal from the stored field', async () => {
    // The root asks for a present `y`; the guard reads it in storage, the filter in A's view.
    const state = Schema.Struct({ child }).pipe(Expr.refine($ => Opt.isSome($.child.y)))
    const copy = Transition.make({
      state,
      input: Schema.Struct({ child }),
      when: ({ input }) => Opt.isSome(input.child.y),
      apply: ({ state, input }) => [Transition.set(state.child, input.child)],
    })
    const before = { child: { _tag: 'B' as const, y: 1 } }
    expect(Schema.is(state)(before)).toBe(true)
    expect(refusedInvalid(Transition.step(copy, before, { child: stored }))).toBe(true)
    expect(proves(Abstract.checkTransition(state, copy))).toBe(false)
    expect(proves(await Effect.runPromise(Prove.transition(state, copy, options)))).toBe(false)
  })
})

/** A seeded generator (mulberry32), so a failure names the seed that found it. */
const random = (seed: number) => {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (below: number) => Math.floor(next() * below)
  const pick = <A>(items: ReadonlyArray<A>): A => items[int(items.length)]!
  return { int, pick, bool: () => next() < 0.5 }
}

type Random = ReturnType<typeof random>

const MEMBERS: ReadonlyArray<Schema.Codec<Child>> = [XOnly, XMaybeY, XY]

const childOf = (rng: Random): Child =>
  rng.bool() ? { x: rng.int(5) - 2 } : { x: rng.int(5) - 2, y: rng.int(5) - 2 }

/** The second steps drawn: `z` from the field's presence either way, or `x` of the child. */
const secondSteps = (state: ReturnType<typeof stateOf>) => [
  zFromY(state, true),
  zFromY(state, false),
  Transition.make({
    state,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.child.x, 3)],
  }),
]

describe('generated: a proved step leaves a state Schema.is takes', () => {
  it('holds over drawn Schemas, accepted first steps and second steps', async () => {
    let checked = 0
    let provedAny = 0
    /** Where a checker proves `step`, each reached state it steps from is left valid. */
    const holds = async <I>(
      seed: number,
      state: ReturnType<typeof stateOf>,
      step: Transition.Transition<State, I, never>,
      reached: ReadonlyArray<State>,
      inputOf: () => I,
    ) => {
      const verdicts = [
        Abstract.checkTransition(state, step),
        await Effect.runPromise(Prove.transition(state, step, options)),
      ]
      if (!verdicts.some(proves)) return
      provedAny++
      for (const before of reached) {
        const after = Transition.run(step, before, inputOf())
        if (Result.isFailure(after)) continue
        checked++
        expect(
          Schema.is(state)(after.success),
          `seed ${seed}: ${JSON.stringify(before)} -> ${JSON.stringify(after.success)}`,
        ).toBe(true)
      }
    }
    for (let seed = 1; seed <= 24; seed++) {
      const rng = random(seed)
      const members = Array.from({ length: 1 + rng.int(3) }, () => rng.pick(MEMBERS))
      const state = stateOf(members, rng.bool())
      const valid = Schema.is(state)
      const first = put(state)
      // Drawn stored states, each a value the Schema takes, then each accepted first step from them.
      const drawn: Array<State> = []
      for (let i = 0; i < 12; i++) {
        const candidate = { child: childOf(rng), z: 1 + rng.int(3) }
        if (valid(candidate)) drawn.push(candidate)
      }
      const reached: Array<State> = [...drawn]
      for (const before of drawn) {
        const stepped = Transition.run(first, before, { v: childOf(rng) })
        if (Result.isSuccess(stepped) && valid(stepped.success)) reached.push(stepped.success)
      }
      await holds(seed, state, first, reached, () => ({ v: childOf(rng) }))
      for (const step of secondSteps(state)) await holds(seed, state, step, reached, () => ({}))
    }
    // The walk proves some steps and checks them on reached states, so it can fail.
    expect(provedAny).toBeGreaterThan(5)
    expect(checked).toBeGreaterThan(20)
  }, 120_000)
})

/** A value a signature may have, and whether each of its members declares `y`, so that no parse drops it. */
const VALUES: ReadonlyArray<{ readonly value: Schema.Codec<Child>; readonly keepsY: boolean }> = [
  { value: XOnly, keepsY: false },
  { value: XMaybeY, keepsY: true },
  { value: Schema.Union([XOnly, XY]), keepsY: false },
  { value: Schema.Union([XY, XMaybeY]), keepsY: true },
]

const ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
] as const

describe('generated: a rule in two parts at a key three signatures take (#939)', () => {
  it('is read by the last of them, or by a declared field alone, and what is proved holds', async () => {
    let proved = 0
    let checked = 0
    let unread = 0
    for (let seed = 1; seed <= 8; seed++) {
      const rng = random(seed)
      const drawn = [
        Schema.String,
        Schema.TemplateLiteral(['o_', Schema.String]),
        Schema.TemplateLiteral([Schema.String, '_a']),
      ].map(key => ({ key, ...rng.pick(VALUES) }))
      const field = rng.int(4) === 0 ? [rng.pick(VALUES)] : []
      const [when, otherwise] = rng.pick([
        [0, 1],
        [1, 0],
        [1, 1],
      ] as const)
      const present = rng.bool()
      const starts = Array.from({ length: 24 }, () => ({
        r: { o_a: childOf(rng) },
        z: rng.int(2),
      }))
      for (const order of ORDERS) {
        const signatures = order.map(at => drawn[at]!)
        const r: Schema.Codec<{ readonly [key: string]: Child }> = Schema.StructWithRest(
          field[0] === undefined ? Schema.Struct({}) : Schema.Struct({ o_a: field[0].value }),
          signatures.map(({ key, value }) => Schema.Record(key, value)),
        )
        const held = (y: Parameters<typeof Opt.isSome>[0]) =>
          present ? Opt.isSome(y) : Opt.isNone(y)
        const state = Schema.Struct({ r, z: Schema.Int }).pipe(
          Expr.refine($ => Bool.or(held($.r['o_a']!.y), Num.gt($.z, 0))),
        )
        const step = Transition.make({
          state,
          input: Schema.Struct({}),
          apply: ({ state }) => [
            Transition.set(
              state.z,
              Expr.when(held(state.r['o_a']!.y), { then: when, else: otherwise }),
            ),
          ],
        })
        const at = `seed ${seed}, order ${order.join()}`
        const { keepsY } = field[0] ?? signatures.at(-1)!
        expect(rootUnread(state), at).toBe(keepsY ? 0 : 1)
        unread += keepsY ? 0 : 1
        const verdicts = [
          Abstract.checkTransition(state, step),
          await Effect.runPromise(Prove.transition(state, step, options)),
        ]
        if (!verdicts.some(proves)) continue
        proved++
        for (const start of starts.filter(covers(state))) {
          checked++
          const after = Transition.step(step, start, {})
          expect(
            Result.isSuccess(after) && covers(state)(after.success.state),
            `${at}: ${JSON.stringify(start)}`,
          ).toBe(true)
        }
      }
    }
    // Some rules are read and some not, and the proofs meet starts, so the walk can fail.
    expect(unread).toBeGreaterThan(5)
    expect(proved).toBeGreaterThan(5)
    expect(checked).toBeGreaterThan(20)
  }, 120_000)
})
