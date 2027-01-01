/**
 * Machine migration constructors (`Migration.machine`, `Migration.keep`,
 * `Migration.upcast`, `Migration.retire`).
 *
 * A `'value'` module: imports zero readers (`eval`, `prove`, `sql`, `compile`,
 * `hash`, `history*`). Enforces typed arm references (Rule 22), exhaustive arm
 * coverage, strict exact-origin preservation (`client -> client`, `answer -> answer`,
 * `internal -> internal`), secret-flow safety, and `ReadonlyMap` arm lookup.
 */
import { Match, Option, Pipeable, Schema, SchemaAST } from 'effect'
import { isAnswerArm, isInternalArm, type InputOf, type SuppliedOf } from './machineTypes.js'
import { memberName } from './member.js'
import { assertClosed, hardenSchema } from './migrationAst.js'
import { carriedPlaces } from './migrationCarried.js'
import type {
  AnyMachine,
  ArmMigration,
  ArmOriginKind,
  CompiledArmMigration,
  MachineArmOf,
  MachineMigration,
  MachineStateOf,
  Migration,
  UpcastEnv,
  UpcastPaths,
} from './migrationTypes.js'
import * as Node from './node.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import { refuseStoredApart } from './ops/passedOn.js'
import * as Path from './path.js'
import type { Expr } from './path.js'
import {
  assertNoRedactedLeak,
  assertNoRedactedRead,
  collectRedactedPaths,
  isRedactedTarget,
} from './redactedFlow.js'
import { areSame, whyNotSame } from './schemaSame.js'
import type { NoSupplied, Transition, TransitionEnv } from './transitionShape.js'
import { checkerOf } from './wholeCheck.js'
import { writePlanOf } from './writeHoldsOf.js'

type NamedArm = { readonly name: string }

type StateOfArm<T> = T extends {
  readonly when: Expr<TransitionEnv<infer S, never, never>, boolean | null>
}
  ? S
  : never

type RuntimeArm = Transition<unknown, unknown, unknown, unknown> & NamedArm

const machineMigrationProto = /* @__PURE__ */ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  toJSON(this: { readonly dispositions: ReadonlyMap<string, CompiledArmMigration> }) {
    return {
      _id: 'metakit/MachineMigration',
      arms: [...this.dispositions.keys()],
    }
  },
  toString(this: { readonly dispositions: ReadonlyMap<string, CompiledArmMigration> }) {
    return `MachineMigration(${[...this.dispositions.keys()].join(', ')})`
  },
  [Symbol.for('nodejs.util.inspect.custom')](this: {
    readonly dispositions: ReadonlyMap<string, CompiledArmMigration>
  }) {
    return `MachineMigration(${[...this.dispositions.keys()].join(', ')})`
  },
}))()

const originOfArm = (arm: unknown): ArmOriginKind =>
  isAnswerArm(arm) ? 'answer' : isInternalArm(arm) ? 'internal' : 'client'

/**
 * Identity arm disposition: keeps `fromArm` as `toArm` (unchanged or renamed).
 * Compile-time error if `InputOf<FromArm>` or `SuppliedOf<FromArm>` is not assignable to `ToArm`.
 */
export const keep = <FromArm extends NamedArm, ToArm extends NamedArm>(
  fromArm: FromArm,
  toArm: InputOf<FromArm> extends InputOf<ToArm>
    ? SuppliedOf<FromArm> extends SuppliedOf<ToArm>
      ? ToArm
      : never
    : never,
  options?: { readonly commutes?: boolean },
): ArmMigration<StateOfArm<FromArm>, FromArm, ToArm> =>
  Object.freeze({
    _tag: 'Keep' as const,
    fromArm,
    toArm,
    commutes: options?.commutes ?? false,
  })

type UpcastSuppliedOption<FromState, FromArm, ToArm> =
  SuppliedOf<FromArm> extends SuppliedOf<ToArm>
    ? {
        readonly supplied?: (
          env: UpcastPaths<FromState, FromArm>,
        ) => ExprInput<UpcastEnv<FromState, FromArm>, SuppliedOf<ToArm>>
      }
    : {
        readonly supplied: (
          env: UpcastPaths<FromState, FromArm>,
        ) => ExprInput<UpcastEnv<FromState, FromArm>, SuppliedOf<ToArm>>
      }

/**
 * Declarative expression upcaster mapping `{ state, input, supplied }` from `fromArm`
 * to `InputOf<ToArm>` (and optionally `SuppliedOf<ToArm>`).
 */
export const upcast = <FromArm extends NamedArm, ToArm extends NamedArm>(
  fromArm: FromArm,
  toArm: ToArm,
  config: {
    readonly when?: (
      env: UpcastPaths<StateOfArm<FromArm>, FromArm>,
    ) => ExprInput<UpcastEnv<StateOfArm<FromArm>, FromArm>, boolean | null>
    readonly input: (
      env: UpcastPaths<StateOfArm<FromArm>, FromArm>,
    ) => ExprInput<UpcastEnv<StateOfArm<FromArm>, FromArm>, InputOf<ToArm>>
    readonly commutes?: boolean
  } & UpcastSuppliedOption<StateOfArm<FromArm>, FromArm, ToArm>,
): ArmMigration<StateOfArm<FromArm>, FromArm, ToArm> => {
  const arm = fromArm as unknown as RuntimeArm
  const stateAst = Option.map(arm.stateSchema, s => s.ast)
  const inputAst = Option.map(arm.inputSchema, s => s.ast)
  const suppliedAst = Option.some(
    Option.match(arm.suppliedSchema, {
      onNone: () => Schema.Struct({}).ast,
      onSome: s => s.ast,
    }),
  )

  type Env = UpcastEnv<StateOfArm<FromArm>, FromArm>
  const paths: UpcastPaths<StateOfArm<FromArm>, FromArm> = {
    state: Path.accessor<Env, StateOfArm<FromArm>>(['state'], stateAst),
    input: Path.accessor<Env, InputOf<FromArm>>(['input'], inputAst),
    supplied: Path.accessor<Env, SuppliedOf<FromArm>>(['supplied'], suppliedAst),
  }

  const whenNode =
    config.when === undefined ? Node.Lit({ value: true }) : toNode(config.when(paths))
  const to = toArm as unknown as RuntimeArm
  /** The term of `given`, which the arm it is sent to stores by `schema` as a write does. */
  const sent = (given: unknown, schema: RuntimeArm['inputSchema'], part: string): Node.Node => {
    const node = toNode(given)
    if (Option.isSome(schema))
      refuseStoredApart(
        SchemaAST.toType(schema.value.ast),
        node,
        given,
        `Migration.upcast: ${part}`,
      )
    return node
  }
  const inputNode = sent(config.input(paths), to.inputSchema, 'input')
  const suppliedNode =
    config.supplied === undefined
      ? Option.none<Node.Node>()
      : Option.some(sent(config.supplied(paths), to.suppliedSchema, 'supplied'))

  assertClosed(whenNode, ['state', 'input', 'supplied'], 'Migration.upcast', 'when')
  assertClosed(inputNode, ['state', 'input', 'supplied'], 'Migration.upcast', 'input')
  if (Option.isSome(suppliedNode)) {
    assertClosed(suppliedNode.value, ['state', 'input', 'supplied'], 'Migration.upcast', 'supplied')
  }

  return Object.freeze({
    _tag: 'Upcast' as const,
    fromArm,
    toArm,
    when: wrap<Env, boolean | null>(whenNode),
    input: wrap<Env, InputOf<ToArm>>(inputNode),
    supplied: Option.map(suppliedNode, n => wrap<Env, SuppliedOf<ToArm>>(n)),
    commutes: config.commutes ?? false,
  })
}

/** Explicitly retire an arm or wait-answer with a non-empty `reason`. */
export const retire = <FromArm extends NamedArm>(
  fromArm: FromArm,
  reason: string,
): ArmMigration<StateOfArm<FromArm>, FromArm, never> => {
  if (reason.trim().length === 0) {
    throw new Error('[metakit] Migration.retire: reason must be non-empty')
  }
  return Object.freeze({
    _tag: 'Retire' as const,
    fromArm,
    reason,
  })
}

type CoveredArmNames<Dispositions extends ReadonlyArray<{ readonly fromArm: NamedArm }>> =
  Dispositions[number]['fromArm']['name']

type ExhaustiveArmsCheck<
  M1 extends AnyMachine,
  Dispositions extends ReadonlyArray<{ readonly fromArm: NamedArm }>,
> = [Exclude<keyof M1['transitions'] & string, CoveredArmNames<Dispositions>>] extends [never]
  ? {}
  : {
      readonly _missingArms: Exclude<
        keyof M1['transitions'] & string,
        CoveredArmNames<Dispositions>
      >
    }

const checkSuppliedCompatible = (
  fromTag: string,
  toTag: string,
  fromSup: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
  toSup: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
): void => {
  if (Option.isNone(toSup)) return
  if (Option.isNone(fromSup)) {
    throw new Error(
      `[metakit] Migration.machine: arm "${fromTag}" -> "${toTag}" requires a supplied transform because the target arm declares supplied values`,
    )
  }
  const problem = whyNotSame(fromSup.value.ast, toSup.value.ast)
  if (Option.isSome(problem)) {
    throw new Error(
      `[metakit] Migration.machine: arm "${fromTag}" -> "${toTag}" has incompatible supplied Schemas: ${problem.value}; provide a supplied transform in Migration.upcast`,
    )
  }
}

const assertIdentityRedactedPreserved = (
  fromSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
  toSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
  root: 'input' | 'supplied',
  clause: string,
): void => {
  if (Option.isNone(fromSchema) || Option.isNone(toSchema)) return
  const fromAst = SchemaAST.toType(fromSchema.value.ast)
  const redactedPaths = collectRedactedPaths(fromAst, [root])
  if (redactedPaths.length === 0) return
  const toAst = SchemaAST.toType(toSchema.value.ast)
  if (areSame(fromAst, toAst)) return
  for (const sourcePath of redactedPaths) {
    const targetPath = sourcePath.slice(1)
    if (!isRedactedTarget(toAst, targetPath)) {
      const targetName = targetPath.length === 0 ? '<root>' : targetPath.join('.')
      throw new Error(
        `[metakit] Migration.machine: ${clause} cannot flow redacted place "${sourcePath.join('.')}" into plain target "${targetName}"`,
      )
    }
  }
}

const compileTargetChecks = (toArm: RuntimeArm) => {
  const rebuiltInput = Option.map(toArm.inputSchema, s => hardenSchema('target input', s))
  const rebuiltSupplied = Option.map(toArm.suppliedSchema, s => hardenSchema('target supplied', s))
  return {
    toInputCheck: Option.map(rebuiltInput, checkerOf),
    toInputHoldPlan: Option.flatMap(toArm.inputSchema, s =>
      Option.map(writePlanOf(SchemaAST.toType(s.ast), []), c => c.writeHolds),
    ),
    toSuppliedCheck: Option.map(rebuiltSupplied, checkerOf),
    toSuppliedHoldPlan: Option.flatMap(toArm.suppliedSchema, s =>
      Option.map(writePlanOf(SchemaAST.toType(s.ast), []), c => c.writeHolds),
    ),
  }
}

type AnyArmDisposition<FromArm, ToArm> =
  | {
      readonly _tag: 'Keep'
      readonly fromArm: FromArm
      readonly toArm: ToArm
      readonly commutes: boolean
    }
  | {
      readonly _tag: 'Upcast'
      readonly fromArm: FromArm
      readonly toArm: ToArm
      readonly when: Expr<never, boolean | null>
      readonly input: Expr<never, unknown>
      readonly supplied: Option.Option<Expr<never, unknown>>
      readonly commutes: boolean
    }
  | {
      readonly _tag: 'Retire'
      readonly fromArm: FromArm
      readonly reason: string
    }

/**
 * Define a machine migration `M1 -> M2` pairing a state `Migration` with
 * exhaustive, typed-ref arm dispositions (`keep`, `upcast`, `retire`).
 */
export const machine = <
  M1 extends AnyMachine,
  M2 extends AnyMachine,
  Supplied = NoSupplied,
  const Dispositions extends ReadonlyArray<AnyArmDisposition<MachineArmOf<M1>, MachineArmOf<M2>>> =
    ReadonlyArray<AnyArmDisposition<MachineArmOf<M1>, MachineArmOf<M2>>>,
>(
  config: {
    readonly from: M1
    readonly to: M2
    readonly state: Migration<MachineStateOf<M1>, MachineStateOf<M2>, Supplied>
    readonly commands: (arms: {
      readonly from: M1['transitions']
      readonly to: M2['transitions']
    }) => Dispositions
  } & ExhaustiveArmsCheck<M1, Dispositions>,
): MachineMigration<M1, M2, Supplied> => {
  if (config.state.fromSchema.ast !== config.from.stateSchema.ast) {
    throw new Error('[metakit] Migration.machine: state.fromSchema must match from.stateSchema')
  }
  if (config.state.toSchema.ast !== config.to.stateSchema.ast) {
    throw new Error('[metakit] Migration.machine: state.toSchema must match to.stateSchema')
  }

  const rawDispositions = config.commands({
    from: config.from.transitions,
    to: config.to.transitions,
  })

  const stateRedacted = collectRedactedPaths(SchemaAST.toType(config.from.stateSchema.ast), [
    'state',
  ])
  const dispositions = new Map<string, CompiledArmMigration>()

  for (const disp of rawDispositions) {
    const fromArm = disp.fromArm as unknown as RuntimeArm
    const fromTag = memberName(config.from.transitions, fromArm, 'Migration.machine', 'from arm')
    if (dispositions.has(fromTag)) {
      throw new Error(`[metakit] Migration.machine: duplicate disposition for arm "${fromTag}"`)
    }
    const fromOrigin = originOfArm(fromArm)

    const compiled: CompiledArmMigration = Match.valueTags(disp, {
      Retire: ({ reason }) =>
        Object.freeze({
          _tag: 'Retire' as const,
          fromTag,
          origin: fromOrigin,
          reason,
        }),
      Keep: ({ toArm: rawTo, commutes }) => {
        const toArm = rawTo as unknown as RuntimeArm
        const toTag = memberName(config.to.transitions, toArm, 'Migration.machine', 'to arm')
        const toOrigin = originOfArm(toArm)
        if (fromOrigin !== toOrigin) {
          throw new Error(
            `[metakit] Migration.machine: arm "${fromTag}" (${fromOrigin}) cannot map to "${toTag}" (${toOrigin}); origin must be preserved`,
          )
        }
        checkSuppliedCompatible(fromTag, toTag, fromArm.suppliedSchema, toArm.suppliedSchema)

        assertIdentityRedactedPreserved(
          fromArm.inputSchema,
          toArm.inputSchema,
          'input',
          `arm "${fromTag}" keep input`,
        )
        assertIdentityRedactedPreserved(
          fromArm.suppliedSchema,
          toArm.suppliedSchema,
          'supplied',
          `arm "${fromTag}" keep supplied`,
        )

        return Object.freeze({
          _tag: 'Keep' as const,
          fromTag,
          toTag,
          origin: fromOrigin,
          commutes,
          ...compileTargetChecks(toArm),
        })
      },
      Upcast: ({ toArm: rawTo, when, input, supplied, commutes }) => {
        const toArm = rawTo as unknown as RuntimeArm
        const toTag = memberName(config.to.transitions, toArm, 'Migration.machine', 'to arm')
        const toOrigin = originOfArm(toArm)
        if (fromOrigin !== toOrigin) {
          throw new Error(
            `[metakit] Migration.machine: arm "${fromTag}" (${fromOrigin}) cannot map to "${toTag}" (${toOrigin}); origin must be preserved`,
          )
        }
        if (Option.isNone(supplied)) {
          checkSuppliedCompatible(fromTag, toTag, fromArm.suppliedSchema, toArm.suppliedSchema)
        }

        const inputRedacted = Option.match(fromArm.inputSchema, {
          onNone: (): ReadonlyArray<ReadonlyArray<string>> => [],
          onSome: s => collectRedactedPaths(SchemaAST.toType(s.ast), ['input']),
        })
        const suppliedRedacted = Option.match(fromArm.suppliedSchema, {
          onNone: (): ReadonlyArray<ReadonlyArray<string>> => [],
          onSome: s => collectRedactedPaths(SchemaAST.toType(s.ast), ['supplied']),
        })
        const allRedacted = [...stateRedacted, ...inputRedacted, ...suppliedRedacted]

        assertNoRedactedRead(
          Path.nodeOf(when),
          allRedacted,
          'Migration.machine',
          `arm "${fromTag}" when`,
        )
        if (Option.isSome(toArm.inputSchema)) {
          assertNoRedactedLeak(
            Path.nodeOf(input),
            SchemaAST.toType(toArm.inputSchema.value.ast),
            allRedacted,
            'Migration.machine',
            `arm "${fromTag}" input`,
          )
        }
        if (Option.isSome(toArm.suppliedSchema)) {
          if (Option.isSome(supplied)) {
            assertNoRedactedLeak(
              Path.nodeOf(supplied.value),
              SchemaAST.toType(toArm.suppliedSchema.value.ast),
              allRedacted,
              'Migration.machine',
              `arm "${fromTag}" supplied`,
            )
          } else {
            assertIdentityRedactedPreserved(
              fromArm.suppliedSchema,
              toArm.suppliedSchema,
              'supplied',
              `arm "${fromTag}" supplied`,
            )
          }
        }

        const goesTo = (
          term: Option.Option<Expr<never, unknown>>,
          schema: RuntimeArm['inputSchema'],
        ) =>
          Option.flatMap(Option.all({ term, schema }), each =>
            carriedPlaces(Path.nodeOf(each.term), SchemaAST.toType(each.schema.ast)),
          )
        return Object.freeze({
          _tag: 'Upcast' as const,
          fromTag,
          toTag,
          origin: fromOrigin,
          when: when as Expr<UpcastEnv<unknown, unknown>, boolean | null>,
          input: input as Expr<UpcastEnv<unknown, unknown>, unknown>,
          supplied: supplied as Option.Option<Expr<UpcastEnv<unknown, unknown>, unknown>>,
          commutes,
          ...compileTargetChecks(toArm),
          inputCarried: goesTo(Option.some(input), toArm.inputSchema),
          suppliedCarried: goesTo(supplied, toArm.suppliedSchema),
        })
      },
    })

    dispositions.set(fromTag, compiled)
  }

  for (const armTag of Object.keys(config.from.transitions)) {
    if (!dispositions.has(armTag)) {
      throw new Error(`[metakit] Migration.machine: missing disposition for arm "${armTag}"`)
    }
  }

  return Object.freeze(
    Object.assign(Object.create(machineMigrationProto) as MachineMigration<M1, M2, Supplied>, {
      _tag: 'MachineMigration' as const,
      from: config.from,
      to: config.to,
      state: config.state,
      dispositions: dispositions as ReadonlyMap<string, CompiledArmMigration>,
    }),
  )
}
