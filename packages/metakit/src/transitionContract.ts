/**
 * Body-less transition contracts (`Transition.contract`): Schemas, `requires`,
 * `emits`, `ensures`, and `withHistory` before writes via `.implement(...)`.
 * Pure value module (Rule 26).
 */
import { Option, Pipeable, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import type { ContractHistory } from './historySignature.js'
import * as Node from './node.js'
import { andOp } from './ops/bool.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import * as Path from './path.js'
import type { Expr as ExprType, PathAccessor } from './path.js'
import { frozen } from './schemaFreeze.js'
import { assemble } from './transitionReassemble.js'
import { emitFieldsProblem, writeTargetsProblem } from './transitionMake.js'
import type {
  Emitted,
  EmitOfEntries,
  EmitSpec,
  NoSupplied,
  SuppliedShape,
  Transition,
  TransitionEnv,
  TransitionPaths,
  TransitionPostEnv,
  TransitionPostPaths,
  WriteEquation,
} from './transitionShape.js'
import { unwalkable } from './wholeCheckWalkable.js'
import { compileHoldPlan } from './writeHoldsOf.js'

/** A Schema whose decoded value is a tagged record `{ readonly _tag: string }`. */
export type TaggedEmitSchema = Schema.Top & {
  readonly Type: { readonly _tag: string }
}

/** Emit Schema entry extracted and validated at contract definition time. */
export interface EmitSchemaEntry {
  readonly tag: string
  readonly schema: Schema.Top
}

/**
 * A body-less transition contract: Schemas, `requires`, declared `emits`,
 * `ensures`, and attached `histories`. Has no `writes`, `accepts`, or `keeps`
 * and is rejected by every reader that runs or lowers a `Transition`.
 */
export interface TransitionContract<
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
  EmitDeclared extends boolean = false,
>
  extends Pipeable.Pipeable {
  readonly _tag: 'TransitionContract'
  readonly stateSchema: Schema.Codec<State, unknown, unknown, unknown>
  readonly inputSchema: Schema.Codec<Input, unknown, InputServices, InputServices>
  readonly suppliedSchema: Schema.Codec<Supplied, unknown, unknown, unknown>
  /** `Option.none()` when unconstrained; `Option.some([])` when emits are explicitly forbidden. */
  readonly emitSchemas: Option.Option<ReadonlyArray<EmitSchemaEntry>>
  readonly requiresClauses: ReadonlyArray<
    ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  >
  readonly ensuresClauses: ReadonlyArray<
    ExprType<TransitionPostEnv<State, Input, Supplied>, boolean | null>
  >
  /** Authored single-transition histories attached before or alongside implementation. */
  readonly histories: ReadonlyArray<ContractHistory<State, Input, Emit, Supplied>>

  /** Add a precondition (`requires` clause over `{ state, input, supplied }`). Stackable. */
  readonly requires: (
    buildRequires: (
      env: TransitionPaths<State, Input, Supplied>,
    ) => ExprInput<TransitionEnv<State, Input, Supplied>, boolean | null>,
  ) => TransitionContract<State, Input, Emit, Supplied, InputServices, EmitDeclared>

  /**
   * Declare allowed emitted record Schemas (`Schema.TaggedStruct`).
   * Calling `.emits()` with no args forbids emitting (`Emit = never`).
   * Throws if called twice or after `.withHistory(...)`.
   */
  readonly emits: <const Schemas extends ReadonlyArray<TaggedEmitSchema>>(
    ...schemas: Schemas
  ) => TransitionContract<
    State,
    Input,
    Schemas extends readonly [] ? never : Schemas[number]['Type'],
    Supplied,
    InputServices,
    true
  >

  /** Add a relational postcondition (`ensures` clause over `{ state, input, supplied, next }`). Stackable. */
  readonly ensures: (
    buildEnsures: (
      env: TransitionPostPaths<State, Input, Supplied>,
    ) => ExprInput<TransitionPostEnv<State, Input, Supplied>, boolean | null>,
  ) => TransitionContract<State, Input, Emit, Supplied, InputServices, EmitDeclared>

  /** Attach one or more authored histories to this contract. Stackable. */
  readonly withHistory: (
    ...histories: ReadonlyArray<ContractHistory<State, Input, Emit, Supplied>>
  ) => TransitionContract<State, Input, Emit, Supplied, InputServices, EmitDeclared>

  /** Supply writes (and optional `when` / `emits`), returning an ordinary `Transition`. */
  readonly implement: <
    const Entries extends ReadonlyArray<
      Emitted<TransitionEnv<State, Input, Supplied>, EmitDeclared extends true ? Emit : unknown>
    > = readonly [],
  >(config: {
    readonly when?: (
      env: TransitionPaths<State, Input, Supplied>,
    ) => ExprInput<TransitionEnv<State, Input, Supplied>, boolean | null>
    readonly apply: (
      env: TransitionPaths<State, Input, Supplied>,
    ) => ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>>
    readonly emits?: (env: TransitionPaths<State, Input, Supplied>) => Entries
  }) => Transition<
    State,
    Input,
    EmitDeclared extends true ? Emit : EmitOfEntries<Entries>,
    Supplied,
    InputServices
  >

  readonly _state?: () => State
  readonly _input?: () => Input
  readonly _emit?: () => Emit
  readonly _supplied?: () => Supplied
}

const roots = ['state', 'input', 'supplied'] as const
const postRoots = ['state', 'input', 'supplied', 'next'] as const

const closed = (node: Node.Node, what: string, env: ReadonlyArray<string> = roots): Node.Node => {
  if (Option.isSome(Node.unbound(node))) {
    throw new Error(`[metakit] Transition.contract: ${what} reads an element outside its fold body`)
  }
  const outside = Node.outsideRoots(node, env)
  if (Option.isSome(outside)) {
    throw new Error(
      `[metakit] Transition.contract: ${what} reads "${Path.format(outside.value.segments)}", outside ${env.map(root => `"${root}"`).join(', ')}`,
    )
  }
  return node
}

const declineUnwalkable = (role: string, schema: Schema.Top): void => {
  const problem = unwalkable(schema.ast)
  if (Option.isSome(problem)) {
    throw new Error(`[metakit] Transition.contract: the ${role} Schema ${problem.value}`)
  }
}

const unwrapSuspend = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current)) {
    if (seen.has(current)) {
      throw new Error('[metakit] Transition.contract.emits: cyclic suspended emit Schema')
    }
    seen.add(current)
    current = current.thunk()
  }
  return current
}

const extractEmitEntry = (schema: Schema.Top): EmitSchemaEntry => {
  if (!Schema.isSchema(schema)) {
    throw new Error(
      '[metakit/transition] Transition.contract.emits(...) expects an Effect Schema (e.g., Schema.TaggedStruct(...) or Schema.Union(...))',
    )
  }
  frozen(schema)
  declineUnwalkable('emit', schema)
  const ast = unwrapSuspend(schema.ast)
  if (!SchemaAST.isObjects(ast)) {
    throw new Error(
      '[metakit] Transition.contract.emits: emit Schema must be a struct with a required literal string "_tag"',
    )
  }
  const tagProp = ast.propertySignatures.find(prop => prop.name === '_tag')
  if (
    tagProp === undefined ||
    absenceOf(tagProp.type).forms.omitted ||
    !SchemaAST.isLiteral(tagProp.type) ||
    typeof tagProp.type.literal !== 'string'
  ) {
    throw new Error(
      '[metakit] Transition.contract.emits: emit Schema must declare a required literal string "_tag" field',
    )
  }
  return Object.freeze({ tag: tagProp.type.literal, schema })
}

const validateEmitsAgainstDeclared = (
  emits: ReadonlyArray<EmitSpec>,
  declared: ReadonlyArray<EmitSchemaEntry>,
): void => {
  const byTag = new Map(declared.map(entry => [entry.tag, entry.schema] as const))
  for (const entry of emits) {
    const schema = byTag.get(entry.tag)
    if (schema === undefined) {
      throw new Error(`[metakit] Transition.contract.implement: undeclared emit tag "${entry.tag}"`)
    }
    const ast = unwrapSuspend(schema.ast)
    if (!SchemaAST.isObjects(ast)) continue
    const provided = new Set(entry.fields.map(([name]) => name))
    const declaredNames = new Set<string>()
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      declaredNames.add(prop.name)
      if (prop.name === '_tag') continue
      if (!absenceOf(prop.type).forms.omitted && !provided.has(prop.name)) {
        throw new Error(
          `[metakit] Transition.contract.implement: emit "${entry.tag}" is missing required field "${prop.name}"`,
        )
      }
    }
    if (ast.indexSignatures.length === 0) {
      for (const name of provided) {
        if (!declaredNames.has(name)) {
          throw new Error(
            `[metakit] Transition.contract.implement: emit "${entry.tag}" has undeclared field "${name}"`,
          )
        }
      }
    }
  }
}

const conjoinNodes = (nodes: ReadonlyArray<Node.Node>): Node.Node => {
  if (nodes.length === 0) return Node.Lit({ value: true })
  let acc = nodes[0]!
  for (let i = 1; i < nodes.length; i++) {
    acc = Node.Call({ op: andOp, args: [acc, nodes[i]!] })
  }
  return acc
}

const envPathsOf = <State, Input, Supplied>(
  stateSchema: Schema.Top,
  inputSchema: Schema.Top,
  suppliedSchema: Schema.Top,
): TransitionPaths<State, Input, Supplied> => {
  type Env = TransitionEnv<State, Input, Supplied>
  return {
    state: Path.accessor<Env, State>(['state'], Option.some(stateSchema.ast)) as PathAccessor<
      Env,
      State,
      true
    >,
    input: Path.accessor(['input'], Option.some(inputSchema.ast)),
    supplied: Path.accessor(['supplied'], Option.some(suppliedSchema.ast)),
  }
}

const postPathsOf = <State, Input, Supplied>(
  stateSchema: Schema.Top,
  inputSchema: Schema.Top,
  suppliedSchema: Schema.Top,
): TransitionPostPaths<State, Input, Supplied> => {
  type PostEnv = TransitionPostEnv<State, Input, Supplied>
  return {
    state: Path.accessor<PostEnv, State>(['state'], Option.some(stateSchema.ast)),
    input: Path.accessor<PostEnv, Input>(['input'], Option.some(inputSchema.ast)),
    supplied: Path.accessor<PostEnv, Supplied>(['supplied'], Option.some(suppliedSchema.ast)),
    next: Path.accessor<PostEnv, State>(['next'], Option.some(stateSchema.ast)),
  }
}

const transitionContractProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  toJSON(this: {
    readonly requiresClauses: ReadonlyArray<unknown>
    readonly ensuresClauses: ReadonlyArray<unknown>
    readonly emitSchemas: Option.Option<ReadonlyArray<EmitSchemaEntry>>
  }) {
    return {
      _id: 'metakit/TransitionContract',
      requires: this.requiresClauses.length,
      ensures: this.ensuresClauses.length,
      emits: Option.match(this.emitSchemas, {
        onNone: () => null,
        onSome: entries => entries.map(entry => entry.tag),
      }),
    }
  },
  toString(this: {
    readonly requiresClauses: ReadonlyArray<unknown>
    readonly ensuresClauses: ReadonlyArray<unknown>
  }) {
    return `TransitionContract(requires=${this.requiresClauses.length}, ensures=${this.ensuresClauses.length})`
  },
  [Symbol.for('nodejs.util.inspect.custom')](this: {
    readonly requiresClauses: ReadonlyArray<unknown>
    readonly ensuresClauses: ReadonlyArray<unknown>
  }) {
    return this.toString()
  },
}))()

interface ContractParts<State, Input, Emit, Supplied, InputServices> {
  readonly stateSchema: Schema.Codec<State, unknown, unknown, unknown>
  readonly inputSchema: Schema.Codec<Input, unknown, InputServices, InputServices>
  readonly suppliedSchema: Schema.Codec<Supplied, unknown, unknown, unknown>
  readonly emitSchemas: Option.Option<ReadonlyArray<EmitSchemaEntry>>
  readonly requiresClauses: ReadonlyArray<
    ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  >
  readonly ensuresClauses: ReadonlyArray<
    ExprType<TransitionPostEnv<State, Input, Supplied>, boolean | null>
  >
  readonly histories: ReadonlyArray<ContractHistory<State, Input, Emit, Supplied>>
}

const makeContract = <State, Input, Emit, Supplied, InputServices, EmitDeclared extends boolean>(
  parts: ContractParts<State, Input, Emit, Supplied, InputServices>,
): TransitionContract<State, Input, Emit, Supplied, InputServices, EmitDeclared> => {
  type Env = TransitionEnv<State, Input, Supplied>
  type PostEnv = TransitionPostEnv<State, Input, Supplied>
  type Self = TransitionContract<State, Input, Emit, Supplied, InputServices, EmitDeclared>
  const {
    stateSchema,
    inputSchema,
    suppliedSchema,
    emitSchemas,
    requiresClauses,
    ensuresClauses,
    histories,
  } = parts

  const self = Object.create(transitionContractProto) as Self

  return Object.freeze(
    Object.assign(self, {
      _tag: 'TransitionContract' as const,
      stateSchema,
      inputSchema,
      suppliedSchema,
      emitSchemas,
      requiresClauses,
      ensuresClauses,
      histories,

      requires: (
        buildRequires: (
          env: TransitionPaths<State, Input, Supplied>,
        ) => ExprInput<Env, boolean | null>,
      ): Self => {
        const env = envPathsOf<State, Input, Supplied>(stateSchema, inputSchema, suppliedSchema)
        const clause = wrap<Env, boolean | null>(
          closed(toNode(buildRequires(env)), 'its requires clause'),
        )
        return makeContract({
          ...parts,
          requiresClauses: Object.freeze([...requiresClauses, clause]),
        })
      },

      emits: <const Schemas extends ReadonlyArray<TaggedEmitSchema>>(...schemas: Schemas) => {
        if (Option.isSome(emitSchemas)) {
          throw new Error('[metakit] Transition.contract: .emits(...) may only be declared once')
        }
        if (histories.length > 0) {
          throw new Error(
            '[metakit] Transition.contract: .emits(...) cannot be called after .withHistory(...)',
          )
        }
        const entries: Array<EmitSchemaEntry> = []
        const seenTags = new Set<string>()
        for (const schema of schemas) {
          const entry = extractEmitEntry(schema)
          if (seenTags.has(entry.tag)) {
            throw new Error(
              `[metakit] Transition.contract.emits: duplicate emit tag "${entry.tag}"`,
            )
          }
          seenTags.add(entry.tag)
          entries.push(entry)
        }
        type NextEmit = Schemas extends readonly [] ? never : Schemas[number]['Type']
        return makeContract<State, Input, NextEmit, Supplied, InputServices, true>({
          stateSchema,
          inputSchema,
          suppliedSchema,
          emitSchemas: Option.some(Object.freeze(entries)),
          requiresClauses,
          ensuresClauses,
          histories: Object.freeze([]),
        })
      },

      ensures: (
        buildEnsures: (
          env: TransitionPostPaths<State, Input, Supplied>,
        ) => ExprInput<PostEnv, boolean | null>,
      ): Self => {
        const env = postPathsOf<State, Input, Supplied>(stateSchema, inputSchema, suppliedSchema)
        const clause = wrap<PostEnv, boolean | null>(
          closed(toNode(buildEnsures(env)), 'its ensures clause', postRoots),
        )
        return makeContract({
          ...parts,
          ensuresClauses: Object.freeze([...ensuresClauses, clause]),
        })
      },

      withHistory: (...added: ReadonlyArray<ContractHistory<State, Input, Emit, Supplied>>): Self =>
        makeContract({
          ...parts,
          histories: Object.freeze([...histories, ...added]),
        }),

      implement: <
        const Entries extends ReadonlyArray<
          Emitted<Env, EmitDeclared extends true ? Emit : unknown>
        > = readonly [],
      >(config: {
        readonly when?: (
          env: TransitionPaths<State, Input, Supplied>,
        ) => ExprInput<Env, boolean | null>
        readonly apply: (
          env: TransitionPaths<State, Input, Supplied>,
        ) => ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>>
        readonly emits?: (env: TransitionPaths<State, Input, Supplied>) => Entries
      }) => {
        const env = envPathsOf<State, Input, Supplied>(stateSchema, inputSchema, suppliedSchema)
        const when =
          config.when === undefined
            ? wrap<Env, boolean | null>(conjoinNodes(requiresClauses.map(clause => clause.node)))
            : wrap<Env, boolean | null>(closed(toNode(config.when(env)), 'its guard'))
        const writesRaw = config.apply(env)
        const writeProblem = writeTargetsProblem(writesRaw.map(write => write.target))
        if (Option.isSome(writeProblem)) {
          throw new Error(`[metakit] Transition.contract.implement ${writeProblem.value}`)
        }
        const writes = Object.freeze([...writesRaw])
        for (const write of writes) {
          closed(write.value.node, `its write to "${Path.format(write.target)}"`)
        }
        const emits: ReadonlyArray<EmitSpec> = (config.emits?.(env) ?? []).map(
          ({ tag, fields, when: emitWhen }) => {
            const fieldProblem = emitFieldsProblem(fields.map(([name]) => name))
            if (Option.isSome(fieldProblem)) throw new Error(`[metakit] ${fieldProblem.value}`)
            for (const [, value] of fields) closed(value, `its emit of "${tag}"`)
            if (Option.isSome(emitWhen)) closed(emitWhen.value, `its emit of "${tag}"`)
            return { tag, fields, when: emitWhen }
          },
        )
        if (Option.isSome(emitSchemas)) {
          validateEmitsAgainstDeclared(emits, emitSchemas.value)
        }
        const ensures =
          ensuresClauses.length === 0
            ? Option.none<ExprType<PostEnv, boolean | null>>()
            : Option.some(
                wrap<PostEnv, boolean | null>(
                  conjoinNodes(ensuresClauses.map(clause => clause.node)),
                ),
              )
        return assemble<
          State,
          Input,
          EmitDeclared extends true ? Emit : EmitOfEntries<Entries>,
          Supplied,
          InputServices
        >({
          carried: [],
          stateSchema: Option.some(stateSchema),
          inputSchema: Option.some(inputSchema),
          suppliedSchema: Option.some(suppliedSchema),
          when,
          writes,
          emits,
          ensures,
        })
      },
    }),
  )
}

/** Start a signature-first transition contract from `state`, `input`, and optional `supplied` Schemas. */
export const contract = <
  S extends Schema.Top,
  I extends Schema.Top,
  Sup extends SuppliedShape = NoSupplied,
>(config: {
  readonly state: S
  readonly input: I
  readonly supplied?: Sup
}): TransitionContract<
  S['Type'],
  I['Type'],
  never,
  Path.EnvOf<Sup>,
  I['DecodingServices'] | I['EncodingServices'],
  false
> => {
  const suppliedSchema = Schema.Struct(config.supplied ?? {})
  frozen(config.state)
  frozen(config.input)
  frozen(suppliedSchema)
  declineUnwalkable('state', config.state)
  declineUnwalkable('input', config.input)
  declineUnwalkable('supplied values', suppliedSchema)
  // Validate root state Schema immediately against raw ReadonlySet/HashSet (Rule 11).
  compileHoldPlan(config.state.ast, [])
  return makeContract({
    stateSchema: config.state as Schema.Codec<S['Type'], unknown, unknown, unknown>,
    inputSchema: config.input as Schema.Codec<
      I['Type'],
      unknown,
      I['DecodingServices'] | I['EncodingServices'],
      I['DecodingServices'] | I['EncodingServices']
    >,
    // cast: Path.EnvOf<Sup> is a conditional over unresolved Sup, matching transitionMake.ts
    suppliedSchema: suppliedSchema as unknown as Schema.Codec<
      Path.EnvOf<Sup>,
      unknown,
      unknown,
      unknown
    >,
    emitSchemas: Option.none(),
    requiresClauses: Object.freeze([]),
    ensuresClauses: Object.freeze([]),
    histories: Object.freeze([]),
  })
}

/** Whether `u` is a body-less `TransitionContract` built by `Transition.contract`. */
export const isContract = (
  u: unknown,
): u is TransitionContract<unknown, unknown, unknown, unknown, unknown, boolean> =>
  typeof u === 'object' && u !== null && Object.getPrototypeOf(u) === transitionContractProto
