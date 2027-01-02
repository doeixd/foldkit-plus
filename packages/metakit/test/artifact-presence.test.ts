import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Bool, Expr, Node, Opt, Path } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Language from '../src/language.js'

const phase = (val: Schema.Top, other: Schema.Top) =>
  Schema.Struct({
    phase: Schema.Union([
      Schema.Struct({ _tag: Schema.Literal('Editing'), val }),
      Schema.Struct({ _tag: Schema.Literal('Closed'), val: other }),
    ]),
  })

const Editing = Schema.Struct({ _tag: Schema.Literal('Editing'), val: Schema.NullOr(Schema.Int) })
const State = Schema.Struct({
  phase: Schema.Union([
    Editing,
    Schema.Struct({ _tag: Schema.Literal('Closed'), val: Schema.String }),
  ]),
})

it('a map inside a match keeps the declaration from the selected case', async () => {
  const root = Path.forSchema(State)
  const expr = Expr.matchTagsExhaustive(root.phase, {
    Editing: ({ val }) => Opt.map(val, value => value),
    Closed: () => -1,
  })
  const wire = await Effect.runPromise(Artifact.encodeExpr(expr))
  const decoded = await Effect.runPromise(
    Artifact.decodeForSchema(wire, { schema: State, result: Schema.NullOr(Schema.Int) }),
  )
  for (const val of [7, null]) {
    expect(Expr.evaluate(decoded, { phase: { _tag: 'Editing', val } })).toBe(val)
  }
  expect(Expr.evaluate(decoded, { phase: { _tag: 'Closed', val: 'no' } })).toBe(-1)
})

it.each([
  [Schema.NullOr(Schema.Int), Schema.String, 7],
  [Schema.Option(Schema.Int), Schema.Unknown, Option.some(7)],
] as const)(
  'narrows the selected raw declaration under a presence guard %#',
  async (value, other, val) => {
    const schema = phase(value, other)
    const root = Path.forSchema(schema)
    const member = Schema.Struct({ _tag: Schema.Literal('Editing'), val: value })
    const edit = Path.reroot<typeof schema.Type, typeof member.Type>(
      root.phase,
      Option.some(member.ast),
    )
    const present = Path.reroot<typeof schema.Type, number>(edit.val, Option.some(Schema.Int.ast))
    const expr = Expr.fromNode(
      Node.Match({
        on: Path.nodeOf(root.phase._tag),
        cases: [
          [
            'Editing',
            Node.If({
              cond: Path.nodeOf(Opt.isSome(edit.val)),
              then: Path.nodeOf(present),
              otherwise: Node.Lit({ value: 0 }),
            }),
          ],
          ['Closed', Node.Lit({ value: -1 })],
        ],
        otherwise: Option.none(),
      }),
    )
    const wire = await Effect.runPromise(Artifact.encodeExpr(expr))
    const decoded = await Effect.runPromise(
      Artifact.decodeForSchema(wire, { schema, result: Schema.Int }),
    )
    expect(Expr.evaluate(decoded, { phase: { _tag: 'Editing', val } })).toBe(7)
  },
)

const env = { state: Schema.Struct({ opt: Schema.NullOr(Schema.Int) }) }
const options = { env, profile: Language.safeIntK3 }
const opt = Path.forEnv(env).state.opt
const present = Path.nodeOf(Path.reroot(opt, Option.some(Schema.Int.ast)))
const guard = Opt.isSome(opt)
const zero = Node.Lit({ value: 0 })

it('an expression bundle proves presence only in the guarded arm', async () => {
  const expr = Expr.fromNode(Node.If({ cond: Path.nodeOf(guard), then: present, otherwise: zero }))
  const bundle = await Effect.runPromise(Artifact.encodeExprBundle(expr, options))
  const decoded = await Effect.runPromise(Artifact.decodeBundle(bundle, options))
  expect(decoded.fingerprint).toBe(bundle.fingerprint)
})

it.each([
  ['shared with the other branch', guard, present],
  ['reached through a disjunction', Bool.or(guard, true), zero],
] as const)('refuses a bundle with an unproved claim %s', async (_, condition, otherwise) => {
  const expr = Expr.fromNode(Node.If({ cond: Path.nodeOf(condition), then: present, otherwise }))
  const claim = { _tag: 'ArtifactClaimError', fact: 'read', at: 'state.opt' }
  expect(
    await Effect.runPromise(Effect.flip(Artifact.encodeExprBundle(expr, options))),
  ).toMatchObject(claim)

  // Older writers could send these nodes. Keep the guard's slot and the expression's own hash.
  const envelope = await Effect.runPromise(Artifact.encodeExprBundle(guard, options))
  const { nodes } = await Effect.runPromise(Artifact.encodeExpr(expr))
  const fingerprint = await Effect.runPromise(Artifact.fingerprint(expr))
  const bundle = { ...envelope, nodes, node: nodes.length - 1, fingerprint }
  expect(
    await Effect.runPromise(Effect.flip(Artifact.decodeBundle(bundle, options))),
  ).toMatchObject(claim)
})
