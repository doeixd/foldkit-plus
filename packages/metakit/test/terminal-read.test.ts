import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Eq, Expr, Path, Arr } from '../src/index.js'
import * as Node from '../src/node.js'
import * as Artifact from '../src/artifact.js'
import * as Interpreter from '../src/interpreter.js'
import { startOf } from '../src/pathRoot.js'
import { scalarPath } from '../src/passes/heldAsts.js'

const Row = Schema.Struct({ x: Schema.Struct({ v: Schema.Option(Schema.Int) }) })
const Env = Schema.Struct({ row: Row })
const env = { row: { x: { v: Option.some(1) } } }
const free = Path.of<typeof Row.Type>().x
const typed = Path.from(Row).x
const place = Path.from(Env).row
const explicit = Expr.fromNode<typeof Row.Type, typeof Row.Type.x>(
  Node.Path({
    segments: ['x'],
    ast: Option.none(),
    forms: { positions: ['storage', 'storage'], terminal: 'declared' },
  }),
)
const observe = async <E>(
  term: Expr.Expr<E, boolean>,
  input: E & Expr.PartialEnv<E>,
  expected: boolean,
) => {
  expect(Expr.evaluate(term, input)).toBe(expected)
  expect(Expr.evaluate(Expr.residualize(term, input), input)).toBe(expected)
  expect((await Effect.runPromise(Interpreter.prepare(term))).evaluateSync(input)).toBe(expected)
}
it('preserves terminal across prefixes', async () => {
  for (const term of [Eq.is(typed, free), Eq.is(explicit, free)]) {
    await observe(term, env.row, false)
    await observe(Expr.lift(place, term), env, false)
    await observe(Expr.lift(Path.of<typeof Env.Type>().row, term), env, false)
    await observe(Expr.fromNode(Node.inSlice(term.node, ['row'])), env, false)
  }
  const composed = Path.compose(place, free)
  expect(Node.sameTerm(composed.node, Expr.lift(place, explicit).node)).toBe(false)
  expect(Node.sameTerm(composed.node, Expr.lift(place, free).node)).toBe(true)
  await observe(Eq.is(composed, Path.compose(place, typed)), env, false)
})
it('distinguishes root conversion and place', async () => {
  const identity = Path.root<typeof Row.Type>()
  const comparison = Eq.is(identity, Path.forSchema(Row))
  await observe(comparison, env.row, false)
  await observe(Expr.lift(place, comparison), env, false)
  const composed = Path.compose(place, identity)
  expect(composed.ast).toStrictEqual(place.ast)
  await observe(Eq.is(composed, place), env, false)
})
it('accepts declared wire and refuses swapped terminal', async () => {
  const term = Expr.lift(place, Eq.is(typed, typed))
  const wire = JSON.parse(JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(term))))
  const decode = () =>
    Effect.runPromise(Artifact.decodeForSchema(wire, { schema: Env, result: Schema.Boolean }))
  await observe(await decode(), env, true)
  const changed = JSON.parse(
    JSON.stringify(wire).replace(
      /"forms":(\[[^\]]+\])/,
      '"forms":{"terminal":"logical","positions":$1}',
    ),
  )
  expect(changed).not.toEqual(wire)
  await expect(
    Effect.runPromise(Artifact.decodeForSchema(changed, { schema: Env, result: Schema.Boolean })),
  ).rejects.toThrow()
})

import * as Operation from '../src/operation.js'
import { foreignCallArgsWithin } from '../src/passes/shapeKind.js'
it('storage proof is not a logical guarantee', () => {
  const Checked = Schema.Struct({ n: Schema.Unknown }).check(
    Schema.makeFilter(row => Option.isOption(row.n)),
  )
  const Parent = Schema.Struct({ r: Checked })
  const sample = { r: { n: Option.some(5) } }
  const source = Path.from(Parent).r
  const joined = Path.compose(source, Path.root<typeof Checked.Type>())
  const op = Operation.define({ id: 'read.sensitive', args: [Checked], returns: Schema.Boolean })
  expect(Schema.is(Parent)(sample)).toBe(true)
  expect(Expr.evaluate(joined, sample)).toEqual({ n: 5 })
  expect(Schema.is(Checked)(Expr.evaluate(joined, sample))).toBe(false)
  expect(foreignCallArgsWithin(op.descriptor, [source.node])).toBe(true)
  expect(foreignCallArgsWithin(op.descriptor, [joined.node])).toBe(false)
})
it('preserves a storage declaration across a logical root and subsequent typed root', () => {
  const Parent = Schema.Struct({ n: Schema.Option(Schema.Int) })
  const source = Path.from(Parent).n
  const free = Path.root<number | null>()
  const typed = Path.forSchema(Schema.NullOr(Schema.Int))
  const a = Path.compose(Path.compose(source, free), typed)
  const b = Path.compose(source, Path.compose(free, typed))
  expect(Node.sameTerm(a.node, b.node)).toBe(true)
  expect(Expr.evaluate(a, { n: Option.some(7) })).toBe(7)
  expect(Path.set(a, { n: Option.none() }, 7)).toStrictEqual({ n: Option.some(7) })
})
it('keeps a bound read attached to the correct row', async () => {
  const items = Path.forSchema(Schema.Array(Row))
  await observe(
    Arr.any(items, item => Expr.lift(item, Eq.is(typed, free))),
    [env.row],
    false,
  )
})

it('pins one frozen snapshot of a plan and checks its grammar', () => {
  const positions: Array<Node.HeldRead> = ['storage', 'exact']
  let calls = 0
  const plan = {
    positions,
    get terminal() {
      if (calls++) throw Error('twice')
      return 'logical' as const
    },
  }
  const path = Node.Path({ segments: ['x'], ast: Option.none(), forms: plan })
  positions[1] = 'option'
  expect(path.forms).toStrictEqual({ positions: ['storage', 'exact'], terminal: 'logical' })
  expect(Object.isFrozen(path.forms)).toBe(true)
  expect(Object.isFrozen(path.forms.positions)).toBe(true)
  expect(calls).toBe(1)
  for (const forged of [
    { positions, terminal: 'forged' },
    { terminal: 'logical' },
    Object.create(plan),
    { terminal: 'logical', positions: ['exact'] },
    { positions: ['exact', , 'storage'], terminal: 'declared' },
  ]) {
    expect(() => Node.Path({ segments: ['x'], ast: Option.none(), forms: forged })).toThrow()
  }
})
it('does not accidentally bless a logical suffix as declared at decode', async () => {
  const wire = JSON.parse(
    JSON.stringify(
      await Effect.runPromise(
        Artifact.encodeExpr(Eq.is(Path.compose(place, Path.root<typeof Row.Type>()), place)),
      ),
    ),
  )
  await expect(
    Effect.runPromise(Artifact.decodeForSchema(wire, { schema: Env, result: Schema.Boolean })),
  ).rejects.toThrow(/form exact|form "exact"|position 0|carries the form/)
})

it('keeps two untyped terminal choices in wire order', async () => {
  const term = Eq.is(free, explicit)
  const wire = JSON.parse(JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(term))))
  expect(JSON.stringify(wire)).toContain('"forms":["storage","storage"]')
  const decode = await Effect.runPromise(
    Artifact.decodeForSchema(wire, {
      schema: Row,
      result: Schema.Boolean,
      allowUntypedReads: true,
    }),
  )
  await observe(decode, env.row, false)
})

it('never reopens the supplied Schema Option while choosing the terminal', () => {
  const option = new Proxy(Option.some(Row.ast), {
    get() {
      throw Error('raw Option read')
    },
  })
  const path = Path.make<typeof Env.Type, typeof Row.Type>(['row'], option)
  expect(path.node.forms.terminal).toBe('declared')
  expect(Option.getOrThrow(path.node.ast)).toBe(Row.ast)
})
it('retains the narrowed place across a free root and a declared root', () => {
  const Selected = Row.check(Schema.makeFilter(() => true))
  const selected = Path.reroot<typeof Env.Type, typeof Row.Type>(place, Option.some(Selected.ast))
  const logical = Path.compose(selected, Path.root<typeof Row.Type>())
  expect(Option.getOrThrow(startOf(logical)).ast).toBe(Selected.ast)
  expect(Option.isNone(logical.node.ast)).toBe(true)
  const again = Expr.lift(logical, Path.forSchema(Row)).node
  if (!Node.$is('Path')(again)) throw Error('expected a path read')
  expect(Option.getOrThrow(again.ast)).toBe(Selected.ast)
  expect(Node.sameTerm(again, Path.compose(logical, Path.forSchema(Row)).node)).toBe(true)
})
it('rejects an explicit logical encoding of a storage-only read', async () => {
  const encoded = JSON.stringify(
    await Effect.runPromise(Artifact.encodeExpr(Eq.is(free, explicit))),
  )
  const changed = encoded.replace(
    '"forms":["storage","storage"]',
    '"forms":{"positions":["storage","storage"],"terminal":"logical"}',
  )
  expect(changed).not.toBe(encoded)
  await expect(
    Effect.runPromise(
      Artifact.decodeForSchema(JSON.parse(changed), {
        schema: Row,
        result: Schema.Boolean,
        allowUntypedReads: true,
      }),
    ),
  ).rejects.toThrow()
})
it('does not lower a scalar outside the logical domain as an admitted one', () => {
  const Root = Schema.Struct({ n: Schema.Int, b: Schema.BigInt, s: Schema.Symbol })
  expect(scalarPath([Root.ast], ['n'], 'logical')).toBe(true)
  for (const key of ['b', 's']) {
    expect(scalarPath([Root.ast], [key], 'declared')).toBe(true)
    expect(scalarPath([Root.ast], [key], 'logical')).toBe(false)
  }
})

it('a path made with a Schema and no read plan keeps the Schema it was given', () => {
  const V = Schema.Struct({ v: Schema.Option(Schema.Int) })
  const held = { v: Option.some(1) }
  const made = Node.Path({ segments: ['x'], ast: Option.some(V.ast) })
  expect(made.ast).toEqual(Option.some(V.ast))
  expect(made.forms).toEqual({ positions: ['storage', 'storage'], terminal: 'declared' })
  expect(Expr.evaluate(Expr.fromNode(made), { x: held })).toEqual(held)
})
