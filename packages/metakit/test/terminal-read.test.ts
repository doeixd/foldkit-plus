import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Eq, Expr, Path, Arr, Sets } from '../src/index.js'
import * as Node from '../src/node.js'
import * as Artifact from '../src/artifact.js'
import * as Interpreter from '../src/interpreter.js'
import { startOf } from '../src/pathRoot.js'
import { placeAstOf } from '../src/schemaAt.js'
import { scalarPath } from '../src/passes/heldAsts.js'
import { UNDECLARED_OPTION } from '../src/portable.js'

const Row = Schema.Struct({ x: Schema.Struct({ v: Schema.Option(Schema.Int) }) })
const Env = Schema.Struct({ row: Row })
/** A read with a Schema does not see `extra`; one with none does, so the two still answer apart. */
const env = { row: { x: { v: Option.some(1), extra: 2 } } }
const free = Path.of<typeof Row.Type>().x
const typed = Path.from(Row).x
const place = Path.from(Env).row
const explicit = Expr.fromNode<typeof Row.Type, Path.Read<typeof Row.Type.x>>(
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
/** A read that passes on what is held gives an Option no Schema declares, which no equality takes. */
const observeRefused = async <E>(term: Expr.Expr<E, boolean>, input: E & Expr.PartialEnv<E>) => {
  const refused = { _tag: 'Failure', failure: { detail: UNDECLARED_OPTION } }
  expect(Expr.evalResult(term, input)).toMatchObject(refused)
  expect(Expr.evalResult(Expr.residualize(term, input), input)).toMatchObject(refused)
  const prepared = await Effect.runPromise(Interpreter.prepare(term))
  expect(prepared.evaluateSync(input)).toMatchObject(refused.failure)
}
it('preserves terminal across prefixes', async () => {
  const everywhere = (term: Expr.Expr<typeof Row.Type, boolean>) =>
    [
      Expr.lift(place, term),
      Expr.lift(Path.of<typeof Env.Type>().row, term),
      Expr.fromNode<typeof Env.Type, boolean>(Node.inSlice(Path.nodeOf(term), ['row'])),
    ] as const
  const converted = Eq.is(typed, free)
  await observe(converted, env.row, false)
  for (const term of everywhere(converted)) await observe(term, env, false)
  const held = Eq.is(explicit, free)
  await observeRefused(held, env.row)
  for (const term of everywhere(held)) await observeRefused(term, env)
  const composed = Path.compose(place, free)
  const composedNode = Path.nodeOf(composed)
  // Storage knows the declaration of x, but the logical read keeps its undeclared field.
  expect(Option.getOrThrow(placeAstOf(composedNode))).toBe(Row.fields.x.ast)
  expect(composedNode.ast).toEqual(Option.none())
  expect(Expr.evaluate(composed, env)).toEqual({ v: 1, extra: 2 })
  expect(Node.sameTerm(composedNode, Path.nodeOf(Expr.lift(place, explicit)))).toBe(false)
  expect(Node.sameTerm(composedNode, Path.nodeOf(Expr.lift(place, free)))).toBe(true)
  await observe(Eq.is(composed, Path.compose(place, typed)), env, false)
})
it('distinguishes root conversion and place', async () => {
  const identity = Path.root<typeof Row.Type>()
  const comparison = Eq.is(identity, Path.forSchema(Row))
  await observe(comparison, env.row, false)
  // There the two would be one read, so the term would answer another thing than it does alone.
  expect(() => Expr.lift(place, comparison)).toThrow('is read by its Schema')
  const composed = Path.compose(place, identity)
  expect(Path.astOf(composed)).toStrictEqual(Path.astOf(place))
  await observe(Eq.is(composed, place), env, true)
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
it('an operation is given what its place holds, whose read alone its Schema does not admit', () => {
  const Checked = Schema.Struct({ n: Sets.of(Schema.Int) }).check(
    Schema.makeFilter(row => row.n instanceof Set),
  )
  const Parent = Schema.Struct({ r: Checked })
  const sample = { r: { n: new Set([5]) } }
  const source = Path.from(Parent).r
  const joined = Path.compose(source, Path.root<typeof Checked.Type>())
  const op = Operation.define({ id: 'read.sensitive', args: [Checked], returns: Schema.Boolean })
  expect(Schema.is(Parent)(sample)).toBe(true)
  expect(Expr.evaluate(joined, sample)).toEqual({ n: [5] })
  expect(Schema.is(Checked)(Expr.evaluate(joined, sample))).toBe(false)
  expect(foreignCallArgsWithin(op.descriptor, [Path.nodeOf(source)])).toBe(true)
  expect(foreignCallArgsWithin(op.descriptor, [Path.nodeOf(joined)])).toBe(true)
  // A term shown to be within is one a call takes, though the read is not of the Schema.
  const foreign = Operation.implementations(
    'terminal-read',
    Operation.implement(op, row => row.n instanceof Set),
  )
  expect(Expr.evaluate(op(source), sample, { foreign })).toBe(true)
  expect(Expr.evaluate(op(joined), sample, { foreign })).toBe(true)
})
it('a read of a whole place gives a set no Schema describes as it is held', () => {
  const Parent = Schema.Struct({ r: Schema.Struct({ n: Schema.Unknown }) })
  const joined = Path.compose(Path.from(Parent).r, Path.root<{ readonly n: unknown }>())
  expect(Expr.evaluate(joined, { r: { n: new Set([5]) } })).toStrictEqual({ n: new Set([5]) })
})
it('preserves a storage declaration across a logical root and subsequent typed root', () => {
  const Parent = Schema.Struct({ n: Schema.Option(Schema.Int) })
  const source = Path.from(Parent).n
  const free = Path.root<number | null>()
  const typed = Path.forSchema(Schema.NullOr(Schema.Int))
  const a = Path.compose(Path.compose(source, free), typed)
  const b = Path.compose(source, Path.compose(free, typed))
  expect(Node.sameTerm(Path.nodeOf(a), Path.nodeOf(b))).toBe(true)
  expect(Expr.evaluate(a, { n: Option.some(7) })).toBe(7)
  expect(Path.set(a, { n: Option.none() }, 7)).toStrictEqual({ n: Option.some(7) })
})
it('keeps a bound read attached to the correct row', async () => {
  for (const items of [
    Path.forSchema(Schema.Array(Row)),
    Path.of<ReadonlyArray<typeof Row.Type>>(),
  ]) {
    await observe(
      Arr.any(items, item => Expr.lift(item, Eq.is(typed, free))),
      [env.row],
      false,
    )
  }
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
it('carries the whole of a place, composed with a root path, as the read of the place', async () => {
  const wire = JSON.parse(
    JSON.stringify(
      await Effect.runPromise(
        Artifact.encodeExpr(Eq.is(Path.compose(place, Path.root<typeof Row.Type>()), place)),
      ),
    ),
  )
  const back = await Effect.runPromise(
    Artifact.decodeForSchema(wire, { schema: Env, result: Schema.Boolean }),
  )
  expect(Node.sameTerm(Path.nodeOf(back), Path.nodeOf(Eq.is(place, place)))).toBe(true)
  await observe(back, env, true)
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
  await observeRefused(decode, env.row)
})

it('never reopens the supplied Schema Option while choosing the terminal', () => {
  const option = new Proxy(Option.some(Row.ast), {
    get() {
      throw Error('raw Option read')
    },
  })
  const path = Path.make<typeof Env.Type, typeof Row.Type>(['row'], option)
  const node = Path.nodeOf(path)
  expect(node.forms.terminal).toBe('declared')
  expect(Option.getOrThrow(node.ast)).toBe(Row.ast)
})
it('retains the narrowed place across a free root and a declared root', () => {
  const Selected = Row.check(Schema.makeFilter(() => true))
  const selected = Path.reroot<typeof Env.Type, typeof Row.Type>(place, Option.some(Selected.ast))
  const logical = Path.compose(selected, Path.root<typeof Row.Type>())
  expect(Option.getOrThrow(startOf(logical)).ast).toBe(Selected.ast)
  expect(Option.getOrThrow(Path.nodeOf(logical).ast)).toBe(Selected.ast)
  const again = Path.nodeOf(Expr.lift(logical, Path.forSchema(Row)))
  if (!Node.$is('Path')(again)) throw Error('expected a path read')
  expect(Option.getOrThrow(again.ast)).toBe(Selected.ast)
  expect(Node.sameTerm(again, Path.nodeOf(Path.compose(logical, Path.forSchema(Row))))).toBe(true)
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
  // And reads by it: a term holds no Option.
  expect(Expr.evaluate(Expr.fromNode(made), { x: held })).toEqual({ v: 1 })
})
