import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Eq, Expr, Path, Transition, Verdict } from '../src/index.js'
import { mutantsOfExpr, mutantsOfTransition, proveExprEquivalent } from '../src/conformance.js'
import { replaceTerm } from '../src/mutantCases.js'

const Row = Schema.Struct({
  choose: Schema.Boolean,
  x: Schema.Struct({ v: Schema.Option(Schema.Int), text: Schema.String }),
})
/** Holds a key no Schema declares, which only a read by the Schema leaves out. */
const value = { choose: true, x: { v: Option.some(1), text: '\ufffd', more: 1 } }
const gate = <E>(x: Expr.Expr<E, Path.Read<typeof Row.Type.x>>) =>
  Eq.is(x, { v: 1, text: '\ufffd' })
const typed = Path.forSchema(Row)
const raw = Path.of<typeof Row.Type>()
const swap = { kinds: ['swap-if-branches'] } as const

it('keeps a swap that changes the read and drops a swap of equivalent arms', () => {
  const conditional = Expr.when(typed.choose, { then: gate(typed.x), else: gate(raw.x) })
  const { mutants } = mutantsOfExpr(conditional, swap)
  expect(mutants).toHaveLength(1)
  const first = mutants[0]!
  if (first._tag !== 'Mutant') throw new Error('expected an executable swap')
  expect(Expr.evaluate(conditional, value)).toBe(true)
  expect(Expr.evaluate(first.definition, value)).toBe(false)
  const equivalent = Expr.when(typed.choose, {
    then: gate(typed.x),
    else: gate(Path.forSchema(Row).x),
  })
  expect(mutantsOfExpr(equivalent, swap).mutants).toHaveLength(0)
})

it('keeps each changed read when deduplicating transitions', () => {
  const free = Path.of<{ state: typeof Row.Type }>().state
  const { state } = Path.forEnv({ state: Row })
  const branch = Expr.when(state.choose, { then: gate(state.x), else: gate(free.x) })
  const step = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    when: () => branch,
    apply: ({ state: target }) => [Transition.set(target.choose, branch)],
    emits: () => [Transition.emit('Swapped', { value: branch }, { when: branch })],
    ensures: () => branch,
  })
  const { mutants } = mutantsOfTransition(step, swap)
  expect(mutants.map(m => m.location._tag)).toEqual([
    'When',
    'Write',
    'EmitWhen',
    'EmitField',
    'Ensures',
  ])
  const first = mutants[0]!
  if (first._tag !== 'Mutant') throw new Error('expected an executable swap')
  const env = { state: value, input: {}, supplied: {} }
  expect(Expr.evaluate(step.when, env)).toBe(true)
  expect(Expr.evaluate(first.definition.when, env)).toBe(false)
})

it('changes only the case using the requested read', () => {
  const conditional = Expr.when(typed.choose, { then: gate(typed.x), else: gate(raw.x) })
  const replaced = replaceTerm(
    Path.nodeOf(conditional),
    Path.nodeOf(gate(typed.x)),
    Path.nodeOf(Expr.lit(null)),
  )
  const result = Expr.fromNode<typeof Row.Type, boolean | null>(replaced)
  expect(Expr.evaluate(result, value)).toBeNull()
  expect(Expr.evaluate(result, { ...value, choose: false })).toBe(false)
})

it('does not certify distinct reads as identical before the text check', async () => {
  const a = gate(typed.x)
  const b = gate(raw.x)
  expect(Expr.evaluate(a, value)).not.toBe(Expr.evaluate(b, value))
  const proof = await Effect.runPromise(proveExprEquivalent(Row, a, b))
  expect(proof).toMatchObject({ _tag: 'Unknown', reason: expect.stringContaining('U+FFFD') })
  const same = await Effect.runPromise(proveExprEquivalent(Row, a, gate(Path.forSchema(Row).x)))
  expect(Verdict.isTrue(same)).toBe(true)
})
