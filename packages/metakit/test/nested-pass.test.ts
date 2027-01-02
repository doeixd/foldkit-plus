import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import { Bool, Expr, Opt, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { walkAstOptions } from '../src/passes/heldAsts.js'

const Child = Schema.Struct({ x: Schema.Int })
const Box = Schema.Option(Schema.Option(Child))
const Env = Schema.Struct({ ok: Schema.Boolean, box: Box })
const typed = Path.from(Env)
const free = Path.of<typeof Env.Type>()
const some = { ok: true, box: Option.some(Option.some({ x: 5 })) }
const nested = 'through a nested Option'

it('declines a mixed path before it can read a field from the inner Option wrapper', async () => {
  const read = Bool.and(typed.ok, Opt.isSome(free.box.x))
  const wire = JSON.parse(JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(read))))
  const decoded = await Effect.runPromise(
    Artifact.decodeForSchema(wire, {
      schema: Env,
      result: Schema.Boolean,
      allowUntypedReads: true,
    }),
  )
  for (const term of [read, decoded]) {
    expect(Expr.evaluate(term, some)).toBe(true)
    expect(() => Compile.expr(term)).toThrow(nested)
  }
})

it('checks machine inputs before lowering a read through an Option inside a union', () => {
  const state = Schema.Struct({ ok: Schema.Boolean })
  const input = Schema.Struct({ box: Schema.Union([Child, Box]) })
  const present = Opt.isSome(Path.of<{ input: typeof input.Type }>().input.box.x)
  const run = Transition.make({
    state,
    input,
    apply: ({ state }) => [Transition.set(state.ok, present)],
  })
  const result = Result.getOrThrow(Transition.step(run, { ok: false }, { box: some.box }))
  expect(result.state).toEqual({ ok: true })
  const machine = Machine.make({ state, transitions: { Run: run } })
  expect(() => Compile.machine(machine)).toThrow(nested)
})

it('reads the nested Option itself in both Effect and page form', () => {
  const term = Bool.and(typed.ok, Opt.isSome(free.box))
  const run = Compile.expr(term)
  const page = Schema.encodeSync(Schema.toCodecJson(Env))
  for (const [input, encoded] of [
    [some, { ok: true, box: { _tag: 'Some', value: { _tag: 'Some', value: { x: 5 } } } }],
    [
      { ok: true, box: Option.some(Option.none<typeof Child.Type>()) },
      { ok: true, box: { _tag: 'Some', value: { _tag: 'None' } } },
    ],
  ] as const) {
    expect(page(input)).toEqual(encoded)
    const expected = { ok: true, value: Expr.evaluate(term, input) }
    expect(run(input)).toEqual(expected)
    expect(run(encoded)).toEqual(expected)
  }
})

const Chain: Schema.Codec<Option.Option<unknown>> = Schema.suspend(() => Schema.Option(Chain))
it.each([
  ['an outer union', Schema.Union([Schema.String, Box])],
  ['an inner union', Schema.Option(Schema.Union([Child, Schema.Option(Child)]))],
  ['a suspended Option of itself', Chain],
] as const)('declines a step through %s', (_, box) => {
  const refuse = (detail: string): never => {
    throw new Error(detail)
  }
  expect(() => walkAstOptions(refuse, [box.ast], ['x'])).toThrow(nested)
})
