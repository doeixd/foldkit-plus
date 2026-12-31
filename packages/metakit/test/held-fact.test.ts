/**
 * The Held fact (`passes/held.ts`): what it claims of where a step's values
 * hold Options, declared sets and keyed lists holds on every generated run of
 * `Transition.step` (`Law.sound`), over transitions whose write plans reach
 * every hold-plan shape; it is worked out once per annotated definition; and
 * no lowering works it out a second way.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Sets, Transition } from '@doeixd/metakit'
import { isRefusal } from '../src/nodeOps.js'
import { valuesForSchema } from '@doeixd/metakit/conformance'
import * as Machine from '@doeixd/metakit/machine'
import { Pass } from '@doeixd/metakit/pass'
import { Law } from '@doeixd/metakit/pass/laws'
import { annotateTransitionPass, jsMachinePipeline } from '../src/compileJsPipeline.js'
import { isTable } from '../src/keyedTable.js'
import { heldOfMachine, heldOfTransition, type TransitionHeld } from '../src/passes/held.js'
import * as Pipeline from '../src/passes/pipeline.js'
import type { Transition as TransitionOf } from '../src/transitionShape.js'
import { receiverOnly, HoldPlan } from '../src/writeHolds.js'

const Item = Schema.Struct({ id: Schema.String, note: Schema.Option(Schema.String) })
const Shape = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal('A'), x: Schema.Option(Schema.Int) }),
  Schema.Struct({ _tag: Schema.Literal('B'), x: Schema.Int }),
])
const State = Schema.Struct({
  plain: Schema.Int,
  opt: Schema.Option(Schema.Int),
  maybe: Schema.optionalKey(Schema.Option(Schema.String)),
  items: Arr.keyed(Item, each => each.id),
  tags: Sets.of(Schema.String),
  list: Schema.Array(Schema.Option(Schema.Int)),
  box: Schema.Struct({ inner: Schema.Option(Schema.Int), count: Schema.Int }),
  shape: Shape,
  either: Schema.Union([
    Schema.Struct({ a: Schema.Option(Schema.Int) }),
    Schema.Array(Schema.Option(Schema.Int)),
  ]),
})
const NoInput = Schema.Struct({})

/** Each case writes one place of the state back onto itself, so its step must hold it again. */
const Opt = Transition.make({
  state: State,
  input: NoInput,
  apply: ({ state }) => [Transition.set(state.opt, state.opt)],
})
const Box = Transition.make({
  state: State,
  input: NoInput,
  apply: ({ state }) => [Transition.set(state.box, state.box)],
})
const transitions = [
  Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.plain, state.plain)],
  }),
  Opt,
  Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.maybe, state.maybe)],
  }),
  Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.items, state.items)],
  }),
  Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.tags, state.tags)],
  }),
  Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.list, state.list)],
  }),
  Box,
  Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.shape, state.shape)],
  }),
  Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.either, state.either)],
  }),
  Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.shape.x, state.shape.x)],
  }),
  Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.box.inner, state.box.inner)],
  }),
]

const states = valuesForSchema(State, { count: 60 }).values

const refuseLoudly = (detail: string): never => {
  throw new Error(detail)
}

/** The value `segments` reach from `root`, through `Some`; none past a `None` or a missing key. */
const valueAt = (root: unknown, segments: ReadonlyArray<string>): Option.Option<unknown> => {
  let current: unknown = root
  for (const segment of segments) {
    if (Option.isOption(current)) {
      if (Option.isNone(current)) return Option.none()
      current = current.value
    }
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) {
      return Option.none()
    }
    current = (current as Readonly<Record<string, unknown>>)[segment]
  }
  return Option.some(current)
}

/** Whether `value` holds an Option, a keyed table or a set anywhere inside. */
const holdsAnyForm = (value: unknown): boolean => {
  if (Option.isOption(value) || isTable(value) || value instanceof Set) return true
  if (value === null || typeof value !== 'object') return false
  return Object.values(value).some(holdsAnyForm)
}

const tagOf = (value: unknown, tag: string): unknown =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[tag] : undefined

/** Where `value` breaks what `plan` says it holds; `state` is the whole state, for `ByVariant`. */
const breaks = (plan: HoldPlan, value: unknown, state: unknown): Option.Option<string> =>
  HoldPlan.$match(plan, {
    Recur: receiverOnly,
    Absence: ({ inner }) =>
      value === null || Option.isNone(inner) ? Option.none() : breaks(inner.value, value, state),
    Option: ({ inner, onlyIfOption }) => {
      if (onlyIfOption === true || value === undefined) return Option.none()
      if (!Option.isOption(value)) return Option.some('an Option the step stored unwrapped')
      return Option.isSome(value) && Option.isSome(inner)
        ? breaks(inner.value, value.value, state)
        : Option.none()
    },
    Keyed: ({ row }) => {
      if (!isTable(value)) return Option.some('a keyed list the step stored as an array')
      if (Option.isNone(row)) return Option.none()
      return Option.firstSomeOf(value.toArray().map(each => breaks(row.value, each, state)))
    },
    Set: () => (value instanceof Set ? Option.none() : Option.some('a set the step did not hold')),
    Array: ({ elements, rest }) =>
      Array.isArray(value)
        ? Option.firstSomeOf(
            value.map((each, index) =>
              Option.flatMap(index < elements.length ? elements[index]! : rest, inner =>
                breaks(inner, each, state),
              ),
            ),
          )
        : Option.none(),
    Fields: ({ fields, rest, known }) => {
      if (value === null || typeof value !== 'object') return Option.none()
      const record = value as Readonly<Record<PropertyKey, unknown>>
      const named = fields.map(([name, inner]) =>
        Object.hasOwn(record, name) ? breaks(inner, record[name], state) : Option.none(),
      )
      const others = Object.keys(record)
        .filter(key => !known.has(key) && !fields.some(([name]) => name === key))
        .map(key => {
          const held = rest.at(key)
          if (isRefusal(held)) return Option.some(held.detail)
          return Option.flatMap(held ?? Option.none(), inner => breaks(inner, record[key], state))
        })
      return Option.firstSomeOf([...named, ...others])
    },
    Variants: ({ tag, members }) => {
      const member = members.find(([variant]) => Object.is(variant, tagOf(value, tag)))
      return member === undefined ? Option.none() : breaks(member[1], value, state)
    },
    ByVariant: ({ at, tag, members }) => {
      const variant = Option.map(valueAt(state, at), union => tagOf(union, tag))
      const member = members.find(([each]) => Option.exists(variant, v => Object.is(v, each)))
      return member === undefined ? Option.none() : breaks(member[1], value, state)
    },
    Union: ({ members }) =>
      members.some(member => Option.isNone(breaks(member, value, state)))
        ? Option.none()
        : Option.some('a value no member of the union plan holds'),
  })

/** Every hold-plan shape inside `plan`, counted into `seen`. */
const countShapes = (plan: HoldPlan, seen: Map<HoldPlan['_tag'], number>): void => {
  seen.set(plan._tag, (seen.get(plan._tag) ?? 0) + 1)
  HoldPlan.$match(plan, {
    Recur: receiverOnly,
    Absence: ({ inner }) => Option.map(inner, each => countShapes(each, seen)),
    Option: ({ inner }) => Option.map(inner, each => countShapes(each, seen)),
    Keyed: ({ row }) => Option.map(row, each => countShapes(each, seen)),
    Set: ({ element }) => Option.map(element, each => countShapes(each, seen)),
    Array: ({ elements, rest }) => {
      for (const each of [...elements, rest]) Option.map(each, inner => countShapes(inner, seen))
    },
    Fields: ({ fields, rest }) => {
      for (const [, inner] of fields) countShapes(inner, seen)
      for (const { plan } of rest.signatures) if (Option.isSome(plan)) countShapes(plan.value, seen)
    },
    Variants: ({ members }) => members.forEach(([, inner]) => countShapes(inner, seen)),
    ByVariant: ({ members }) => members.forEach(([, inner]) => countShapes(inner, seen)),
    Union: ({ members }) => members.forEach(inner => countShapes(inner, seen)),
  })
}

type AnyTransition = TransitionOf<unknown, unknown, unknown, unknown>

/**
 * What the Held fact of a transition says that a run of its step breaks: a
 * position the fact says holds no Option that does, or a written value the
 * step stored in another form than the write's plan says.
 */
const violation =
  (
    heldOf: (annotated: Pass.Annotated<AnyTransition>) => TransitionHeld,
    ran: Map<unknown, number> = new Map(),
  ) =>
  (annotated: Pass.Annotated<AnyTransition>, before: unknown): Option.Option<string> => {
    const transition = annotated.definition
    const held = heldOf(annotated)
    const stepped = Transition.step(transition, before, {})
    if (Result.isFailure(stepped)) return Option.none()
    ran.set(transition, (ran.get(transition) ?? 0) + 1)
    for (const write of transition.writes) {
      const at = held.write(write, refuseLoudly)
      for (const [depth, mayHoldOption] of at.options.entries()) {
        const value = valueAt(before, write.target.slice(0, depth))
        if (!mayHoldOption && Option.exists(value, Option.isOption)) {
          return Option.some(`an Option at depth ${depth} of ${write.target.join('.')}`)
        }
      }
      const stored = valueAt(stepped.success.state, write.target)
      const broken = Option.match(at.plan, {
        onNone: () =>
          Option.exists(stored, holdsAnyForm)
            ? Option.some('a held form where the write holds none')
            : Option.none(),
        onSome: plan => Option.flatMap(stored, value => breaks(plan, value, stepped.success.state)),
      })
      if (Option.isSome(broken)) return Option.some(`${write.target.join('.')}: ${broken.value}`)
    }
    return Option.none()
  }

const cases = transitions.map(input => ({ input, envs: states }))

describe('the Held fact of a transition', () => {
  it('is sound against Transition.step, and its write plans reach every hold-plan shape', () => {
    const seen = new Map<HoldPlan['_tag'], number>()
    for (const transition of transitions) {
      const held = Pass.annotate(transition).fact(heldOfTransition)
      for (const write of transition.writes) {
        Option.map(held.write(write, refuseLoudly).plan, plan => countShapes(plan, seen))
      }
    }
    const shapes: ReadonlyArray<HoldPlan['_tag']> = [
      'Option',
      'Keyed',
      'Set',
      'Array',
      'Fields',
      'Variants',
      'ByVariant',
      'Union',
    ]
    expect(shapes.filter(shape => (seen.get(shape) ?? 0) === 0)).toEqual([])

    const ran = new Map<unknown, number>()
    const outcome = Law.sound({
      pass: annotateTransitionPass,
      cases,
      check: violation(annotated => annotated.fact(heldOfTransition), ran),
    })
    expect(Result.isSuccess(outcome)).toBe(true)
    expect(Result.getOrThrow(outcome).checked).toBe(transitions.length * states.length)
    // A step that refused shows nothing of what it holds: every case must have run.
    expect(transitions.filter(transition => (ran.get(transition) ?? 0) === 0)).toEqual([])
  })

  it('fails the law where it says a write holds nothing its step holds', () => {
    const forgetful = Pass.fact<AnyTransition, TransitionHeld>({
      id: 'test.held.forgetful',
      version: 1,
      of: transition => {
        const real = heldOfTransition.of(transition)
        return {
          ...real,
          write: (write, refuse) => ({ ...real.write(write, refuse), plan: Option.none() }),
        }
      },
    })
    const outcome = Law.sound({
      pass: annotateTransitionPass,
      cases,
      check: violation(annotated => annotated.fact(forgetful)),
    })
    expect(Result.isFailure(outcome)).toBe(true)
  })

  it('holds each write by the plan its step runs, through a lift and Machine.each', () => {
    const Board = Schema.Struct({ left: State, rows: Arr.keyed(Item, each => each.id) })
    const $ = Path.from(Board)
    const child = Machine.make({ state: State, transitions: { Opt } })
    const rowChild = Machine.make({
      state: Item,
      transitions: {
        Note: Transition.make({
          state: Item,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.note, state.note)],
        }),
      },
    })
    const board = Machine.compose({
      state: Board,
      transitions: {},
      children: { Left: Machine.lift($.left, child), Row: Machine.each($.rows, rowChild) },
    })
    const held = Pass.annotate(board).fact(heldOfMachine)
    const arms = Object.values(board.transitions)
    expect(arms.length).toBe(2)
    for (const arm of arms) {
      for (const write of arm.writes) {
        const recorded = write.holds ?? write.optionHold
        expect(recorded?.held).toBeDefined()
        expect(Option.getOrUndefined(held.arm(arm).write(write, refuseLoudly).plan)).toBe(
          recorded?.held,
        )
      }
    }
  })

  it('holds a row field Machine.each writes by the plan the child write carries, not one of its own', () => {
    // The arm's own state admits a null beside the undefined its machine's admits alone, so a null
    // written over a value is stored as a null by the arm's plan and as undefined by the row's.
    const Wide = Schema.Struct({ id: Schema.String, f: Schema.NullishOr(Sets.of(Schema.String)) })
    const Row = Schema.Struct({ id: Schema.String, f: Schema.UndefinedOr(Sets.of(Schema.String)) })
    const Rows = Schema.Struct({ rows: Arr.keyed(Row, each => each.id) })
    const Clear = Transition.make({
      state: Wide,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.f, null)],
    })
    const child = Machine.make({ state: Row, transitions: { Clear } })
    const lifted = Machine.each(Path.from(Rows).rows, child).transitions.Clear
    const invalid = { failure: { why: { _tag: 'Invalid' } } }
    expect(
      Transition.step(child.transitions.Clear, { id: 'a', f: new Set(['x']) }, {}),
    ).toMatchObject(invalid)
    const state = Schema.decodeUnknownSync(Rows)({ rows: [{ id: 'a', f: new Set(['x']) }] })
    expect(Transition.step(lifted, state, { id: 'a' })).toMatchObject(invalid)
  })
})

describe('an annotated definition', () => {
  it('works a fact out once, when it is first asked', () => {
    let ran = 0
    const counted = Pass.fact({
      id: 'test.counted',
      version: 1,
      of: (n: number) => {
        ran++
        return { double: n * 2 }
      },
    })
    const annotated = Pass.annotate(21)
    expect(ran).toBe(0)
    const first = annotated.fact(counted)
    expect(annotated.fact(counted)).toBe(first)
    expect(first.double).toBe(42)
    expect(ran).toBe(1)
  })

  it('gives a machine lowering one Held fact for all its arms', () => {
    const machine = Machine.make({
      state: State,
      transitions: { Opt, Box },
    })
    const annotated = Pass.annotate(machine)
    const held = annotated.fact(heldOfMachine)
    const opt = machine.transitions.Opt
    expect(held.arm(opt)).toBe(held.arm(opt))
    expect(Result.isSuccess(Pipeline.runSync(jsMachinePipeline, machine))).toBe(true)
  })
})

describe('the lowerings read holds only from the Held fact', () => {
  const source = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8')
  // A module a lowering would read a Schema's held forms through, other than the Held fact.
  const schemaReaders =
    /from '\.\/(?:absenceShape|pathSchema|writeHoldsOf|schemaAdmits|ops\/arrKeyed)\.js'|\bSchemaAST\b/
  it.each([
    'compileScope.ts',
    'compileNode.ts',
    'compileRows.ts',
    'compileLower.ts',
    'compileEmit.ts',
  ])('%s reads no Schema for held forms itself', file => {
    expect(source(file).match(schemaReaders)).toBeNull()
  })
})
