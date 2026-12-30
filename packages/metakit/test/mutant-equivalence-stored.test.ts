/**
 * Two steps called equivalent leave one state. For each kind of field, steps
 * whose write lists differ are generated (a write dropped, moved or added, a
 * literal swapped for one the language calls equal), and each pair
 * `proveTransitionEquivalent` answers `True` for is run from every small state
 * and input. Replay compares what a reader sees at the state's Schema:
 * `-0` and `0` give one value, as do missing and null. A kind with no pair
 * called equivalent has shown nothing, so it fails unless it says why there
 * can be none.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Sets, Transition } from '@doeixd/metakit'
import { covers } from '../src/abstract/domain.js'
import { claimOf } from '../src/comparedCases.js'
import { enumerateForSchema } from '../src/conformanceEnumerate.js'
import { proveTransitionEquivalent } from '../src/mutantEquivalence.js'
import { sameToReaders } from '../src/mutantOutcome.js'

type Field = Schema.Codec<unknown>

interface Kind {
  readonly label: string
  readonly field: Field
  /** Values written as literals, beside the field itself and the input's value. */
  readonly literals: ReadonlyArray<Expr.PlainLiteral>
  /** Why no pair of differing write lists over this kind is called equivalent. */
  readonly declined?: string
  /** Why no value of this kind is one an answer covers, so nothing is claimed of a pair over it. */
  readonly uncovered?: string
}

const holdsOption = 'a write of a value that holds an Option is declined'
const Positive = Schema.Int.check(Schema.isGreaterThan(0))
const Row = Schema.Struct({ id: Positive, on: Schema.Boolean })

const kinds: ReadonlyArray<Kind> = [
  { label: 'Int', field: Schema.Int, literals: [0, -0, 1] },
  { label: 'Int above 0', field: Positive, literals: [1, 2] },
  { label: 'String', field: Schema.String, literals: ['', 'a'] },
  {
    label: 'literal lone surrogate',
    field: Schema.Literal('\uD800'),
    literals: [],
    uncovered: 'a read gives this text as U+FFFD, which the field refuses',
  },
  { label: 'optional', field: Schema.optionalKey(Positive), literals: [1] },
  { label: 'NullOr', field: Schema.NullOr(Positive), literals: [1, null] },
  {
    label: 'UndefinedOr',
    field: Schema.UndefinedOr(Positive),
    literals: [1],
  },
  { label: 'Option', field: Schema.Option(Positive), literals: [1], declined: holdsOption },
  {
    label: 'union of NullOr, UndefinedOr and Option',
    field: Schema.Union([
      Schema.NullOr(Positive),
      Schema.UndefinedOr(Positive),
      Schema.Option(Positive),
    ]),
    literals: [1, null],
    declined: holdsOption,
  },
  { label: 'record', field: Schema.Struct({ n: Positive, on: Schema.Boolean }), literals: [] },
  { label: 'record of Int', field: Schema.Struct({ n: Schema.Int }), literals: [] },
  {
    label: 'record holding an Option',
    field: Schema.Struct({ o: Schema.Option(Positive) }),
    literals: [],
    declined: holdsOption,
  },
  {
    label: 'record holding an optional',
    field: Schema.Struct({ o: Schema.optionalKey(Positive) }),
    literals: [],
  },
  { label: 'list', field: Schema.Array(Schema.Int), literals: [[], [0], [-0]] },
  { label: 'list of Positive', field: Schema.Array(Positive), literals: [[], [1]] },
  { label: 'tuple', field: Schema.Tuple([Positive, Schema.Boolean]), literals: [] },
  {
    label: 'keyed list',
    field: Arr.keyed(Row, row => row.id).check(Schema.isMaxLength(2)),
    literals: [],
  },
  { label: 'set', field: Sets.of(Schema.Int), literals: [] },
]

/** One write, by its target and a name to print. */
type Write = readonly [name: string, target: 'x' | 'b' | 'c', of: (env: Env) => unknown]
interface Env {
  readonly state: Record<'x' | 'b' | 'c', Expr.Expr<unknown, unknown>>
  readonly input: Record<'v', Expr.Expr<unknown, unknown>>
}

const listsOf = (
  kind: Kind,
): ReadonlyArray<readonly [ReadonlyArray<Write>, ReadonlyArray<Write>]> => {
  const self: Write = ['x := x', 'x', ({ state }) => state.x]
  const given: Write = ['x := input.v', 'x', ({ input }) => input.v]
  const literals = kind.literals.map((value): Write => [
    `x := ${Object.is(value, -0) ? '-0' : JSON.stringify(value, (_, each) => (Object.is(each, -0) ? '-0' : each))}`,
    'x',
    () => Expr.lit(value),
  ])
  const b: Write = ['b := !b', 'b', ({ state }) => Bool.not(state.b as never)]
  const c: Write = ['c := c', 'c', ({ state }) => state.c]
  const writes = [self, given, ...literals]
  return [
    // moved, and a write of what `c` holds dropped
    ...writes.flatMap(x => [
      [
        [x, b],
        [b, x],
      ] as const,
      [
        [x, b, c],
        [x, b],
      ] as const,
    ]),
    // `x` written in one list alone
    ...writes.map(x => [[x, b], [b]] as const),
    // one literal for another, and one write for another
    ...writes.flatMap((x, at) => writes.slice(at + 1).map(y => [[x, c], [y]] as const)),
  ]
}

const pairsRun = async (kind: Kind, equivalent: () => void): Promise<void> => {
  const State = Schema.Struct({ x: kind.field, b: Schema.Boolean, c: Schema.Boolean })
  const Input = Schema.Struct({ v: kind.field })
  const guards = [
    () => true,
    ...kind.literals.map(
      value =>
        ({ state }: Env) =>
          Eq.is(state.x, Expr.lit(value)),
    ),
  ]
  // The writes are generated, so their types are not the ones a call site would infer.
  const make = (when: unknown, writes: ReadonlyArray<Write>) =>
    Transition.make({
      state: State,
      input: Input,
      when: when as () => true,
      apply: env =>
        writes.map(([, target, of]) =>
          Transition.set(env.state[target] as never, of(env as unknown as Env) as never),
        ),
    })
  const admitted = (schema: Schema.Top) =>
    enumerateForSchema(schema, { size: 2 })
      .map(each => each.value)
      .filter(value => Schema.is(schema)(value))
  const small = (schema: Schema.Top) => admitted(schema).filter(value => covers(schema)(value))
  const states = small(State) as ReadonlyArray<typeof State.Type>
  const inputs = small(Input) as ReadonlyArray<typeof Input.Type>
  if (kind.uncovered !== undefined) {
    expect(admitted(State).length).toBeGreaterThan(0)
    expect(states).toEqual([])
    return
  }
  expect(states.length).toBeGreaterThan(2)
  for (const when of guards) {
    for (const [left, right] of listsOf(kind)) {
      const one = make(when, left)
      const other = make(when, right)
      const verdict = await Effect.runPromise(
        proveTransitionEquivalent(State, one, other, { timeoutMs: 5_000 }),
      )
      if (verdict._tag !== 'True') continue
      equivalent()
      for (const state of states) {
        for (const input of inputs) {
          const a = Transition.step(one, state, input)
          const z = Transition.step(other, state, input)
          const agree =
            Result.isSuccess(a) && Result.isSuccess(z)
              ? sameToReaders(State.ast, a.success.state, z.success.state)
              : Result.isFailure(a) && Result.isFailure(z)
          const shown = [left, right].map(list => list.map(([name]) => name))
          if (!agree) expect.fail(`${JSON.stringify(shown)} differ from ${String(state.x)}`)
        }
      }
    }
  }
}

const claim = claimOf(kinds)
it.each(claim.parts.map((kind, at) => [kind.label, kind, at] as const))(
  '%s: two steps called equivalent leave one state',
  async (_, kind, at) => {
    await pairsRun(kind, () => claim.compared(at))
    const none = kind.declined ?? kind.uncovered
    if (none === undefined) expect(claim.casesOf(at)).toBeGreaterThan(0)
    else {
      expect(claim.casesOf(at)).toBe(0)
      claim.excuse(at, none)
    }
  },
  60_000,
)

it('every kind of field was compared, or says why it cannot be', () => {
  expect(Option.getOrNull(Result.getFailure(claim.settle()))).toBeNull()
})
