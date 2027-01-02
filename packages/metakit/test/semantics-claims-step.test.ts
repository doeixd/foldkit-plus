/**
 * Rule 19 for `docs/semantics.md` §6 (a step) and §7 (the profile
 * `metakit/safe-int-k3@1`): one case per sentence that claims something, named
 * by the sentence. `pnpm mutate packages/metakit/test/semantics-claims-sections.mutations.ts`.
 */
import { readFileSync } from 'node:fs'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Eq,
  Expr,
  Node,
  Num,
  Opt,
  Ord,
  Path,
  Str,
  Transition,
  type Expression,
} from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Build from '@doeixd/metakit/build'
import * as Conformance from '@doeixd/metakit/conformance'
import { Money, Text } from '@doeixd/metakit/domain'
import * as Language from '@doeixd/metakit/language'

const MAX = Number.MAX_SAFE_INTEGER
const NoInput = Schema.Struct({})
const refusedNumber = Num.add(MAX, 1)

/** Opaque terms that record, in order, which of them evaluation ran. */
const recorder = () => {
  const reads: Array<string> = []
  const read = <A>(name: string, value: A) =>
    Expr.opaque({ name }, () => {
      reads.push(name)
      return value
    })
  return { reads, read }
}

const refusal = <S>(outcome: Result.Result<S, Transition.Refused>) =>
  Result.isFailure(outcome) ? outcome.failure : undefined

describe('the document', () => {
  // Sentence-level coverage cannot be read off the case names, which paraphrase; a new section can.
  it('has exactly the sections these claims files cover, so a section added to semantics.md fails here until it has cases', () => {
    const doc = readFileSync(new URL('../docs/semantics.md', import.meta.url), 'utf8')
    const sections = [...doc.matchAll(/^## (\d+)\. /gm)].map(([, number]) => number)
    expect(sections).toEqual(['1', '2', '3', '4', '5', '6', '7', '8'])
  })
})

describe('§6 a step', () => {
  const State = Schema.Struct({
    a: Schema.Int,
    b: Schema.Int,
    ready: Schema.NullOr(Schema.Boolean),
  })
  const start = { a: 1, b: 10, ready: true }

  it('a transition is one guarded step: the guard must be true, writes give a field its next value, emits are the records the step reports', () => {
    const t = Transition.make({
      state: State,
      input: NoInput,
      when: ({ state }) => state.ready,
      apply: ({ state }) => [Transition.set(state.a, 5)],
      emits: () => [Transition.emit('Done', { ok: true })],
    })
    const step = Result.getOrThrow(Transition.step(t, start, {}))
    expect(step.state).toEqual({ a: 5, b: 10, ready: true })
    expect(step.emitted).toEqual([{ _tag: 'Done', ok: true }])
    expect(Result.isFailure(Transition.step(t, { ...start, ready: false }, {}))).toBe(true)
  })

  it('every expression in a step reads the state before the step: no expression sees a write of the same step', () => {
    const t = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [
        Transition.set(state.a, Num.add(state.a, 1)),
        Transition.set(state.b, state.a),
      ],
      emits: ({ state }) => [Transition.emit('Saw', { a: state.a })],
    })
    const step = Result.getOrThrow(Transition.step(t, start, {}))
    expect(step.state).toMatchObject({ a: 2, b: 1 })
    expect(step.emitted).toEqual([{ _tag: 'Saw', a: 1 }])
  })

  describe('1. the input and the supplied values', () => {
    const Supplied = Transition.make({
      state: State,
      input: Schema.Struct({ by: Schema.Int }),
      supplied: { now: Schema.Int },
      when: () => false,
      apply: ({ state, input }) => [Transition.add(state.a, input.by)],
    })

    it('where the input is not a value of its Schema, the step refuses (Input)', () => {
      expect(refusal(Transition.run(Supplied, start, { by: 0.5 }, { now: 1 }))?.why._tag).toBe(
        'Input',
      )
    })

    it('the same for the supplied values against their Schema (Supplied)', () => {
      expect(refusal(Transition.run(Supplied, start, { by: 1 }, { now: 0.5 }))?.why._tag).toBe(
        'Supplied',
      )
    })

    it('this comes first: an invalid input is refused as Input before the guard is read', () => {
      expect(refusal(Transition.run(Supplied, start, { by: 0.5 }, { now: 1 }))?.why._tag).toBe(
        'Input',
      )
      expect(refusal(Transition.run(Supplied, start, { by: 1 }, { now: 1 }))?.why._tag).toBe(
        'Guard',
      )
    })

    it("a bundle's host has no Schema: it checks each slot value and refuses a call that fails as outside the profile", async () => {
      const Held = Schema.Struct({ n: Schema.Int })
      const bump = Transition.make({
        state: Held,
        input: NoInput,
        apply: ({ state }) => [Transition.add(state.n, 1)],
      })
      const bundle = await Effect.runPromise(
        Artifact.encodeTransitionBundle(bump, { profile: Language.safeIntK3 }),
      )
      if (bundle._tag !== 'Transition') throw new Error('expected a transition bundle')
      const [vector] = Conformance.bundleVectors(bump, bundle, [
        { state: { n: 0.5 }, input: {}, supplied: {} },
      ])
      expect(vector?.expected).toMatchObject({ outsideProfile: expect.any(String) })
    })
  })

  describe('2. the guard', () => {
    const guarded = (when: Expression<never, unknown>) =>
      Transition.make({
        state: State,
        input: NoInput,
        // @ts-expect-error a guard of any value, since a JavaScript caller may give one
        when: () => when,
        apply: ({ state }) => [Transition.set(state.a, 9)],
      })

    it('when is evaluated, and only an answer of exactly true lets the step go on', () => {
      expect(Result.isSuccess(Transition.run(guarded(Expr.lit(true)), start, {}))).toBe(true)
    })

    it.each([
      ['false', Expr.lit(false)],
      ['null', Expr.lit(null)],
    ])('%s refuses it as a guard not met (Guard)', (_, when) => {
      expect(refusal(Transition.run(guarded(when), start, {}))?.why._tag).toBe('Guard')
    })

    it('a refusal refuses it as a guard that itself refused (GuardRefused, which carries the refusal)', () => {
      const failure = refusal(Transition.run(guarded(Ord.gt(refusedNumber, 0)), start, {}))
      expect(failure?.why).toMatchObject({
        _tag: 'GuardRefused',
        refusal: { reason: 'unsafe-integer' },
      })
    })

    it('an answer that is not a boolean refuses it as GuardRefused, carrying an ill-typed refusal', () => {
      const failure = refusal(Transition.run(guarded(Expr.lit(1)), start, {}))
      expect(failure?.why).toMatchObject({ _tag: 'GuardRefused', refusal: { reason: 'ill-typed' } })
    })

    it('both read "transition guard evaluated to false": a guard that refuses does not hold, so it is a guard failure, not an evaluation refusal', () => {
      for (const when of [Expr.lit(false), Ord.gt(refusedNumber, 0), Expr.lit(1)]) {
        expect(refusal(Transition.run(guarded(when), start, {}))?.reason).toBe(
          'transition guard evaluated to false',
        )
      }
      expect(
        refusal(Transition.run(guarded(Ord.gt(refusedNumber, 0)), start, {}))?.why._tag,
      ).not.toBe('Evaluation')
    })
  })

  describe('3. the values', () => {
    it("every write's value is evaluated, in the order the writes are listed; then each emit in order", () => {
      const { reads, read } = recorder()
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: ({ state }) => [
          Transition.set(state.a, read('write a', 1)),
          Transition.set(state.b, read('write b', 2)),
        ],
        emits: () => [
          Transition.emit('First', { v: read('first', 1) }),
          Transition.emit('Second', { v: read('second', 2) }),
        ],
      })
      Result.getOrThrow(Transition.step(t, start, {}))
      expect(reads).toEqual(['write a', 'write b', 'first', 'second'])
    })

    it('an emit without a when always fires', () => {
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: () => [],
        emits: () => [Transition.emit('Always', {})],
      })
      expect(Result.getOrThrow(Transition.step(t, start, {})).emitted).toEqual([{ _tag: 'Always' }])
    })

    it.each([
      ['false', Expr.lit(false)],
      ['null', Expr.lit(null)],
    ])('an emit whose when is %s does not fire, and its fields are not evaluated', (_, when) => {
      const { reads, read } = recorder()
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: () => [],
        emits: () => [Transition.emit('Gated', { v: read('field', 1) }, { when })],
      })
      expect(Result.getOrThrow(Transition.step(t, start, {})).emitted).toEqual([])
      expect(reads).toEqual([])
    })

    it('an emit with a true when has its fields evaluated in order', () => {
      const { reads, read } = recorder()
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: () => [],
        emits: () => [
          Transition.emit('Gated', { x: read('x', 1), y: read('y', 2) }, { when: Expr.lit(true) }),
        ],
      })
      expect(Result.getOrThrow(Transition.step(t, start, {})).emitted).toEqual([
        { _tag: 'Gated', x: 1, y: 2 },
      ])
      expect(reads).toEqual(['x', 'y'])
    })

    it('a refusal met here is collected and evaluation goes on', () => {
      const { reads, read } = recorder()
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: ({ state }) => [
          Transition.set(state.a, refusedNumber),
          Transition.set(state.b, read('after the refusal', 1)),
        ],
        emits: () => [Transition.emit('E', { v: read('emit after', 1) })],
      })
      expect(Result.isFailure(Transition.step(t, start, {}))).toBe(true)
      expect(reads).toEqual(['after the refusal', 'emit after'])
    })

    it('a refused emit when is collected too, and the fields of an emit whose when refused are not evaluated', () => {
      const { reads, read } = recorder()
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: () => [],
        emits: () => [
          Transition.emit('E', { v: read('field', 1) }, { when: Ord.gt(refusedNumber, 0) }),
          Transition.emit('F', { v: read('next emit', 1) }),
        ],
      })
      const failure = refusal(Transition.step(t, start, {}))
      expect(failure?.why._tag).toBe('Evaluation')
      expect(reads).toEqual(['next emit'])
    })

    it('write values come before emits, which decides which refusal is first', () => {
      const writeRefusal = Num.add(MAX, 1)
      const emitRefusal = Num.add(MAX, 2)
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.a, writeRefusal)],
        emits: () => [Transition.emit('E', { v: emitRefusal })],
      })
      const failure = refusal(Transition.step(t, start, {}))
      expect(failure?.why).toMatchObject({ _tag: 'Evaluation' })
      expect(failure?.reason).toContain(`${MAX}, 1`)
    })
  })

  describe('4. the first refusal', () => {
    it('if any refusal was collected, the step refuses with the first one (Evaluation, which carries it) and applies no write', () => {
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: ({ state }) => [
          Transition.set(state.b, 99),
          Transition.set(state.a, Num.add(MAX, 1)),
        ],
      })
      const failure = refusal(Transition.run(t, start, {}))
      expect(failure?.why).toMatchObject({
        _tag: 'Evaluation',
        refusal: { reason: 'unsafe-integer' },
      })
      expect(start.b).toBe(10)
    })
  })

  describe('5. the writes', () => {
    const Profile = Schema.Struct({ name: Schema.String })
    const Held = Schema.Struct({
      id: Schema.Int,
      opt: Schema.Option(Profile),
      maybe: Schema.optionalKey(Profile),
      phase: Schema.Union([
        Schema.TaggedStruct('Closed', {}),
        Schema.TaggedStruct('Editing', { draft: Schema.String }),
      ]),
    })
    const base = { id: 1, opt: Option.none(), phase: { _tag: 'Closed' as const } }

    it('a write that fails is Unwritable, names the target, and refuses the whole step', () => {
      const t = Transition.make({
        state: Held,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.id, 2), Transition.set(state.maybe.name, 'x')],
      })
      const failure = refusal(Transition.run(t, base, {}))
      expect(failure?.why).toMatchObject({ _tag: 'Unwritable', target: ['maybe', 'name'] })
      expect(failure?.reason).toContain('"maybe.name"')
    })

    it('it checks against the state before the step that the write does not go to a field the variant held lacks', () => {
      const t = Transition.make({
        state: Held,
        input: NoInput,
        apply: ({ state }) => [Transition.set(Reflect.get(state.phase, 'draft'), 'x')],
      })
      expect(refusal(Transition.run(t, base, {}))?.why._tag).toBe('Unwritable')
    })

    it("nor write a union's tag alone to another variant", () => {
      const t = Transition.make({
        state: Held,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.phase._tag, 'Editing')],
      })
      expect(refusal(Transition.run(t, base, {}))?.why._tag).toBe('Unwritable')
    })

    it('and against the state the earlier writes left, that it does not go inside an Option', () => {
      const t = Transition.make({
        state: Held,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.opt.name, 'x')],
      })
      expect(
        refusal(Transition.run(t, { ...base, opt: Option.some({ name: 'a' }) }, {}))?.why,
      ).toMatchObject({ _tag: 'Unwritable', target: ['opt', 'name'] })
    })

    it('or under a field that holds no value', () => {
      const t = Transition.make({
        state: Held,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.maybe.name, 'x')],
      })
      expect(refusal(Transition.run(t, base, {}))?.why._tag).toBe('Unwritable')
      expect(Result.isSuccess(Transition.run(t, { ...base, maybe: { name: 'a' } }, {}))).toBe(true)
    })

    it('no write may go under another: Transition.make throws where two writes share a target or one target is under another', () => {
      expect(() =>
        Transition.make({
          state: Held,
          input: NoInput,
          apply: ({ state }) => [Transition.set(state.id, 1), Transition.set(state.id, 2)],
        }),
      ).toThrow()
      expect(() =>
        Transition.make({
          state: Held,
          input: NoInput,
          apply: ({ state }) => [
            Transition.set(state.maybe, { name: 'a' }),
            Transition.set(state.maybe.name, 'b'),
          ],
        }),
      ).toThrow()
    })
  })

  describe('6. the result', () => {
    it('the step gives the new state and the emitted records, each { _tag, …fields }', () => {
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: ({ state }) => [Transition.add(state.a, 1)],
        emits: ({ state }) => [Transition.emit('Added', { was: state.a, by: 1 })],
      })
      const step = Result.getOrThrow(Transition.step(t, start, {}))
      expect(step.state).toEqual({ a: 2, b: 10, ready: true })
      expect(step.emitted).toEqual([{ _tag: 'Added', was: 1, by: 1 }])
    })

    it('in JavaScript, a step that changes nothing gives back the very state object it was given', () => {
      const noop = Transition.make({
        state: State,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.a, state.a)],
      })
      // It makes no state (row 241), whether the caller built the one it was given or a step gave it.
      expect(Result.getOrThrow(Transition.step(noop, start, {})).state).toBe(start)
    })

    it('a write is a change by identity: 0 over -0 and an equal list from the input are, the list read from the place is not', () => {
      const Held = Schema.Struct({ n: Schema.Number, l: Schema.Array(Schema.Int) })
      const held = { n: -0, l: [1] }
      const after = (apply: 'n' | 'read' | 'input') =>
        Result.getOrThrow(
          Transition.step(
            Transition.make({
              state: Held,
              input: Schema.Struct({ l: Schema.Array(Schema.Int) }),
              apply: ({ state, input }) => [
                apply === 'n'
                  ? Transition.set(state.n, state.n)
                  : Transition.set(state.l, apply === 'read' ? state.l : input.l),
              ],
            }),
            held,
            { l: [1] },
          ),
        ).state
      expect(Object.is(after('n').n, 0)).toBe(true)
      expect(after('input')).not.toBe(held)
      expect(after('input')).toEqual(held)
      expect(after('read')).toBe(held)
    })
  })

  describe('what a step never or always does', () => {
    it('a step never evaluates ensures: it is for provers', () => {
      const { reads, read } = recorder()
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: ({ state }) => [Transition.add(state.a, 1)],
        ensures: () => read('ensures', true),
      })
      Result.getOrThrow(Transition.step(t, start, {}))
      expect(reads).toEqual([])
    })

    it('Transition.add(target, amount) is a write whose value is num.add(target, amount)', () => {
      const t = Transition.make({
        state: State,
        input: NoInput,
        apply: ({ state }) => [
          Transition.add(state.a, 3),
          Transition.set(state.b, Num.add(state.b, 3)),
        ],
      })
      const [add] = t.writes
      const { state } = Path.forSchema(Schema.Struct({ state: State }))
      expect(Node.key(Path.nodeOf(add!.value))).toBe(Node.key(Path.nodeOf(Num.add(state.a, 3))))
    })

    const Editing = Schema.TaggedStruct('Editing', {
      draft: Schema.String,
      note: Schema.optionalKey(Schema.String),
      count: Schema.Option(Schema.Int),
    })
    const Closed = Schema.TaggedStruct('Closed', {})
    const Phased = Schema.Struct({
      id: Schema.Int,
      saved: Schema.String,
      phase: Schema.Union([Closed, Editing]),
    })
    const phased = { id: 1, saved: 'old', phase: { _tag: 'Closed' as const } }

    it('Transition.replace(target, member, fields) is a write whose value is rec.make(fields, ...values)', () => {
      const t = Transition.make({
        state: Phased,
        input: NoInput,
        apply: ({ state }) => [
          Transition.replace(state.phase, Editing, { draft: state.saved, count: null }),
        ],
      })
      const value = Path.nodeOf(t.writes[0]!.value)
      expect(Node.$is('Call')(value) && 'id' in value.op && value.op.id).toBe('rec.make')
    })

    it('the record of the member fields: a literal field of the member (its tag) is the literal; an optional key not given is left out; an Option field is some of the value and none of null', () => {
      const t = Transition.make({
        state: Phased,
        input: NoInput,
        apply: ({ state }) => [
          Transition.replace(state.phase, Editing, { draft: state.saved, count: null }),
        ],
      })
      expect(Result.getOrThrow(Transition.run(t, phased, {})).phase).toEqual({
        _tag: 'Editing',
        draft: 'old',
        count: Option.none(),
      })
      const counted = Transition.make({
        state: Phased,
        input: NoInput,
        apply: ({ state }) => [
          Transition.replace(state.phase, Editing, {
            draft: state.saved,
            note: 'n',
            count: 2,
          }),
        ],
      })
      expect(Result.getOrThrow(Transition.run(counted, phased, {})).phase).toEqual({
        _tag: 'Editing',
        draft: 'old',
        note: 'n',
        count: Option.some(2),
      })
    })

    it('refused where any value is', () => {
      const t = Transition.make({
        state: Phased,
        input: NoInput,
        apply: ({ state }) => [
          Transition.replace(state.phase, Editing, {
            draft: Str.concat('x\u0000', ''),
            count: null,
          }),
        ],
      })
      expect(refusal(Transition.run(t, phased, {}))?.why._tag).toBe('Evaluation')
    })
  })
})

// §7: the profile.

const profile = Language.safeIntK3
const Env = {
  n: Schema.Int,
  m: Schema.NullOr(Schema.Int),
  s: Schema.String,
  flag: Schema.Boolean,
  status: Schema.Literals(['open', 'frozen']),
}

describe('§7 the profile metakit/safe-int-k3@1', () => {
  const unsupported = (expr: Expression<never, unknown>) =>
    Language.readiness(expr, profile).unsupportedNodes

  it('a profile is a named fragment, and there is one: metakit/safe-int-k3@1 (Language.safeIntK3)', () => {
    expect(profile.id).toBe('metakit/safe-int-k3@1')
  })

  it('Language.readiness(expr, Language.safeIntK3) reports, at each node path, what in an expression is outside it', () => {
    const report = Language.readiness(
      Expr.in(Env, ({ n }) => Num.add(n, 1.5)),
      profile,
    )
    expect(report.unsupportedNodes.map(({ path }) => path)).toEqual(['$.args[1]'])
  })

  it('values: integers within ±(2^53−1), booleans, text and null are admitted', () => {
    for (const expr of [
      Expr.lit(MAX),
      Expr.lit(-MAX),
      Expr.lit(true),
      Expr.lit('a'),
      Expr.lit(null),
    ]) {
      expect(unsupported(expr)).toEqual([])
    }
    expect(unsupported(Expr.lit(MAX + 1)).length).toBe(1)
  })

  it('integer arithmetic past the range refuses (unsafe-integer); it does not wrap', () => {
    expect(Expr.evalResult(Num.add(MAX, 1), {})).toMatchObject({
      failure: { reason: 'unsafe-integer' },
    })
    expect(Expr.evalResult(Num.mul(MAX, 2), {})).toMatchObject({
      failure: { reason: 'unsafe-integer' },
    })
  })

  it('nodes: Lit, Path, Call, If and Match, no fold, no call of a custom operation, and no JavaScript', async () => {
    expect(profile.nodes).toEqual(['Lit', 'Path', 'Call', 'If', 'Match'])
    const folded = Expr.in({ xs: Schema.Array(Schema.Int) }, ({ xs }) =>
      Arr.any(xs, x => Ord.gt(x, 0)),
    )
    expect(unsupported(folded).length).toBe(1)
    expect(
      unsupported(
        Expr.in(Env, ({ n }) =>
          Num.add(
            n,
            Expr.opaque({}, () => 1),
          ),
        ),
      ),
    ).toHaveLength(1)
  })

  it('operators (27): every core operator except num.div, num.rem, num.mulScaled, eq.in, eq.among the list, set and time operators, and those of a record or a place', () => {
    expect(profile.operators).toHaveLength(27)
    const all = Object.keys(Build.coreOps).filter(Build.isCoreOpId)
    const admitted = new Set<string>(profile.operators)
    const outside = all.filter(id => !admitted.has(id))
    for (const id of ['num.div', 'num.rem', 'num.mulScaled', 'eq.in', 'eq.among']) {
      expect(outside).toContain(id)
    }
    for (const id of outside) {
      const family = id.split('.')[0]!
      expect(['arr', 'set', 'time', 'rec', 'value', 'eq', 'num']).toContain(family)
    }
  })

  it('Eq.isNot is bool.not over eq.is, so it is in', () => {
    const term = Expr.in(Env, ({ s }) => Eq.isNot(s, 'a'))
    const node = Path.nodeOf(term)
    expect(Node.$is('Call')(node) && 'id' in node.op && node.op.id).toBe('bool.not')
    expect(unsupported(term)).toEqual([])
  })

  it('bundles.md lists the 27 with their argument counts', () => {
    const doc = readFileSync(new URL('../docs/bundles.md', import.meta.url), 'utf8')
    const line = doc.split('\n').find(l => l.startsWith('- **Operators (27):**'))!
    const listed = [
      ...line.slice(0, line.indexOf('`Eq.isNot`')).matchAll(/`([a-z]+\.[A-Za-z]+)`/g),
    ].map(([, id]) => id!)
    expect(listed.sort()).toEqual([...profile.operators].sort())
    const unary = [
      'bool.not',
      'null.isNull',
      'num.neg',
      'str.len',
      'str.lowerAscii',
      'str.trim',
      'str.upperAscii',
    ]
    for (const id of profile.operators) {
      expect(Build.coreArity[id]).toBe(unary.includes(id) ? 1 : 2)
    }
  })

  it('writes: set, and add', async () => {
    const Held = Schema.Struct({ n: Schema.Int })
    const set = Transition.make({
      state: Held,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    const add = Transition.make({
      state: Held,
      input: NoInput,
      apply: ({ state }) => [Transition.add(state.n, 1)],
    })
    for (const transition of [set, add]) {
      expect(
        Result.isSuccess(
          await Effect.runPromise(
            Effect.result(Artifact.encodeTransitionBundle(transition, { profile })),
          ),
        ),
      ).toBe(true)
    }
    const Listed = Schema.Struct({ xs: Schema.Array(Schema.Int) })
    const append = Transition.make({
      state: Listed,
      input: NoInput,
      apply: ({ state }) => [Transition.append(state.xs, 1)],
    })
    const refused = await Effect.runPromise(
      Effect.flip(Artifact.encodeTransitionBundle(append, { profile })),
    )
    expect(refused._tag).toBe('BundleRefusedError')
  })

  it('size: each expression at most 64 deep and of size 2,048, the artifact codec default limits', async () => {
    expect(profile.limits).toMatchObject({ maxDepth: 64, maxNodes: 2048 })
    expect(profile.limits).toMatchObject({
      maxDepth: Artifact.DEFAULT_LIMITS.maxDepth,
      maxNodes: Artifact.DEFAULT_LIMITS.maxNodes,
    })
    const env = { n: Schema.Int }
    const nested = (depth: number) =>
      Expr.in(env, ({ n }) => {
        let term = Num.neg(n)
        for (let i = 0; i < depth; i++) term = Num.neg(term)
        return term
      })
    const encode = (depth: number) =>
      Effect.runPromise(Effect.result(Artifact.encodeExprBundle(nested(depth), { env, profile })))
    expect(Result.isSuccess(await encode(60))).toBe(true)
    expect(Result.isFailure(await encode(70))).toBe(true)
  })

  describe('what a path may read', () => {
    /** A bundle of `x is null`, which reads the path `x` whatever its Schema. */
    const readable = (schema: Schema.Top) => {
      const env = { x: schema }
      return Effect.runPromise(
        Effect.result(
          Artifact.encodeExprBundle(
            Expr.in(env, ({ x }) => Opt.isNone(x)),
            { env, profile },
          ),
        ),
      )
    }

    it.each([
      ['an integer', Schema.Int],
      ['an integer annotated, as Money is', Money.make('USD')],
      ['a boolean', Schema.Boolean],
      ['text', Schema.String],
      ['Text.schema', Text.schema],
      ['a set of string literals', Schema.Literals(['a', 'b'])],
      ['an integer that may be null', Schema.NullOr(Schema.Int)],
      ['text that may be null', Schema.NullOr(Schema.String)],
    ] as ReadonlyArray<readonly [string, Schema.Top]>)('admits %s', async (_, schema) => {
      expect(Result.isSuccess(await readable(schema))).toBe(true)
    })

    it("admits a union's tag", async () => {
      const env = {
        phase: Schema.Union([
          Schema.TaggedStruct('A', {}),
          Schema.TaggedStruct('B', { n: Schema.Int }),
        ]),
      }
      const bundle = await Effect.runPromise(
        Effect.result(
          Artifact.encodeExprBundle(
            Expr.in(env, ({ phase }) => Eq.is(phase._tag, 'A')),
            { env, profile },
          ),
        ),
      )
      expect(Result.isSuccess(bundle)).toBe(true)
    })

    it.each([
      ['a number without the integer check', Schema.Number],
      ['a list', Schema.Array(Schema.Int)],
      ['a struct whole', Schema.Struct({ a: Schema.Int })],
      ['an Option', Schema.Option(Schema.Int)],
      ['a range', Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))],
      ['a pattern', Schema.String.check(Schema.isPattern(/^a/))],
      ['a length', Schema.String.check(Schema.isMaxLength(3))],
    ] as ReadonlyArray<readonly [string, Schema.Top]>)(
      'refuses %s when the bundle is written',
      async (_, schema) => {
        expect(Result.isFailure(await readable(schema))).toBe(true)
      },
    )
  })

  describe('the profile is narrower than MetaKit, and says so', () => {
    const slot = (kind: 'int' | 'bool' | 'text', extra: object = {}) => ({
      path: ['x'],
      kind,
      nullable: false,
      ...extra,
    })
    const problem = (s: ReturnType<typeof slot>, value: unknown) =>
      Option.isSome(Conformance.slotProblem(s, value))

    it('a host refuses a call where a value is not its slot kind or nullability', () => {
      expect(problem(slot('int'), 'a')).toBe(true)
      expect(problem(slot('bool'), 1)).toBe(true)
      expect(problem(slot('text'), 1)).toBe(true)
      expect(problem(slot('int'), null)).toBe(true)
      expect(problem(slot('int', { nullable: true }), null)).toBe(false)
    })

    it('every integer is within the safe range', () => {
      expect(problem(slot('int'), MAX)).toBe(false)
      expect(problem(slot('int'), MAX + 1)).toBe(true)
      expect(problem(slot('int'), 0.5)).toBe(true)
    })

    it('every text has no NUL and no lone surrogate', () => {
      expect(problem(slot('text'), 'a\u0000')).toBe(true)
      expect(problem(slot('text'), '\uD800')).toBe(true)
      expect(problem(slot('text'), 'ok \u{1F600}')).toBe(false)
    })

    it('a slot with a set of literals holds one of them', () => {
      const literals = slot('text', { literals: ['a', 'b'] })
      expect(problem(literals, 'a')).toBe(false)
      expect(problem(literals, 'c')).toBe(true)
    })

    it('MetaKit itself is wider on NUL, while normalizing lone surrogates to U+FFFD at ingress', () => {
      const { s } = Path.forEnv({ s: Schema.String })
      expect(Expr.evaluate(s, { s: 'a\u0000' })).toBe('a\u0000')
      expect(Expr.evaluate(s, { s: '\uD800' })).toBe('\uFFFD')
    })

    it('a read that carries no Schema opens an Option at every level, and well-forms text in a value and a key', () => {
      const read = Expr.fromNode<unknown, unknown>(
        Node.Path({ segments: ['a'], ast: Option.none() }),
      )
      expect(Expr.evaluate(read, { a: Option.some(Option.some(1)) })).toBe(1)
      expect(Expr.evaluate(read, { a: [{ '\uD800': '\uD800' }] })).toEqual([{ '\uFFFD': '\uFFFD' }])
    })

    it('a text literal holding a NUL is refused when the bundle is written; a lone surrogate in one is U+FFFD already', async () => {
      const written = (text: string) => {
        const term = Expr.in(Env, ({ s }) => Str.concat(s, text))
        return Effect.runPromise(
          Effect.result(Artifact.encodeExprBundle(term, { env: Env, profile })),
        )
      }
      expect(Result.isFailure(await written('a\u0000'))).toBe(true)
      expect(await written('\uD800')).toEqual(await written('\uFFFD'))
      expect(Result.isSuccess(await written('\uD800'))).toBe(true)
    })

    it('a host reads a -0 slot value as 0, as every path read does', () => {
      const { n } = Path.forEnv({ n: Schema.Int })
      expect(Object.is(Expr.evaluate(n, { n: -0 }), 0)).toBe(true)
    })
  })

  describe('so a call inside the profile has few outcomes', () => {
    const corpus = JSON.parse(
      readFileSync(new URL('./fixtures/safe-int-k3.corpus.json', import.meta.url), 'utf8'),
    ) as { cases: ReadonlyArray<{ vectors: ReadonlyArray<{ expected: Record<string, unknown> }> }> }
    const vectors = corpus.cases.flatMap(each => each.vectors.map(v => v.expected))

    it('the corpus holds 7,339 calls', () => {
      expect(vectors).toHaveLength(7339)
    })

    it('an expression gives a value, null, or a refusal; only unsafe-integer occurs as a reason in the corpus', () => {
      const reasons = new Set<unknown>()
      for (const expected of vectors) {
        if ('refused' in expected) reasons.add(expected['refused'])
        if (expected['step'] === 'refused' && expected['reason'] !== 'unwritable') {
          reasons.add(expected['reason'])
        }
        if (expected['step'] === 'guard' && 'refused' in expected) reasons.add(expected['refused'])
      }
      expect([...reasons]).toEqual(['unsafe-integer'])
    })

    it('the corpus records each step outcome as shown: guard, guard refused, refused, unwritable, ok', () => {
      const shapes = new Set(
        vectors.flatMap(expected => {
          if (expected['step'] === 'guard')
            return ['refused' in expected ? 'guard refused' : 'guard']
          if (expected['step'] === 'refused')
            return [expected['reason'] === 'unwritable' ? 'unwritable' : 'evaluation']
          if (expected['step'] === 'ok') return ['ok']
          return []
        }),
      )
      expect([...shapes].sort()).toEqual([
        'evaluation',
        'guard',
        'guard refused',
        'ok',
        'unwritable',
      ])
      const ok = vectors.find(expected => expected['step'] === 'ok')!
      expect(Object.keys(ok).sort()).toEqual(['emitted', 'step', 'writes'])
    })

    it("an expression's call is { value } or { refused }, and a call the host refuses is { outsideProfile }", () => {
      const keys = new Set(
        vectors.filter(expected => !('step' in expected)).map(expected => Object.keys(expected)[0]),
      )
      expect([...keys].sort()).toEqual(['outsideProfile', 'refused', 'value'])
    })

    it('Transition.Why maps to the outcome: Guard, GuardRefused, Evaluation, Unwritable', () => {
      const Held = Schema.Struct({ n: Schema.Int, m: Schema.NullOr(Schema.Int) })
      const t = Transition.make({
        state: Held,
        input: NoInput,
        when: ({ state }) => Ord.gt(Num.add(state.n, 0), 0),
        apply: ({ state }) => [Transition.add(state.n, state.n), Transition.set(state.m, state.n)],
        emits: ({ state }) => [Transition.emit('E', { n: state.n })],
      })
      return Effect.runPromise(Artifact.encodeTransitionBundle(t, { profile })).then(bundle => {
        if (bundle._tag !== 'Transition') throw new Error('expected a transition bundle')
        const run = (n: number) =>
          Conformance.bundleVectors(t, bundle, [
            { state: { n, m: null }, input: {}, supplied: {} },
          ])[0]!.expected
        expect(run(0)).toEqual({ step: 'guard' })
        expect(run(MAX)).toEqual({ step: 'refused', reason: 'unsafe-integer' })
        expect(run(3)).toEqual({ step: 'ok', writes: [6, 3], emitted: [{ tag: 'E', fields: [3] }] })
      })
    })

    it('a guard that refused is { step: guard, refused: reason }', () => {
      const Held = Schema.Struct({ n: Schema.Int })
      const t = Transition.make({
        state: Held,
        input: NoInput,
        when: ({ state }) => Ord.gt(Num.add(state.n, 1), 0),
        apply: ({ state }) => [Transition.add(state.n, 1)],
      })
      return Effect.runPromise(Artifact.encodeTransitionBundle(t, { profile })).then(bundle => {
        if (bundle._tag !== 'Transition') throw new Error('expected a transition bundle')
        const [vector] = Conformance.bundleVectors(t, bundle, [
          { state: { n: MAX }, input: {}, supplied: {} },
        ])
        expect(vector?.expected).toEqual({ step: 'guard', refused: 'unsafe-integer' })
      })
    })

    it('a write the state can stop states in requires what it needs of the state, so a host decides unwritable from the slots alone', async () => {
      const Profile = Schema.Struct({ name: Schema.String })
      const Held = Schema.Struct({ id: Schema.Int, maybe: Schema.NullOr(Profile) })
      const t = Transition.make({
        state: Held,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.maybe.name, 'x')],
      })
      const bundle = await Effect.runPromise(Artifact.encodeTransitionBundle(t, { profile }))
      if (bundle._tag !== 'Transition') throw new Error('expected a transition bundle')
      expect(bundle.writes[0]?.requires).toBeDefined()
      const run = (maybe: { name: string } | null) =>
        Conformance.bundleVectors(t, bundle, [
          { state: { id: 1, maybe }, input: {}, supplied: {} },
        ])[0]!.expected
      expect(run(null)).toEqual({ step: 'refused', reason: 'unwritable' })
      expect(run({ name: 'a' })).toMatchObject({ step: 'ok' })
    })

    it('a write whose requirement no slot can read is outside the profile and refused when the bundle is written', async () => {
      const Held = Schema.Struct({ opt: Schema.Option(Schema.Struct({ name: Schema.String })) })
      const t = Transition.make({
        state: Held,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.opt.name, 'x')],
      })
      const error = await Effect.runPromise(
        Effect.flip(Artifact.encodeTransitionBundle(t, { profile })),
      )
      expect(error._tag).toBe('BundleRefusedError')
    })
  })

  it('a Match on unrestricted text admits an unlisted subject and refuses it as unmatched', async () => {
    const env = { status: Schema.String }
    const term = Expr.in(env, ({ status }) => Expr.match(status, { open: 1 }))
    const bundle = await Effect.runPromise(Artifact.encodeExprBundle(term, { env, profile }))
    expect(Conformance.slotProblem(bundle.slots[0]!, 'other')).toEqual(Option.none())
    expect(
      Conformance.bundleVectors(term, bundle, [{ status: 'open' }, { status: 'other' }]),
    ).toEqual([
      { slots: ['open'], expected: { value: 1 } },
      { slots: ['other'], expected: { refused: 'unmatched' } },
    ])
  })

  it('a Match on a set of literals excludes an unlisted subject at the slot', async () => {
    const env = { status: Schema.Literals(['open', 'frozen']) }
    const term = Expr.in(env, ({ status }) => Expr.match(status, { open: 1, frozen: 2 }))
    const bundle = await Effect.runPromise(Artifact.encodeExprBundle(term, { env, profile }))
    const slot = bundle.slots[0]!
    expect(Conformance.slotProblem(slot, 'open')).toEqual(Option.none())
    expect(Option.getOrThrow(Conformance.slotProblem(slot, 'other'))).toContain('is not one of')
    expect(Expr.evalResult(term, { status: 'open' })).toEqual(Result.succeed(1))
  })
})
