/**
 * Declarative migration constructors (`Migration.make`, `Migration.carry`,
 * `Migration.compose`, `Migration.chain`, `Migration.reversible`).
 *
 * A `'value'` module: imports zero readers (`eval`, `prove`, `sql`, `compile`,
 * `hash`, `history*`). All Schema hardening (`frozen`, `unwalkable`, `rebuilt`),
 * closedness, secret-flow enforcement, and `WholeCheck` / `HoldPlan` compilation
 * happen once at definition time.
 */
import { Option, Pipeable, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import {
  assertClosed,
  hardenSchema,
  mergeSuppliedSchemas,
  substituteRoot,
  unwrapStructAst,
} from './migrationAst.js'
import { carriedPlaces } from './migrationCarried.js'
import type {
  Migration,
  MigrationChain,
  MigrationEnv,
  MigrationKeeps,
  MigrationPaths,
  MigrationPostEnv,
  MigrationPostPaths,
  ReversibleMigration,
} from './migrationTypes.js'
import * as Node from './node.js'
import * as Bool from './ops/bool.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import * as Rec from './ops/rec.js'
import * as Path from './path.js'
import { put } from './platform.js'
import type { Expr, PathAccessor } from './path.js'
import { assertNoRedactedLeak, assertNoRedactedRead, collectRedactedPaths } from './redactedFlow.js'
import type { NoSupplied } from './transitionShape.js'
import { checkerOf } from './wholeCheck.js'
import { writePlanOf } from './writeHoldsOf.js'
import { refuseCallsApart, refuseComposedApart, refuseStoredApart } from './ops/passedOn.js'

/** The Schema of each supplied value, by name: `{ now: Schema.Int, currency: Schema.String }`. */
export type MigrationSuppliedShape = Readonly<Record<string, Schema.Top>>

/** Keys of `T` that are optional (`Schema.optionalKey`). */
type OptionalKeysOf<T> = {
  [K in keyof T]-?: {} extends Pick<T, K> ? K : never
}[keyof T]

/**
 * Required fields of `To` that cannot be copied directly from `From` are required;
 * compatible fields and `optionalKey` fields of `To` are optional overrides.
 */
export type CarryOverrides<Env, From, To> = {
  readonly [
    K in Exclude<keyof To, OptionalKeysOf<To>> as K extends keyof From
      ? Path.Read<From[K]> extends Path.Read<To[K]>
        ? never
        : K
      : K
  ]: ExprInput<Env, Path.Read<To[K]>>
} & {
  readonly [
    K in keyof To as K extends OptionalKeysOf<To>
      ? K
      : K extends keyof From
        ? Path.Read<From[K]> extends Path.Read<To[K]>
          ? K
          : never
        : never
  ]?: ExprInput<Env, Path.Read<To[K]>>
}

type MergeSupplied<A, B> = [keyof A] extends [never] ? B : [keyof B] extends [never] ? A : A & B

const migrationProto = /* @__PURE__ */ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  toJSON(this: { readonly _tag: string; readonly isTotal?: boolean }) {
    return {
      _id: `metakit/${this._tag}`,
      ...(this.isTotal === undefined ? {} : { isTotal: this.isTotal }),
    }
  },
  toString(this: { readonly _tag: string }) {
    return `${this._tag}()`
  },
  [Symbol.for('nodejs.util.inspect.custom')](this: { readonly _tag: string }) {
    return `${this._tag}()`
  },
}))()

const buildMigration = <From, To, Supplied>(parts: {
  readonly fromSchema: Schema.Codec<From, unknown, unknown, unknown>
  readonly toSchema: Schema.Codec<To, unknown, unknown, unknown>
  readonly suppliedSchema: Option.Option<Schema.Codec<Supplied, unknown, unknown, unknown>>
  readonly isTotal: boolean
  readonly when: Node.Node
  readonly transform: Node.Node
  readonly ensures: Option.Option<Node.Node>
  readonly keeps: Omit<MigrationKeeps, 'carried'>
}): Migration<From, To, Supplied> => {
  assertClosed(parts.when, ['from', 'supplied'], 'Migration.make', 'when')
  assertClosed(parts.transform, ['from', 'supplied'], 'Migration.make', 'transform')
  if (Option.isSome(parts.ensures)) {
    assertClosed(parts.ensures.value, ['from', 'supplied', 'to'], 'Migration.make', 'ensures')
  }

  const fromRedacted = collectRedactedPaths(SchemaAST.toType(parts.fromSchema.ast), ['from'])
  const suppliedRedacted = Option.match(parts.suppliedSchema, {
    onNone: (): ReadonlyArray<ReadonlyArray<string>> => [],
    onSome: s => collectRedactedPaths(SchemaAST.toType(s.ast), ['supplied']),
  })
  const toRedacted = collectRedactedPaths(SchemaAST.toType(parts.toSchema.ast), ['to'])
  const sourceRedacted = [...fromRedacted, ...suppliedRedacted]

  assertNoRedactedRead(parts.when, sourceRedacted, 'Migration.make', 'when')
  assertNoRedactedLeak(
    parts.transform,
    SchemaAST.toType(parts.toSchema.ast),
    sourceRedacted,
    'Migration.make',
    'transform',
  )
  if (Option.isSome(parts.ensures)) {
    assertNoRedactedRead(
      parts.ensures.value,
      [...sourceRedacted, ...toRedacted],
      'Migration.make',
      'ensures',
    )
  }

  return Object.freeze(
    Object.assign(Object.create(migrationProto) as Migration<From, To, Supplied>, {
      _tag: 'Migration' as const,
      fromSchema: parts.fromSchema,
      toSchema: parts.toSchema,
      suppliedSchema: parts.suppliedSchema,
      isTotal: parts.isTotal,
      when: wrap<MigrationEnv<From, Supplied>, boolean | null>(parts.when),
      transform: wrap<MigrationEnv<From, Supplied>, To>(parts.transform),
      ensures: Option.map(parts.ensures, n =>
        wrap<MigrationPostEnv<From, To, Supplied>, boolean | null>(n),
      ),
      keeps: {
        ...parts.keeps,
        carried: carriedPlaces(parts.transform, SchemaAST.toType(parts.toSchema.ast)),
      },
    }),
  )
}

/**
 * Define a declarative migration from `from` to `to` (with optional host-`supplied` context).
 * Omit `when` for a total migration; provide `when` for a partial migration.
 */
export const make = <
  F extends Schema.Top,
  T extends Schema.Top,
  Sup extends MigrationSuppliedShape = NoSupplied,
>(config: {
  readonly from: F
  readonly to: T
  readonly supplied?: Sup
  readonly when?: (
    env: MigrationPaths<F['Type'], Path.EnvOf<Sup>>,
  ) => ExprInput<MigrationEnv<F['Type'], Path.EnvOf<Sup>>, boolean | null>
  readonly transform: (
    env: MigrationPaths<F['Type'], Path.EnvOf<Sup>>,
  ) => ExprInput<MigrationEnv<F['Type'], Path.EnvOf<Sup>>, Path.ReadOf<T['Type']>>
  readonly ensures?: (
    env: MigrationPostPaths<F['Type'], T['Type'], Path.EnvOf<Sup>>,
  ) => ExprInput<MigrationPostEnv<F['Type'], T['Type'], Path.EnvOf<Sup>>, boolean | null>
}): Migration<F['Type'], T['Type'], Path.EnvOf<Sup>> => {
  const fromRebuilt = hardenSchema('from', config.from)
  const toRebuilt = hardenSchema('to', config.to)
  const hasSupplied = config.supplied !== undefined && Object.keys(config.supplied).length > 0
  const suppliedRebuilt: Option.Option<Schema.Codec<Path.EnvOf<Sup>, unknown, unknown, unknown>> =
    hasSupplied
      ? Option.some(
          // cast: Schema.Struct(Sup) decodes to Path.EnvOf<Sup> (conditional over unresolved Sup)
          hardenSchema('supplied', Schema.Struct(config.supplied!)) as unknown as Schema.Codec<
            Path.EnvOf<Sup>,
            unknown,
            unknown,
            unknown
          >,
        )
      : Option.none()

  // Terms and plans speak of a place by the Schema as it is declared, as a step's do; only a check runs the rebuilt one.
  const [fromAst, toAst] = [SchemaAST.toType(config.from.ast), SchemaAST.toType(config.to.ast)]
  const suppliedAst = SchemaAST.toType(Schema.Struct(config.supplied ?? {}).ast)
  type Env = MigrationEnv<F['Type'], Path.EnvOf<Sup>>
  type PostEnv = MigrationPostEnv<F['Type'], T['Type'], Path.EnvOf<Sup>>

  const paths: MigrationPaths<F['Type'], Path.EnvOf<Sup>> = {
    from: Path.accessor<Env, F['Type']>(['from'], Option.some(fromAst)),
    supplied: Path.accessor<Env, Path.EnvOf<Sup>>(['supplied'], Option.some(suppliedAst)),
  }
  const isTotal = config.when === undefined
  const whenNode = isTotal ? Node.Lit({ value: true }) : toNode(config.when!(paths))
  const transform = config.transform(paths)
  const transformNode = toNode(transform)
  // Asked of a transform as it is written: composed, each has passed the read between them already.
  refuseStoredApart(toAst, transformNode, transform, 'Migration.make')
  const ensuresNode =
    config.ensures === undefined
      ? Option.none<Node.Node>()
      : Option.some(
          toNode(
            config.ensures({
              from: Path.accessor<PostEnv, F['Type']>(['from'], Option.some(fromAst)),
              supplied: Path.accessor<PostEnv, Path.EnvOf<Sup>>(
                ['supplied'],
                Option.some(suppliedAst),
              ),
              to: Path.accessor<PostEnv, T['Type']>(['to'], Option.some(toAst)),
            }),
          ),
        )
  for (const node of [whenNode, transformNode, ...Option.toArray(ensuresNode)])
    refuseCallsApart(node)

  const keeps = {
    from: checkerOf(fromRebuilt),
    supplied: Option.map(suppliedRebuilt, checkerOf),
    to: checkerOf(toRebuilt),
    toHoldPlan: Option.map(writePlanOf(toAst, []), compiled => compiled.writeHolds),
  }

  return buildMigration<F['Type'], T['Type'], Path.EnvOf<Sup>>({
    fromSchema: config.from as Schema.Codec<F['Type'], unknown, unknown, unknown>,
    toSchema: config.to as Schema.Codec<T['Type'], unknown, unknown, unknown>,
    suppliedSchema: suppliedRebuilt,
    isTotal,
    when: whenNode,
    transform: transformNode,
    ensures: ensuresNode,
    keeps,
  })
}

/**
 * Ergonomic struct evolution helper: emits an ordinary `rec.make` node that
 * carries compatible fields from `from` into `to` and applies `overrides`.
 * Refuses ambiguous auto-carry of `optionalKey + NullOr` fields.
 */
export const carry = <
  Env,
  From extends Readonly<Record<string, unknown>>,
  ToSchema extends Schema.Top & { readonly Type: object },
>(
  from: PathAccessor<Env, From>,
  to: ToSchema,
  overrides: CarryOverrides<Env, From, ToSchema['Type']>,
): Expr<Env, ToSchema['Type']> => {
  const fromAst = Path.isPath(from) ? Path.astOf(from) : Option.none()
  if (Option.isNone(fromAst)) {
    throw new Error('[metakit] Migration.carry: "from" must be a typed struct path')
  }
  const fromStruct = Option.getOrThrowWith(
    unwrapStructAst(fromAst.value),
    () => new Error('[metakit] Migration.carry: "from" must point to a Schema.Struct'),
  )
  const toStruct = Option.getOrThrowWith(
    unwrapStructAst(to.ast),
    () => new Error('[metakit] Migration.carry: "to" must be a Schema.Struct'),
  )

  const fromProps = new Map<string, SchemaAST.PropertySignature>()
  for (const prop of fromStruct.propertySignatures) {
    if (typeof prop.name === 'string') fromProps.set(prop.name, prop)
  }

  const given = overrides as Readonly<Record<string, unknown>>
  const toDeclared = new Set<string>()
  const fields: Record<string, unknown> = {}

  for (const prop of toStruct.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    const name = prop.name
    toDeclared.add(name)
    if (Object.hasOwn(given, name)) {
      put(fields, name, given[name])
      continue
    }
    const fromProp = fromProps.get(name)
    const toAbsence = absenceOf(prop.type)
    if (fromProp !== undefined) {
      if (toAbsence.forms.omitted && toAbsence.declaresNull) {
        throw new Error(
          `[metakit] Migration.carry: field "${name}" is both optionalKey and NullOr; pass an explicit override or use Rec.make`,
        )
      }
      put(fields, name, Path.child(from, name, fromProp.type))
      continue
    }
    if (name === '_tag' && SchemaAST.isLiteral(prop.type) && !toAbsence.forms.omitted) {
      continue
    }
    if (toAbsence.forms.omitted) continue
    throw new Error(`[metakit] Migration.carry: missing required field "${name}"`)
  }

  for (const key of Object.keys(given)) {
    if (!toDeclared.has(key)) {
      throw new Error(`[metakit] Migration.carry: "${key}" is not a field of this struct`)
    }
  }

  // cast: fields holds every required field of `to` as an ExprInput over `Env`
  return Rec.make(to, fields as never) as Expr<Env, ToSchema['Type']>
}

const unread = (why: string): never => {
  throw new Error(`[metakit] Migration: ${why}`)
}

/**
 * Fuse two migrations `V1 -> V2` and `V2 -> V3` into one `Migration<V1, V3, S1 & S2>`
 * via capture-avoiding path substitution.
 */
export const compose = <V1, V2, V3, S1, S2>(
  m1: Migration<V1, V2, S1>,
  m2: Migration<V2, V3, S2>,
): Migration<V1, V3, MergeSupplied<S1, S2>> => {
  if (m1.toSchema.ast !== m2.fromSchema.ast) {
    throw new Error('[metakit] Migration.compose: m1.toSchema must match m2.fromSchema')
  }
  const mergedSupplied = mergeSuppliedSchemas(
    [
      m1.suppliedSchema as Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
      m2.suppliedSchema as Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
    ],
    'Migration.compose',
  )

  const firstTransform = Path.nodeOf(m1.transform)
  const secondTransform = Path.nodeOf(m2.transform)
  const m2When = substituteRoot(
    Path.nodeOf(m2.when),
    'from',
    firstTransform,
    unread,
    m1.toSchema.ast,
  )
  const isTotal = m1.isTotal && m2.isTotal
  const whenNode = isTotal
    ? Node.Lit({ value: true })
    : m1.isTotal
      ? m2When
      : m2.isTotal
        ? Path.nodeOf(m1.when)
        : Path.nodeOf(Bool.and(m1.when, wrap<unknown, boolean | null>(m2When)))
  refuseComposedApart(
    m2.toSchema.ast,
    secondTransform,
    read => substituteRoot(read, 'from', firstTransform, unread, m1.toSchema.ast),
    'Migration.compose',
  )
  const transformNode = substituteRoot(
    secondTransform,
    'from',
    firstTransform,
    unread,
    m1.toSchema.ast,
  )

  const e1 = Option.map(m1.ensures, e =>
    substituteRoot(Path.nodeOf(e), 'to', firstTransform, unread, m1.toSchema.ast),
  )
  const e2 = Option.map(m2.ensures, e =>
    substituteRoot(Path.nodeOf(e), 'from', firstTransform, unread, m1.toSchema.ast),
  )
  const ensuresNode: Option.Option<Node.Node> =
    Option.isSome(e1) && Option.isSome(e2)
      ? Option.some(
          Path.nodeOf(
            Bool.and(
              wrap<unknown, boolean | null>(e1.value),
              wrap<unknown, boolean | null>(e2.value),
            ),
          ),
        )
      : Option.orElse(e1, () => e2)

  const keeps = {
    from: m1.keeps.from,
    supplied: Option.map(mergedSupplied, checkerOf),
    to: m2.keeps.to,
    toHoldPlan: m2.keeps.toHoldPlan,
  }

  return buildMigration<V1, V3, MergeSupplied<S1, S2>>({
    fromSchema: m1.fromSchema,
    toSchema: m2.toSchema,
    suppliedSchema: mergedSupplied as Option.Option<
      Schema.Codec<MergeSupplied<S1, S2>, unknown, unknown, unknown>
    >,
    isTotal,
    when: whenNode,
    transform: transformNode,
    ensures: ensuresNode,
    keeps,
  })
}

/**
 * The hops `chain` accepts: each one re-stated with its `From` taken from the
 * previous hop's `To`, so a hop that does not meet its predecessor is an error
 * on that hop's argument. An interim form: once `Migration` has a top type,
 * the hops are constrained by it instead of being read through `infer`.
 */
type ChainHops<Hops extends ReadonlyArray<unknown>> = {
  readonly [K in keyof Hops]: Hops[K] extends Migration<infer From, infer To, infer Sup>
    ? Migration<K extends '0' ? From : ChainPrevTo<Hops, K>, To, Sup>
    : never
}

/** The `To` of the hop before position `K` (the tuple shifted right by one). */
type ChainPrevTo<Hops extends ReadonlyArray<unknown>, K> = K extends keyof [unknown, ...Hops]
  ? ChainTo<[unknown, ...Hops][K]>
  : never

type ChainFrom<Hop> = Hop extends Migration<infer From, infer _To, infer _Sup> ? From : never
type ChainTo<Hop> = Hop extends Migration<infer _From, infer To, infer _Sup> ? To : never

type ChainLastTo<Hops extends ReadonlyArray<unknown>> = Hops extends readonly [
  ...infer _Init,
  infer Last,
]
  ? ChainTo<Last>
  : never

type ChainSupplied<Hops extends ReadonlyArray<unknown>, Acc = NoSupplied> = Hops extends readonly [
  infer Head,
  ...infer Tail,
]
  ? ChainSupplied<
      Tail,
      MergeSupplied<Acc, Head extends Migration<infer _From, infer _To, infer Sup> ? Sup : never>
    >
  : Acc

/**
 * Chain an ordered sequence of migration hops without AST substitution. Each
 * hop's `From` must be the previous hop's `To`; a hop that does not meet is a
 * type error on that hop, and a value that bypasses the types throws.
 */
export function chain<const Hops extends readonly [unknown, ...Array<unknown>]>(
  ...steps: { readonly [K in keyof Hops]: Hops[K] & NoInfer<ChainHops<Hops>[K]> }
): MigrationChain<ChainFrom<Hops[0]>, ChainLastTo<Hops>, ChainSupplied<Hops>>
export function chain(
  ...steps: ReadonlyArray<Migration<unknown, unknown, unknown>>
): MigrationChain<unknown, unknown, unknown> {
  if (steps.length === 0) {
    throw new Error('[metakit] Migration.chain: expected at least one migration')
  }
  for (let i = 0; i < steps.length - 1; i++) {
    const cur = steps[i]!
    const next = steps[i + 1]!
    if (cur.toSchema.ast !== next.fromSchema.ast) {
      throw new Error(
        `[metakit] Migration.chain: step ${i} toSchema does not match step ${i + 1} fromSchema`,
      )
    }
  }
  const mergedSupplied = mergeSuppliedSchemas(
    steps.map(s => s.suppliedSchema),
    'Migration.chain',
  )
  const first = steps[0]!
  const last = steps[steps.length - 1]!
  return Object.freeze(
    Object.assign(Object.create(migrationProto) as MigrationChain<unknown, unknown, unknown>, {
      _tag: 'MigrationChain' as const,
      fromSchema: first.fromSchema,
      toSchema: last.toSchema,
      suppliedSchema: mergedSupplied,
      suppliedCheck: Option.map(mergedSupplied, checkerOf),
      steps: Object.freeze([...steps]),
    }),
  )
}

/** Pair a forward (`up`) and rollback (`down`) migration with an optional equivalence predicate. */
export const reversible = <From, To, SupUp = NoSupplied, SupDown = NoSupplied>(config: {
  readonly up: Migration<From, To, SupUp>
  readonly down: Migration<To, From, SupDown>
  readonly equivalence?: (env: {
    readonly before: PathAccessor<{ readonly before: From; readonly after: From }, From>
    readonly after: PathAccessor<{ readonly before: From; readonly after: From }, From>
  }) => ExprInput<{ readonly before: From; readonly after: From }, boolean | null>
}): ReversibleMigration<From, To, SupUp, SupDown> => {
  if (config.up.toSchema.ast !== config.down.fromSchema.ast) {
    throw new Error('[metakit] Migration.reversible: up.toSchema must match down.fromSchema')
  }
  if (config.down.toSchema.ast !== config.up.fromSchema.ast) {
    throw new Error('[metakit] Migration.reversible: down.toSchema must match up.fromSchema')
  }
  type EqEnv = { readonly before: From; readonly after: From }
  const eqNode =
    config.equivalence === undefined
      ? Option.none<Node.Node>()
      : Option.some(
          toNode(
            config.equivalence({
              before: Path.accessor<EqEnv, From>(['before'], Option.some(config.up.fromSchema.ast)),
              after: Path.accessor<EqEnv, From>(['after'], Option.some(config.up.fromSchema.ast)),
            }),
          ),
        )
  if (Option.isSome(eqNode)) {
    assertClosed(eqNode.value, ['before', 'after'], 'Migration.reversible', 'equivalence')
    const beforeRedacted = collectRedactedPaths(SchemaAST.toType(config.up.fromSchema.ast), [
      'before',
    ])
    const afterRedacted = collectRedactedPaths(SchemaAST.toType(config.up.fromSchema.ast), [
      'after',
    ])
    assertNoRedactedRead(
      eqNode.value,
      [...beforeRedacted, ...afterRedacted],
      'Migration.reversible',
      'equivalence',
    )
  }
  return Object.freeze(
    Object.assign(Object.create(migrationProto) as ReversibleMigration<From, To, SupUp, SupDown>, {
      _tag: 'ReversibleMigration' as const,
      up: config.up,
      down: config.down,
      equivalence: Option.map(eqNode, n => wrap<EqEnv, boolean | null>(n)),
    }),
  )
}
