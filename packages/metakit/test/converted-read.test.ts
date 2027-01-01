/**
 * A path built with no Schema (`Path.of()`) converts what it reads: an Option,
 * an undefined or a set inside it becomes another value. A step that writes
 * one, or a rule that compares one, is not proved from what the place holds,
 * by any prover, and no form a caller writes on a path changes that.
 */
import { describedPath } from '../src/build.js'
import { Arr, Bool, Eq, Expr, Node, Opt, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Fn from '@doeixd/metakit/fn'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import * as Tooling from '@doeixd/metakit/tooling'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { coreOps } from '../src/ops/table.js'
import { toLogicalValue } from '../src/logicalDomain.js'
import { HELD_READS } from '../src/heldRead.js'
import { formOf } from '../src/pathSchema.js'
import { storesAsPlace } from '../src/readsPlace.js'
import { declaredRead, fieldsOf } from '../src/abstract/fields.js'
import { heldAt, valueName } from '../src/prove/placeRead.js'
import { shapeOf } from '../src/prove/shape.js'

const isSome = Schema.makeFilter((held: Option.Option<unknown>) => Option.isSome(held))
const SomeNull = Schema.Option(Schema.NullOr(Schema.Int)).check(isSome)
const Nested = Schema.Option(Schema.Option(Schema.Int)).check(isSome)

interface Case {
  readonly name: string
  readonly field: Schema.Codec<unknown>
  readonly start: unknown
  readonly given: unknown
}

const changed: ReadonlyArray<Case> = [
  {
    name: 'a list of Options that may hold null',
    field: Schema.Array(SomeNull),
    start: [],
    given: [Option.some(null)],
  },
  {
    name: 'a list of nested Options',
    field: Schema.Array(Nested),
    start: [],
    given: [Option.some(Option.none())],
  },
  {
    name: 'a list of records',
    field: Schema.Array(Schema.Struct({ v: SomeNull })),
    start: [],
    given: [{ v: Option.some(null) }],
  },
  {
    name: 'a check of the list',
    field: Schema.Array(Schema.Option(Schema.NullOr(Schema.Int))).check(
      Schema.makeFilter(list => list.every(Option.isSome)),
    ),
    start: [],
    given: [Option.some(null)],
  },
  {
    name: 'a member of a union',
    field: Schema.Union([
      Schema.TaggedStruct('A', { v: SomeNull }),
      Schema.TaggedStruct('B', { n: Schema.Int }),
    ]),
    start: { _tag: 'B', n: 0 },
    given: { _tag: 'A', v: Option.some(null) },
  },
  {
    name: 'an undefined in a record of any value',
    field: Schema.Array(
      Schema.Struct({ x: Schema.Unknown }).check(Schema.makeFilter(({ x }) => x === undefined)),
    ),
    start: [],
    given: [{ x: undefined }],
  },
]

const same: ReadonlyArray<Case> = [
  { name: 'a list of numbers', field: Schema.Array(Schema.Int), start: [], given: [1, -0] },
  {
    name: 'a record',
    field: Schema.Struct({ s: Schema.String, n: Schema.NullOr(Schema.Int) }),
    start: { s: '', n: 0 },
    given: { s: '\uD800', n: null },
  },
  {
    name: 'an Option of a record',
    field: Schema.Option(Schema.Struct({ n: Schema.Int })),
    start: Option.none(),
    given: Option.some({ n: 1 }),
  },
]

const copyOf = ({ field }: Case, read: 'free' | 'typed') => {
  const State = Schema.Struct({ target: field })
  const Input = Schema.Struct({ v: field })
  const free = Path.of<{ readonly input: typeof Input.Type }>().input.v
  const step: Transition.Transition<any, any, any, any> = Transition.make({
    state: State,
    input: Input,
    // cast: a free path is not of the step's own environment
    apply: ({ state, input }) => [
      Transition.set(state.target, read === 'free' ? (free as never) : input.v),
    ],
  })
  return { State, Input, step }
}

const proofs = async (state: Schema.Top, step: Transition.Transition<any, any, any, any>) => [
  Abstract.checkTransition(state, step)._tag,
  (await Effect.runPromise(Prove.transition(state, step, { timeoutMs: 10_000 })))._tag,
]

describe('a copy read with no Schema', () => {
  it.each(changed)('is not proved where the read changes the value: $name', async each => {
    const { State, Input, step } = copyOf(each, 'free')
    expect(covers(State)({ target: each.start })).toBe(true)
    expect(covers(Input)({ v: each.given })).toBe(true)
    expect(
      Result.isFailure(Transition.run(step, { target: each.start }, { v: each.given }, {})),
    ).toBe(true)
    expect(await proofs(State, step)).not.toContain('True')
    const typed = copyOf(each, 'typed')
    expect(await proofs(typed.State, typed.step)).toEqual(['True', 'True'])
  })

  it.each(same)('is proved where it does not: $name', async each => {
    const { State, step } = copyOf(each, 'free')
    const ran = Transition.run(step, { target: each.start }, { v: each.given }, {})
    expect(Result.isSuccess(ran)).toBe(true)
    expect((await proofs(State, step))[1]).toBe('True')
  })

  it('stores what the place holds only where the conversion gives data back', () => {
    const read = Path.nodeOf(Path.of<{ readonly v: number }>().v)
    for (const { field } of changed) expect(storesAsPlace(read, field.ast)).toBe(false)
    for (const { field } of same) expect(storesAsPlace(read, field.ast)).toBe(true)
    expect(toLogicalValue([1, 'a', { n: null }], 'path')).toEqual([1, 'a', { n: null }])
  })
})

const Held = Schema.Struct({ v: Schema.Option(Schema.Int) })
/** Read by its Schema it has a `w` of null where `w` is left out, and read with no Schema it has none. */
const LeavesOut = Schema.Struct({ v: Schema.Int, w: Schema.optionalKey(Schema.Int) })
const Env = Schema.Struct({ x: LeavesOut, n: Schema.Int })
const List = Schema.Array(SomeNull)
const Row = Schema.Struct({ a: List })
const NoInput = Schema.Struct({})
const env = { x: { v: 1 }, n: 1 }
const row = { a: [Option.some(null)] }

/** A read at `segments` with no Schema, beside the declared read of that place. */
const free = (...segments: ReadonlyArray<string>): any =>
  Expr.fromNode(Node.Path({ segments, ast: Option.none() }))
const typedEnv = Path.from(Env)
const sameAs = (read: 'free' | 'typed', at: any, ...segments: ReadonlyArray<string>) =>
  // `Eq.is` refuses to build the free one (row 323 D); a node made by hand is still asked.
  read === 'free'
    ? Expr.fromNode<any, boolean>(
        Node.Call({
          op: coreOps['eq.is'],
          args: [Path.nodeOf(at), Path.nodeOf(free(...segments))],
        }),
      )
    : Eq.is(at, at)

const run = <A>(proof: Effect.Effect<A, Prove.SolverUnavailableError>) => Effect.runPromise(proof)
const tag = async (proof: Effect.Effect<Prove.Proof, Prove.SolverUnavailableError>) =>
  (await run(proof))._tag

const copyRow = (read: 'free' | 'typed') =>
  Migration.make({
    from: Row,
    to: Row,
    transform: ({ from }) => Rec.make(Row, { a: read === 'free' ? free('from', 'a') : from.a }),
  })
const stepOf = (read: 'free' | 'typed'): Transition.Transition<any, any, any, any> =>
  Transition.make({
    state: Env,
    input: NoInput,
    ensures: ({ next }) => sameAs(read, next.x, 'next', 'x'),
    apply: ({ state }) => [Transition.set(state.n, 1)],
  })
const policyOf = (read: 'free' | 'typed') =>
  Policy.make({
    row: Env,
    principal: NoInput,
    rules: ({ row }) => ({
      always: Expr.lit(true),
      same: sameAs(read, row.x, 'row', 'x'),
      differs: Bool.not(sameAs(read, row.x, 'row', 'x')),
    }),
  })
const machineOf = (read: 'free' | 'typed') =>
  Machine.make({ state: Env, transitions: { Step: stepOf(read) } })

interface Reader {
  /** What the prover answers of a claim over the read. */
  readonly answer: (read: 'free' | 'typed') => Promise<string>
  /** The answer that is wrong of the read with no Schema, and right of the declared one. */
  readonly wrong: string
  /** Whether evaluation contradicts `wrong` for the read with no Schema. */
  readonly contradicted: () => boolean
}

const compares = (answer: Reader['answer'], wrong = 'True'): Reader => ({
  answer,
  wrong,
  contradicted: () => Expr.eval(sameAs('free', typedEnv.x, 'x'), env) === false,
})
const copies = (answer: Reader['answer']): Reader => ({
  answer,
  wrong: 'True',
  contradicted: () => Result.isFailure(Migration.run(copyRow('free'), row)),
})

const readers: Readonly<Record<string, Reader>> = {
  invariant: compares(read => tag(Prove.invariant(Env, sameAs(read, typedEnv.x, 'x')))),
  implies: compares(read =>
    tag(Prove.implies(Env, Eq.is(typedEnv.n, 1), sameAs(read, typedEnv.x, 'x'))),
  ),
  direction: compares(
    async read =>
      (await run(Prove.direction(Env, Expr.lit(true), sameAs(read, typedEnv.x, 'x'))))._tag,
    'Equal',
  ),
  diffDirection: compares(async read => {
    const entry = (expr: Expr.Expr<any, boolean | null>) =>
      Tooling.Definition.expr(Kit.refs('Converted', { rule: expr }).rule)
    const before = entry(Expr.lit(true))
    const after = entry(sameAs(read, typedEnv.x, 'x'))
    const { directions } = await Effect.runPromise(
      Prove.diffDirection([before], [after], { schemas: new Map([[before.id, Env]]) }),
    )
    return directions[0]!.direction._tag
  }, 'Equal'),
  policy: compares(read =>
    tag(
      Prove.policy(
        { row: Env },
        sameAs(read, Path.from(Schema.Struct({ row: Env })).row.x, 'row', 'x'),
      ),
    ),
  ),
  policyImplies: compares(read => {
    const policy = policyOf(read)
    return tag(Prove.policyImplies(policy, policy.rules.always, policy.rules.same))
  }),
  policyConsistent: compares(read => {
    const policy = policyOf(read)
    return tag(Prove.policyConsistent(policy, policy.rules.differs))
  }, 'False'),
  policyAllConsistent: compares(
    async read => (await run(Prove.policyAllConsistent(policyOf(read)))).verdicts.differs._tag,
    'False',
  ),
  changeDecider: compares(
    async read =>
      (
        await Effect.runPromise(
          Prove.changeDecider()({
            state: Env,
            input: Option.none(),
            supplied: Option.none(),
            given: Path.nodeOf(Expr.lit(true)),
            before: Path.nodeOf(
              sameAs(read, Path.from(Schema.Struct({ state: Env })).state.x, 'state', 'x'),
            ),
            after: Path.nodeOf(Expr.lit(true)),
          }),
        )
      )._tag,
  ),
  transition: compares(read => tag(Prove.transition(Env, stepOf(read)))),
  machine: compares(
    async read => (await run(Prove.machine(machineOf(read)))).entries[0]!.status,
    'proved',
  ),
  proveExprEquivalent: compares(read =>
    tag(Conformance.proveExprEquivalent(Env, sameAs(read, typedEnv.x, 'x'), Expr.lit(true))),
  ),
  proveTransitionEquivalent: compares(read => {
    const plain: Transition.Transition<any, any, any, any> = Transition.make({
      state: Env,
      input: NoInput,
      ensures: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    return tag(Conformance.proveTransitionEquivalent(Env, stepOf(read), plain))
  }),
  implements: compares(read => {
    const contract = Transition.contract({ state: Env, input: NoInput }).ensures(({ next }) =>
      sameAs(read, next.x, 'next', 'x'),
    )
    return tag(
      Prove.implements(
        contract,
        contract.implement({ apply: ({ state }) => [Transition.set(state.n, 1)] }),
      ),
    )
  }),
  fn: copies(read =>
    tag(Prove.fn(Fn.make({ a: List }, ({ a }) => (read === 'free' ? free('a') : a)).returns(List))),
  ),
  migration: copies(read => tag(Prove.migration(copyRow(read)))),
  roundTrip: copies(
    async read =>
      (
        await run(
          Prove.roundTrip(
            Migration.reversible({
              up: copyRow(read),
              down: copyRow('typed'),
              equivalence: ({ before, after }) => Eq.is(Arr.count(before.a), Arr.count(after.a)),
            }),
          ),
        )
      ).up._tag,
  ),
  machineMigration: copies(async read => {
    const machine = Machine.make({ state: Row, transitions: {} })
    const moved = Migration.machine({
      from: machine,
      to: machine,
      state: copyRow(read),
      commands: () => [],
    })
    return (await run(Prove.machineMigration(moved))).state._tag
  }),
}

/** What `Prove` exports that asks the solver of no term its caller wrote. */
const asksNoTerm: ReadonlyArray<string> = [
  'ChangeDirection',
  'Solver',
  'SolverAnswer',
  'SolverUnavailableError',
  'assume',
  'whole',
  'pretty',
  // It compares two Schemas.
  'schemaDirection',
  'z3SolverLayer',
  'z3Target',
]

describe('a claim over a read with no Schema', () => {
  it('the checker and solver share the declared facts only for the read evaluation keeps', () => {
    const logical = Path.of<typeof Env.Type>()
    const fields = fieldsOf([[[], Env]])
    const shape = shapeOf([[[], Env]])
    expect(Expr.evaluate(logical.n, env)).toBe(Expr.evaluate(typedEnv.n, env))
    expect(Expr.evaluate(logical.x, env)).toEqual({ v: 1 })
    expect(Expr.evaluate(typedEnv.x, env)).toEqual({ v: 1, w: null })
    for (const read of [Path.nodeOf(logical.n), Path.nodeOf(typedEnv.n), Path.nodeOf(typedEnv.x)]) {
      expect(declaredRead(fields, read)?.segments).toEqual(read.segments)
      expect(heldAt(shape, read)?.segments).toEqual(read.segments)
    }
    expect(declaredRead(fields, Path.nodeOf(logical.x))).toBeUndefined()
    expect(heldAt(shape, Path.nodeOf(logical.x))).toBeUndefined()
    expect(valueName(shape, Path.nodeOf(logical.n))).toBe(valueName(shape, Path.nodeOf(typedEnv.n)))
    expect(valueName(shape, Path.nodeOf(logical.x))).not.toBe(
      valueName(shape, Path.nodeOf(typedEnv.x)),
    )
  })

  it('is asked of every prover', () => {
    const inConformance = Object.keys(Conformance).filter(name => name.startsWith('prove'))
    expect([...Object.keys(readers), ...asksNoTerm].sort()).toEqual(
      [...Object.keys(Prove), ...inConformance].sort(),
    )
  })

  it.each(Object.entries(readers))(
    'is not settled from the value held: %s',
    async (_, { answer, wrong, contradicted }) => {
      expect(contradicted()).toBe(true)
      expect(await answer('typed')).toBe(wrong)
      expect(await answer('free')).not.toBe(wrong)
    },
    30_000,
  )
})

/** Where evaluation says a claim fails or a rule cannot hold, the answer that says otherwise. */
describe('the other way a prover can be wrong of such a read', () => {
  const Slot = Schema.Struct({ row: Env })
  const same = sameAs('free', Path.from(Slot).row.x, 'row', 'x')
  // Where w is left out the two reads differ, and elsewhere the first part fails: nothing satisfies it.
  const never = Bool.and(Opt.isNone(Path.from(Slot).row.x.w), same)

  it('evaluation satisfies the rule in no environment', () => {
    for (const x of [{ v: 0 }, { v: 1 }, { v: 1, w: 0 }, { v: 1, w: 1 }])
      expect(Expr.eval(never, { row: { x, n: 0 } })).toBe(false)
  })

  it('a dead rule is not called live', async () => {
    const policy = Policy.make({ row: Env, principal: NoInput, rules: () => ({ never }) })
    expect(await tag(Prove.policyConsistent(policy, policy.rules.never))).not.toBe('True')
    const { ok, verdicts } = await run(Prove.policyAllConsistent(policy))
    expect(ok).toBe(false)
    expect(verdicts.never._tag).not.toBe('True')
  })

  it('two terms that agree are not told apart', async () => {
    const state = Path.from(Schema.Struct({ state: Env })).state
    const verdict = await Effect.runPromise(
      Prove.changeDecider()({
        state: Env,
        input: Option.none(),
        supplied: Option.none(),
        given: Path.nodeOf(Opt.isNone(state.x.w)),
        before: Path.nodeOf(sameAs('free', state.x, 'state', 'x')),
        after: Path.nodeOf(Expr.lit(false)),
      }),
    )
    expect(verdict._tag).not.toBe('False')
  })
})

interface Place {
  readonly name: string
  readonly field: Schema.Top
  readonly values: ReadonlyArray<unknown>
  /** Whether the solver proves the declared read equal to itself: not where the Schema leaves room for text with a NUL, which equality refuses. */
  readonly itself?: false
  /** Why no comparison of two declared reads can be built. */
  readonly refused?: RegExp
}
const some = Option.some
const none = Option.none()
const places: ReadonlyArray<Place> = [
  { name: 'an Option', field: Schema.Option(Schema.Int), values: [none, some(1)] },
  {
    name: 'an Option of an Option',
    field: Schema.Option(Schema.Option(Schema.Int)),
    values: [none, some(none), some(some(1))],
    refused: /Eq\.is: a value compared is a nested Option/,
  },
  {
    name: 'an Option that may hold null',
    field: Schema.Option(Schema.NullOr(Schema.Int)),
    values: [none, some(null), some(1)],
    refused: /Eq\.is: a value compared is an Option of a value that may be null/,
  },
  {
    name: 'null or an Option',
    field: Schema.NullOr(Schema.Option(Schema.Int)),
    values: [null, none, some(1)],
  },
  {
    name: 'undefined, null or a number',
    field: Schema.UndefinedOr(Schema.NullOr(Schema.Int)),
    values: [undefined, null, 1],
  },
  { name: 'a list of numbers', field: Schema.Array(Schema.Int), values: [[], [1]] },
  {
    name: 'a list of Options',
    field: Schema.Array(Schema.Option(Schema.Int)),
    values: [[], [some(1)], [none]],
    itself: false,
  },
  { name: 'a set of numbers', field: Sets.of(Schema.Int), values: [new Set([1])] },
  { name: 'a set of text', field: Sets.of(Schema.String), values: [new Set(['a'])], itself: false },
  { name: 'a record that holds an Option', field: Held, values: [{ v: none }, { v: some(1) }] },
  { name: 'any value', field: Schema.Unknown, values: [null, 1, { a: some(1) }], itself: false },
  {
    name: 'a tuple',
    field: Schema.Tuple([Schema.Option(Schema.Int), Schema.Int]),
    values: [
      [some(1), 1],
      [none, 2],
    ],
  },
  {
    name: 'an Option of a record',
    field: Schema.Option(Schema.Struct({ v: Schema.Int })),
    values: [none, some({ v: 1 })],
  },
  { name: 'text', field: Schema.String, values: ['a', ''], itself: false },
  { name: 'a number', field: Schema.Int, values: [0, -0, 1] },
]
/** How a read may take the place, and whether it then converts what it holds. */
interface Read {
  readonly position: Node.HeldRead
  readonly terminal: 'logical' | 'declared'
}
const declaredAs = (position: Node.HeldRead): Read => ({ position, terminal: 'declared' })
const converting = (position: Node.HeldRead): Read => ({ position, terminal: 'logical' })

/** Whether evaluation gives true for each covered value, with none refused. */
const holds = (schema: Schema.Top, goal: Expr.Expr<any, any>, values: ReadonlyArray<unknown>) =>
  values
    .filter(x => covers(schema)({ x }))
    .every(x => Result.getOrUndefined(Expr.evalResult(goal, { x })) === true)

describe('a read is the value held only where evaluation gives it, whatever forms its path carries', () => {
  it.each(places)(
    '$name',
    async ({ field, values, itself, refused }) => {
      const schema = Schema.Struct({ x: field })
      const reads = [
        converting('storage'),
        converting(formOf(field.ast)),
        ...HELD_READS.map(declaredAs),
      ]
      const at = ({ position, terminal }: Read): any =>
        Expr.fromNode(
          Node.Path({
            segments: ['x'],
            ast: Option.none(),
            forms: { positions: ['storage', position], terminal },
          }),
        )
      const wrong: Array<string> = []
      for (const left of reads) {
        for (const right of reads) {
          const goals = {
            equal: Eq.is(at(left), at(right)),
            absent: Eq.is(Opt.isNone(at(left)), Opt.isNone(at(right))),
            // Two reads that share a name are equal wherever equality answers.
            answered: Opt.getOrElse(Eq.is(at(left), at(right)), true),
          }
          for (const [asked, goal] of Object.entries(goals)) {
            if (holds(schema, goal, values)) continue
            const { _tag } = await run(Prove.invariant(schema, goal))
            if (_tag === 'True') wrong.push(`${asked}: ${JSON.stringify([left, right])}`)
          }
        }
      }
      expect(wrong).toEqual([])
      const position = formOf(field.ast)
      const declared: any = Expr.fromNode(
        describedPath({
          segments: ['x'],
          ast: Option.some(field.ast),
          forms: { positions: ['storage', position], terminal: 'declared' },
        }),
      )
      if (refused !== undefined) {
        expect(() => Eq.is(declared, declared)).toThrow(refused)
        return
      }
      const { _tag } = await run(Prove.invariant(schema, Eq.is(declared, declared)))
      expect(_tag).toBe(itself === false ? 'Unknown' : 'True')
    },
    60_000,
  )

  it('a storage read of a nested Option is another value than its declared one', () => {
    const schema = places[1]!.field
    const read = (form: Node.HeldRead): any =>
      Expr.fromNode(
        Node.Path({
          segments: ['x'],
          ast: Option.none(),
          forms: { positions: ['storage', form], terminal: 'declared' },
        }),
      )
    expect(formOf(schema.ast)).toBe('option')
    const env = { x: some(none) }
    expect(Expr.eval(Opt.isNone(read('storage')), env)).toBe(true)
    expect(Expr.eval(Opt.isNone(read('option')), env)).toBe(false)
    // The solver's storage variable cannot stand for the explicitly single opening.
    for (const [field, shared] of [
      [Schema.Option(Schema.Int), true],
      [schema, false],
    ] as const) {
      const State = Schema.Struct({ x: field })
      const shape = shapeOf([[[], State]])
      const declared = describedPath({
        segments: ['x'],
        ast: Option.some(field.ast),
        forms: { positions: ['storage', 'option'], terminal: 'declared' },
      })
      expect(heldAt(shape, declared) !== undefined).toBe(shared)
    }
  })
})

it('a copy read by a Schema that declares fewer fields is not proved to be the place', async () => {
  const Wide = Schema.Struct({ v: Schema.Int, w: Schema.optionalKey(Schema.Int) })
  const State = Schema.Struct({ row: Wide })
  const copied = async (by: Schema.Top) => {
    const read = Expr.fromNode<any, any>(
      describedPath({
        segments: ['input', 'row'],
        ast: Option.some(by.ast),
        forms: { positions: ['storage', 'storage', 'storage'], terminal: 'declared' },
      }),
    )
    const step: Transition.Transition<any, any, any, any> = Transition.make({
      state: State,
      input: State,
      ensures: ({ next, input }) => Eq.is(next.row.w, input.row.w),
      apply: ({ state }) => [Transition.set(state.row, read)],
    })
    const ran = Transition.run(step, { row: { v: 0 } }, { row: { v: 1, w: 2 } }, {})
    return [Result.getOrThrow(ran), ...(await proofs(State, step))]
  }
  expect(await copied(Schema.Struct({ v: Schema.Int }))).toEqual([
    { row: { v: 1 } },
    'Unknown',
    'Unknown',
  ])
  expect(await copied(Wide)).toEqual([{ row: { v: 1, w: 2 } }, 'True', 'True'])
})

describe('a read the checker or a prover makes for itself', () => {
  const Positive = Schema.Int.check(Schema.isGreaterThan(0))
  const Tagged = Schema.Union([
    Schema.TaggedStruct('A', { v: Schema.Option(Schema.Int) }),
    Schema.TaggedStruct('B', { n: Schema.Int }),
  ])
  it.each([
    ['a list of Options', Schema.Array(Schema.Option(Schema.Int))],
    ['an Option', Schema.Option(Schema.Int)],
    ['a record that holds an Option', Held],
    ['a union whose member holds an Option', Tagged],
  ])('is of the value held: a record copied into a wider one, beside %s', async (_, field) => {
    const State = Schema.Struct({ row: Schema.Struct({ field, n: Schema.Int }) })
    const step: Transition.Transition<any, any, any, any> = Transition.make({
      state: State,
      input: Schema.Struct({ row: Schema.Struct({ field, n: Positive }) }),
      apply: ({ state, input }) => [Transition.set(state.row, input.row)],
    })
    expect(await proofs(State, step)).toEqual(['True', 'True'])
  })
})

// A known loss, of one rule: a read that opens what it copies proves nothing of the copy. The write
// holds each Option again, so these steps are valid. Expect True for a kind once it is proved.
it.each([
  {
    name: 'a list of plain Options',
    field: Schema.Array(Schema.Option(Schema.Int)),
    start: [],
    given: [Option.some(1), Option.none()],
  },
  {
    name: 'a record of plain Options',
    field: Held,
    start: { v: Option.none() },
    given: { v: Option.some(1) },
  },
])('$name copied by a read with no Schema is valid, and is not proved', async known => {
  const { State, step } = copyOf(known, 'free')
  const ran = Transition.run(step, { target: known.start }, { v: known.given }, {})
  expect(Result.isSuccess(ran)).toBe(true)
  expect(await proofs(State, step)).toEqual(['Unknown', 'Unknown'])
  const typed = copyOf(known, 'typed')
  expect(await proofs(typed.State, typed.step)).toEqual(['True', 'True'])
})
