/**
 * Builds the conformance corpus of `metakit/safe-int-k3@1` (W4 step A4): each
 * rule's bundle beside the answers the reference gives for its calls. The
 * file is `test/fixtures/safe-int-k3.corpus.json`; `a4-corpus.test.ts`
 * rebuilds it and fails where it differs (`UPDATE_CORPUS=1` writes it).
 */
import { Effect, Option, Result } from 'effect'
import { Bool, Eq, Expr, Node, Opt, Num, Ord, Path, Str, type Expression } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Build from '@doeixd/metakit/build'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Language from '@doeixd/metakit/language'
import { operands } from '../../src/conformanceSamples.js'
import { holdsLoneSurrogate } from '../../src/portable.js'
import { generate, type Env as FixtureEnv } from '../support/generate.js'
import {
  boundary,
  doesNotApply,
  notYetDrawn,
  shapeCounts,
  shapes,
  type BoundaryAnswers,
  type Shape,
} from '../support/shapes.js'
import {
  Bump,
  BumpInner,
  canIncrement,
  envs,
  Freeze,
  noteLen,
  ops,
  remaining,
  Reopen,
  ReopenAndBump,
  UpdateCounter,
  type CounterMessage,
  type CounterState,
  type DocState,
  type EnvName,
  type OpsEnv,
  type OpsRow,
} from './rules.js'
import { slotShapes, valueShapes } from './replay.js'

export const corpusSeed = 20261201
const profile = Language.safeIntK3
const MAX = Number.MAX_SAFE_INTEGER

/** How many generated expressions the corpus keeps, and how many environments each is called with. */
const GENERATED = 300
const CALLS = 12

export interface CorpusCase {
  readonly name: string
  /** The key of `envs` the bundle is read against. */
  readonly env: EnvName
  readonly fingerprint: string
  readonly bundle: Artifact.PortableBundle
  readonly vectors: ReadonlyArray<Conformance.BundleVector>
}

/** The shapes of row 78 a corpus can hold: the profile has no list, date, fold, float or Option. */
export const corpusShapes: ReadonlyArray<Shape> = [
  shapes.delimiterKey,
  shapes.controlText,
  shapes.pastSafeRange,
  shapes.untakenBranch,
  shapes.targetColumn,
  shapes.schemaRule,
  shapes.caseOnlyLiterals,
  shapes.loneSurrogate,
  shapes.mixedArms,
]

const scalarsOnly = doesNotApply('the profile has no list, record, Option or Schema.Any slot')

/** The boundary shapes: a corpus's slots are scalars, so only an undeclared form applies. */
const corpusBoundary: BoundaryAnswers = {
  undeclaredShape: notYetDrawn(
    'a slot holding a form its Schema does not declare is a call the host must refuse; no broken vector holds one',
  ),
  extraKeys: scalarsOnly,
  absentAncestor: scalarsOnly,
  partialKeyedUnderOption: scalarsOnly,
  collectionForm: scalarsOnly,
  awkwardInRecord: scalarsOnly,
  twinSchemas: scalarsOnly,
  foldReadsOwnList: scalarsOnly,
  transportedFact: scalarsOnly,
  refusalOrder: scalarsOnly,
  optionExtraKey: scalarsOnly,
  plainOption: scalarsOnly,
  opaqueEquality: scalarsOnly,
  changingGetter: doesNotApply('a vector is plain data the corpus writes as JSON'),
}

/**
 * A call the host must refuse: `base`'s slots with the slot at `path`
 * replaced by `value`. Throws where the host would take it, so a vector
 * written here is outside the profile.
 */
const breakSlot = (
  bundle: Artifact.PortableBundle,
  base: Conformance.BundleVector,
  path: string,
  value: unknown,
): Conformance.BundleVector => {
  const at = bundle.slots.findIndex(slot => slot.path.join('.') === path)
  if (at === -1) throw new Error(`no slot ${path}`)
  const why = Conformance.slotProblem(bundle.slots[at]!, value)
  if (Option.isNone(why)) throw new Error(`the host takes ${String(value)} at ${path}`)
  const slots = base.slots.map((each, i) => (i === at ? value : each))
  return { slots, expected: { outsideProfile: why.value } }
}

interface Broken {
  readonly path: string
  readonly value: unknown
  readonly shapes?: ReadonlyArray<Shape>
  /** The call whose other slots it keeps: the first when not given. */
  readonly call?: number
}

/** What `env` holds at `path`, unread: evaluation reads a lone surrogate there as U+FFFD. */
const heldAt = (env: unknown, path: ReadonlyArray<string>): unknown =>
  path.reduce<unknown>(
    (held, key) =>
      typeof held === 'object' && held !== null
        ? Object.getOwnPropertyDescriptor(held, key)?.value
        : undefined,
    env,
  )

/**
 * The calls a host must refuse where an environment holds a lone surrogate. A
 * vector's slots are read as evaluation reads them, so none holds one; a host
 * is handed the text itself (`docs/bundles.md`, "Slots").
 */
const surrogateSlots = (
  bundle: Artifact.PortableBundle,
  environments: ReadonlyArray<unknown>,
): ReadonlyArray<Broken> =>
  environments.flatMap((env, call) =>
    bundle.slots.flatMap(({ path }): ReadonlyArray<Broken> => {
      const value = heldAt(env, path)
      return typeof value === 'string' && holdsLoneSurrogate(value)
        ? [{ path: path.join('.'), value, call, shapes: [shapes.loneSurrogate] }]
        : []
    }),
  )

export const buildCorpus = Effect.gen(function* () {
  const cases: Array<CorpusCase> = []
  const drawn = shapeCounts([...corpusShapes, ...boundary(corpusBoundary)])

  const add = (
    name: string,
    env: EnvName,
    bundle: Artifact.PortableBundle,
    vectors: ReadonlyArray<Conformance.BundleVector>,
    broken: ReadonlyArray<Broken>,
  ) => {
    const outside = broken.map(each => {
      drawn.drew(...(each.shapes ?? []))
      return breakSlot(bundle, vectors[each.call ?? 0]!, each.path, each.value)
    })
    cases.push({
      name,
      env,
      fingerprint: bundle.fingerprint,
      bundle,
      vectors: [...vectors, ...outside],
    })
  }

  const exprCase = <N extends EnvName>(
    name: string,
    env: N,
    expr: Expression<Path.EnvOf<(typeof envs)[N]>, unknown>,
    environments: ReadonlyArray<Path.EnvOf<(typeof envs)[N]>>,
    broken: ReadonlyArray<Broken> = [],
  ) =>
    Effect.gen(function* () {
      const bundle = yield* Artifact.encodeExprBundle(expr, { env: envs[env], profile })
      add(name, env, bundle, Conformance.bundleVectors(expr, bundle, environments), broken)
    })

  // 1. CounterAccount (adapter plan §7), with a matrix written out by hand.
  const statuses = ['open', 'frozen'] as const
  const states: ReadonlyArray<CounterState> = [
    ...statuses.flatMap(status =>
      [0, 5, 10].map(count => ({ count, limit: 10, status, note: 'hi' })),
    ),
    // `Add` past the maximum, and `remaining` past it below.
    { count: MAX, limit: MAX, status: 'open', note: null },
    { count: -MAX, limit: MAX, status: 'open', note: null },
  ]
  const notes = [null, 'hi', '   ', ' a ', ' x ']
  const viewStates = [
    ...states,
    ...notes.map(note => ({ count: 1, limit: 3, status: 'open' as const, note })),
  ]
  const pastSafe: Broken = { path: 'state.count', value: 2 ** 53, shapes: [shapes.pastSafeRange] }
  const nullLimit: Broken = { path: 'state.limit', value: null, shapes: [shapes.schemaRule] }
  const views = viewStates.map(state => ({ state }))
  yield* exprCase('counter/remaining', 'counter', remaining, views, [pastSafe, nullLimit])
  yield* exprCase('counter/canIncrement', 'counter', canIncrement, views, [
    pastSafe,
    { path: 'state.status', value: 'closed', shapes: [shapes.schemaRule] },
  ])
  yield* exprCase('counter/noteLen', 'counter', noteLen, views, [
    { path: 'state.note', value: 'a\u0000b' },
    { path: 'state.note', value: '\ud800', shapes: [shapes.loneSurrogate] },
  ])

  const messages: ReadonlyArray<CounterMessage> = [
    { _tag: 'Increment' },
    { _tag: 'Decrement' },
    { _tag: 'SetCount', count: -1 },
    { _tag: 'SetCount', count: 3 },
    { _tag: 'SetCount', count: 11 },
    // No change: the guard holds and the emit is suppressed.
    { _tag: 'Add', delta: 0 },
    { _tag: 'Add', delta: 2 },
    { _tag: 'Add', delta: MAX },
  ]
  const update = yield* Artifact.encodeTransitionBundle(UpdateCounter, { profile })
  add(
    'counter/UpdateCounter',
    'updateCounter',
    update,
    Conformance.bundleVectors(
      UpdateCounter,
      update,
      states.flatMap(state => messages.map(msg => ({ state, input: { msg }, supplied: {} }))),
    ),
    [
      { path: 'input.msg._tag', value: 'Reset', shapes: [shapes.schemaRule] },
      { path: 'input.msg.count', value: 2 ** 53, shapes: [shapes.pastSafeRange] },
      { path: 'state.count', value: null, shapes: [shapes.schemaRule] },
    ],
  )
  const freeze = yield* Artifact.encodeTransitionBundle(Freeze, { profile })
  add(
    'counter/Freeze',
    'freeze',
    freeze,
    Conformance.bundleVectors(
      Freeze,
      freeze,
      states.map(state => ({ state, input: {}, supplied: {} })),
    ),
    [{ path: 'state.status', value: 'thawed', shapes: [shapes.schemaRule] }],
  )
  const bump = yield* Artifact.encodeTransitionBundle(Bump, { profile })
  add(
    'trap/an add write that refuses under a guard that holds',
    'bump',
    bump,
    Conformance.bundleVectors(
      Bump,
      bump,
      states.flatMap(state => [1, -1, MAX].map(by => ({ state, input: { by }, supplied: {} }))),
    ),
    [],
  )
  const docs: ReadonlyArray<DocState> = [
    { phase: { _tag: 'Closed' }, inner: null },
    { phase: { _tag: 'Closed' }, inner: { n: MAX } },
    { phase: { _tag: 'Editing', draft: 'x' }, inner: null },
    { phase: { _tag: 'Editing', draft: '' }, inner: { n: 1 } },
    { phase: { _tag: 'Editing', draft: 'y' }, inner: { n: MAX } },
  ]
  for (const [name, rule] of [
    ['a tag written alone, unwritable on another variant', Reopen],
    ['a field of a record that may be null, unwritable where it is', BumpInner],
    ['an unwritable write beside a refused value', ReopenAndBump],
  ] as const) {
    const bundle = yield* Artifact.encodeTransitionBundle(rule, { profile })
    add(
      `trap/${name}`,
      'doc',
      bundle,
      Conformance.bundleVectors(
        rule,
        bundle,
        docs.map(state => ({ state, input: {}, supplied: {} })),
      ),
      [],
    )
  }

  // 2. One bundle per admitted operator over every awkward value in each position, and
  //    one per position whose argument refuses where `r` is the maximum.
  const base: OpsRow = {
    i0: null,
    i1: null,
    t0: null,
    t1: null,
    b0: null,
    b1: null,
    r: 0,
    value: null,
    key: null,
    tag: 'a',
    mode: null,
  }
  const row = (fields: Partial<OpsRow>): OpsEnv => ({ row: { ...base, ...fields } })
  const pools = {
    int: [null, 0, 1, -1, 7, MAX, -MAX],
    text: [
      null,
      '',
      'a',
      'A',
      ' a ',
      // The white space `str.trim` takes off, and one it keeps.
      '\t a\r\n',
      ' ',
      'É',
      'é',
      '🚀',
      // Two texts differing only above the BMP.
      '😀',
      '😁',
      ...shapes.controlText.values,
    ],
    bool: [null, true, false],
  } as const
  type Kind = keyof typeof pools
  const kindOf = (operand: string): Kind =>
    operand === 'boolean' ? 'bool' : operand === 'text' ? 'text' : 'int'
  const fieldsByKind = { int: ['i0', 'i1'], text: ['t0', 't1'], bool: ['b0', 'b1'] } as const
  // Every operator of the profile takes one or two operands.
  const field = (kind: Kind, position: number) => fieldsByKind[kind][position === 0 ? 0 : 1]
  const refusing = <A>(arg: Expression<OpsEnv, A>) =>
    Expr.when(Ord.lt(Num.add(ops.r, 1), 0), { then: arg, else: arg })
  const product = (
    lists: ReadonlyArray<ReadonlyArray<unknown>>,
  ): ReadonlyArray<ReadonlyArray<unknown>> =>
    lists.reduce<ReadonlyArray<ReadonlyArray<unknown>>>(
      (rows, list) => rows.flatMap(prefix => list.map(each => [...prefix, each])),
      [[]],
    )
  for (const id of profile.operators) {
    const kinds = operands[id].map(kindOf)
    const fields = kinds.map(field)
    const args: ReadonlyArray<Expression<OpsEnv, unknown>> = fields.map(name => ops[name])
    const op = Build.coreOps[id]
    const rowOf = (values: ReadonlyArray<unknown>, extra: Partial<OpsRow> = {}) =>
      row({ ...Object.fromEntries(fields.map((name, i) => [name, values[i]])), ...extra })
    yield* exprCase(
      `op/${id}`,
      'ops',
      Build.call<OpsEnv, unknown>(op, args),
      product(kinds.map(kind => pools[kind])).map(values => rowOf(values)),
    )
    for (const [position] of kinds.entries()) {
      const wrapped = args.map((arg, i) => (i === position ? refusing(arg) : arg))
      const others = product(
        kinds.map((kind, i) => (i === position ? [pools[kind][1]] : pools[kind])),
      )
      yield* exprCase(
        `op/${id}/refused-${position}`,
        'ops',
        Build.call<OpsEnv, unknown>(op, wrapped),
        [
          ...others.map(values => rowOf(values, { r: MAX })),
          ...others.map(values => rowOf(values, { r: 0 })),
          rowOf(others[0]!, { r: null }),
        ],
      )
    }
  }

  // 3. The traps of the adapter plan §3.2, and row 78's shapes a profile can hold.
  const traps: ReadonlyArray<
    readonly [string, Expression<OpsEnv, unknown>, ReadonlyArray<OpsEnv>, ReadonlyArray<Broken>?]
  > = [
    [
      'bool.and(false, refused)',
      Bool.and(false, refusing(ops.b0)),
      [row({ r: MAX }), row({ r: MAX, b0: true })],
    ],
    ['bool.or(true, refused)', Bool.or(true, refusing(ops.b0)), [row({ r: MAX })]],
    ['eq.is(null, null)', Eq.is(ops.i0, ops.i1), [row({}), row({ i0: 1 })]],
    ['eq.equals(null, null)', Eq.equals(ops.i0, ops.i1), [row({}), row({ i0: 1 })]],
    ['null.coalesce(1, refused)', Opt.getOrElse(1, Num.add(ops.r, 1)), [row({ r: MAX })]],
    ['null.coalesce(refused, 1)', Opt.getOrElse(Num.add(ops.r, 1), 1), [row({ r: MAX })]],
    [
      'if with a refusing untaken arm',
      Expr.when(ops.b0, { then: ops.i0, else: Num.add(ops.r, 1) }),
      [row({ b0: true, i0: 4, r: MAX }), row({ b0: false, r: MAX }), row({ b0: null, r: MAX })],
    ],
    [
      'match with a refusing untaken arm',
      Expr.match(ops.tag, { a: ops.i0, A: Num.add(ops.r, 1) }),
      [row({ tag: 'a', i0: 4, r: MAX }), row({ tag: 'A', r: MAX })],
    ],
    [
      'match on null without otherwise',
      // Built as a node: `Expr.match` takes no subject typed nullable, but a bundle may hold one.
      Build.wrap<OpsEnv, unknown>(
        Node.Match({
          on: Path.nodeOf(ops.mode),
          cases: [
            ['x', Node.Lit({ value: 1 })],
            ['y', Node.Lit({ value: 2 })],
          ],
          otherwise: Option.none(),
        }),
      ),
      [row({ mode: null }), row({ mode: 'x' }), row({ mode: 'y' })],
      // An unlisted value, which the host refuses before the match meets it.
      [{ path: 'row.mode', value: 'z', shapes: [shapes.schemaRule] }],
    ],
    [
      'match on null with otherwise, and on an unlisted value',
      Expr.matchOrElse(ops.t0, { a: 1 }, 2),
      [row({ t0: null }), row({ t0: 'a' }), row({ t0: 'b' }), row({ t0: 'A' })],
    ],
  ]
  for (const [name, expr, environments, broken] of traps) {
    yield* exprCase(`trap/${name}`, 'ops', expr, environments, broken)
  }

  const branchNulls = [row({ b0: null, r: MAX, t0: 'a' }), row({ b0: true, r: 0, t0: 'a' })]
  yield* exprCase(
    'shape/untaken branch under a null condition',
    'ops',
    Expr.when(ops.b0, {
      then: shapes.untakenBranch.branches[2],
      else: Str.concat(ops.t0, '\u007f'),
    }),
    branchNulls,
  )
  yield* exprCase(
    'shape/refusing branches under a null condition',
    'ops',
    Expr.when(ops.b0, { then: Num.add(ops.r, 1), else: Num.neg(Num.add(ops.r, 1)) }),
    branchNulls,
  )
  drawn.drew(shapes.untakenBranch)
  yield* exprCase(
    'shape/fields named as json_each names its columns',
    'ops',
    Num.add(ops.value, Str.len(ops.key)),
    [
      row({}),
      row({ value: 1, key: 'ab' }),
      row({ value: MAX, key: 'x' }),
      row({ value: 0, key: '' }),
    ],
  )
  const cased = [row({ tag: 'a' }), row({ tag: 'A' })]
  yield* exprCase('shape/literals differing only in case', 'ops', Eq.is(ops.tag, 'a'), cased)
  yield* exprCase(
    'shape/a match on literals differing only in case',
    'ops',
    Expr.match(ops.tag, { a: 1, A: 2 }),
    cased,
  )
  yield* exprCase(
    'shape/arms of different kinds',
    'ops',
    Expr.when(ops.b0, { then: ops.i0, else: ops.t0 }),
    [row({ b0: true, i0: 3 }), row({ b0: false, t0: 'x' }), row({ b0: null })],
  )
  drawn.drew(shapes.mixedArms)

  // 4. W1's generated expressions that the profile admits, each called in a dozen environments.
  const generated = generate(corpusSeed, 4_000)
  const pool = generated.map(each => each.env)
  let kept = 0
  for (const [index, { expr, env, shapes: held }] of generated.entries()) {
    if (kept === GENERATED) break
    const encoded = yield* Effect.result(
      Artifact.encodeExprBundle(expr, { env: envs.fixture, profile }),
    )
    if (Result.isFailure(encoded)) continue
    kept++
    drawn.drew(...held)
    const environments: ReadonlyArray<FixtureEnv> = [
      env,
      ...Array.from(
        { length: CALLS - 1 },
        (_, j) => pool[(index * 7 + j * 131 + 1) % pool.length]!,
      ),
    ]
    add(
      `generated/${index}`,
      'fixture',
      encoded.success,
      Conformance.bundleVectors(expr, encoded.success, environments),
      surrogateSlots(encoded.success, environments),
    )
  }

  // What the vectors and slots hold of row 78's shapes.
  for (const { bundle, vectors } of cases) {
    drawn.drew(...slotShapes(bundle))
    for (const { slots } of vectors) drawn.drew(...valueShapes(slots))
  }

  const corpus = {
    format: 'metakit-conformance@1',
    profile: {
      id: profile.id,
      operators: [...profile.operators].sort(),
      kinds: ['bool', 'int', 'text'],
      nodes: [...profile.nodes].sort(),
      writes: ['add', 'set'],
      limits: { maxDepth: profile.limits.maxDepth, maxNodes: profile.limits.maxNodes },
    },
    seed: corpusSeed,
    cases,
  }
  return { corpus, drawn, generated: kept }
})
