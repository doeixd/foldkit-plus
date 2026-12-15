/**
 * JavaScript lowering kept in an `EvidenceStore`: each lowered ES module is
 * keyed by the definition's executable hash (`metakit/transition@6`,
 * `metakit/machine@4`, `metakit/expr@4`), `Target.identity` over `jsTarget`
 * (`metakit/target@1`), and static mode (`clientOnly` for `machineClient`),
 * with zero instance data in the key.
 */
import { Effect, Option, Schema } from 'effect'
import * as Artifact from './artifact.js'
import * as Compile from './compile.js'
import * as Kit from './kit.js'
import type { Machine } from './machine.js'
import { LowerUnsupportedError, Pipeline, Target } from './pass.js'
import type { Expr } from './path.js'
import type { Transition } from './transition.js'

/** Options for `@doeixd/metakit/compile/stored`. */
export interface StoredCompileOptions extends Compile.CompileOptions {
  readonly trust?: Artifact.StoreTrust
}

/** Stored ES module source, its output hash, its evidence key, and reuse/verification flags. */
export type StoredModule = Artifact.StoredResult<string>

type JsTargetLike = Target.Target<
  string,
  {
    readonly lowerExpr: (typeof Compile.jsTarget)['capabilities']['lowerExpr']
    readonly lowerStep: (typeof Compile.jsTarget)['capabilities']['lowerStep']
    readonly lowerMachine: (typeof Compile.jsTarget)['capabilities']['lowerMachine']
  },
  {
    readonly print: (typeof Compile.jsTarget)['endings']['print']
  }
>

/** Who lowers: a stored module is served only to the same compiler target identity. */
export interface JsCompiler {
  readonly id: string
  readonly target: JsTargetLike
}

/** The package's JavaScript compiler target. */
export const jsCompiler: JsCompiler = {
  id: '@doeixd/metakit/compile',
  target: Compile.jsTarget,
}

type JsCapability = 'lowerExpr' | 'lowerStep' | 'lowerMachine'
type StoredError =
  | LowerUnsupportedError
  | Artifact.EncodeError
  | Artifact.Hash.Unhashable
  | Artifact.EvidenceMismatchError

const readerOf = (
  compiler: JsCompiler,
  capability: JsCapability,
  front: Kit.Front.Front,
): { readonly id: string; readonly version: string } => ({
  id: compiler.id,
  version: Artifact.targetIdentity({
    target: compiler.target,
    capability,
    front,
    ending: 'print',
  }).digest,
})

const keyOf = (
  compiler: JsCompiler,
  capability: JsCapability,
  fingerprint: Artifact.Hash.Digest,
  assumptions: Readonly<Record<string, string | number | boolean>>,
  front: Kit.Front.Front,
): Effect.Effect<Artifact.EvidenceKey, Artifact.Hash.Unhashable> =>
  Artifact.evidenceKey({
    fingerprint,
    reader: readerOf(compiler, capability, front),
    profile: 'js',
    assumptions,
  }).pipe(Effect.map(Option.getOrThrow))

const resolveModule = <In>(
  key: Artifact.EvidenceKey,
  pipeline: Pipeline.SyncPipeline<
    In,
    Parameters<JsTargetLike['endings']['print']['run']>[0],
    LowerUnsupportedError
  >,
  print: JsTargetLike['endings']['print'],
  input: In,
  trust: Artifact.StoreTrust | undefined,
): Effect.Effect<
  StoredModule,
  LowerUnsupportedError | Artifact.EvidenceMismatchError,
  Artifact.EvidenceStore
> =>
  Artifact.resolveKept({
    key,
    schema: Schema.String,
    ...(trust !== undefined ? { trust } : {}),
    compute: Effect.gen(function* () {
      const program = yield* Effect.fromResult(Pipeline.runSync(pipeline, input))
      return yield* Effect.fromResult(print.run(program))
    }),
  })

/** The doors of `@doeixd/metakit/compile/stored`, parameterized over `compiler` for version-bump tests. */
export const storedWith = (compiler: JsCompiler) => {
  const lowerMachineFor = <State, Transitions extends Readonly<Record<string, unknown>>>(
    definition: Machine<State, Transitions>,
    clientOnly: boolean,
    options?: StoredCompileOptions,
  ): Effect.Effect<StoredModule, StoredError, Artifact.EvidenceStore> =>
    Effect.gen(function* () {
      const front = options?.front ?? Kit.Front.standard
      // cast: `Machine<State, Transitions>` carries transition arms structurally matching `MachineDefinition`.
      const { executable } = yield* Artifact.machineHashes(
        definition as unknown as Artifact.MachineDefinition,
      )
      const key = yield* keyOf(
        compiler,
        'lowerMachine',
        executable,
        { kind: 'machine', clientOnly },
        front,
      )
      const pipeline = Target.capability(compiler.target, 'lowerMachine', front)
      // cast: lowering reads a machine's parts regardless of its type parameters
      const input = {
        definition: definition as Machine<unknown, Readonly<Record<string, unknown>>>,
        clientOnly,
      }
      return yield* resolveModule(
        key,
        pipeline,
        compiler.target.endings.print,
        input,
        options?.trust,
      )
    })

  return {
    /** Lower `definition` to ES module source, kept under its executable hash (`metakit/transition@6`). */
    transition: <State, Input, Emit, Supplied>(
      definition: Transition<State, Input, Emit, Supplied>,
      options?: StoredCompileOptions,
    ): Effect.Effect<StoredModule, StoredError, Artifact.EvidenceStore> =>
      Effect.gen(function* () {
        const front = options?.front ?? Kit.Front.standard
        const { executable } = yield* Artifact.transitionHashes(definition)
        const key = yield* keyOf(compiler, 'lowerStep', executable, { kind: 'transition' }, front)
        const pipeline = Target.capability(compiler.target, 'lowerStep', front)
        return yield* resolveModule(
          key,
          pipeline,
          compiler.target.endings.print,
          definition,
          options?.trust,
        )
      }),

    /** Lower `definition` to ES module source (all arms), kept under its executable hash (`metakit/machine@4`). */
    machine: <State, Transitions extends Readonly<Record<string, unknown>>>(
      definition: Machine<State, Transitions>,
      options?: StoredCompileOptions,
    ): Effect.Effect<StoredModule, StoredError, Artifact.EvidenceStore> =>
      lowerMachineFor(definition, false, options),

    /** Lower `definition` to client-only ES module source, kept under its executable hash (`metakit/machine@4`). */
    machineClient: <State, Transitions extends Readonly<Record<string, unknown>>>(
      definition: Machine<State, Transitions>,
      options?: StoredCompileOptions,
    ): Effect.Effect<StoredModule, StoredError, Artifact.EvidenceStore> =>
      lowerMachineFor(definition, true, options),

    /** Lower `expression` to ES module source, kept under its executable hash (`metakit/expr@4`). */
    expr: <Env, A>(
      expression: Expr<Env, A>,
      options?: StoredCompileOptions,
    ): Effect.Effect<StoredModule, StoredError, Artifact.EvidenceStore> =>
      Effect.gen(function* () {
        const front = options?.front ?? Kit.Front.standard
        const digest = yield* Artifact.fingerprint(expression)
        const key = yield* keyOf(compiler, 'lowerExpr', digest, { kind: 'expr' }, front)
        const pipeline = Target.capability(compiler.target, 'lowerExpr', front)
        return yield* resolveModule(
          key,
          pipeline,
          compiler.target.endings.print,
          expression.node,
          options?.trust,
        )
      }),
  }
}
