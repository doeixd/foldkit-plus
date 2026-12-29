/**
 * Body-less transition contracts (`Transition.contract`): Schemas, `requires`,
 * `emits`, `ensures`, and `withHistory` before writes via `.implement(...)`.
 * Pure value module (Rule 26).
 */
import { Option, Pipeable, Schema, SchemaAST } from 'effect'
import { signaturesOf } from './indexSignatures.js'
import { propertyOf, unwrapSuspend } from './schemaAdmits.js'
import { absenceOf } from './absence.js'
import type { ContractHistory } from './historySignature.js'
import * as Node from './node.js'
import { andOp } from './ops/bool.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import * as Path from './path.js'
import type { Expr as ExprType, PathAccessor } from './path.js'
import { ownSchema } from './schemaOwn.js'
import { assemble } from './transitionReassemble.js'
import { transitionSchemas, checkedEmits, checkedWrites, closed } from './transitionEntries.js'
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

// Object.entries gives a numeric field name its string spelling.
type FieldNames<T> = `${keyof T & (string | number)}`

// Structural assignability accepts extra fields, even ones belonging to a different tag.
type ExtraFields<Entry, Emit> =
  Entry extends Emitted<never, infer Event, infer Fields>
    ? Event extends { readonly _tag: infer Tag }
      ? Exclude<
          FieldNames<Fields> | FieldNames<Event>,
          FieldNames<Extract<Emit, { readonly _tag: Tag }>>
        >
      : never
    : never

type CheckedEmits<
  Entries extends ReadonlyArray<unknown>,
  Emit,
  Declared extends boolean,
> = Entries &
  (Declared extends true
    ? {
        readonly [I in keyof Entries]: {
          readonly [
            K in ExtraFields<Entries[I], Emit> as `Transition.emit: undeclared field "${K}"`
          ]: never
        }
      }
    : unknown)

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
    readonly emits?: (
      env: TransitionPaths<State, Input, Supplied>,
    ) => CheckedEmits<Entries, Emit, EmitDeclared>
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

const postRoots = ['state', 'input', 'supplied', 'next'] as const

const declineUnwalkable = (role: string, schema: Schema.Top): void => {
  const problem = unwalkable(schema.ast)
  if (Option.isSome(problem)) {
    throw new Error(`[metakit] Transition.contract: the ${role} Schema ${problem.value}`)
  }
}

const emitStruct = (declared: SchemaAST.AST): SchemaAST.Objects => {
  const ast = unwrapSuspend(declared)
  if (SchemaAST.isSuspend(ast))
    throw new Error('[metakit] Transition.contract.emits: cyclic suspended emit Schema')
  if (!SchemaAST.isObjects(ast)) {
    throw new Error(
      '[metakit] Transition.contract.emits: emit Schema must be a struct with a required literal string "_tag"',
    )
  }
  return ast
}

const extractEmitEntry = (schema: Schema.Top): EmitSchemaEntry => {
  if (!Schema.isSchema(schema)) {
    throw new Error(
      '[metakit/transition] Transition.contract.emits(...) expects an Effect Schema (e.g., Schema.TaggedStruct(...))',
    )
  }
  const held = ownSchema(schema)
  declineUnwalkable('emit', held)
  const ast = emitStruct(held.ast)
  const tagProp = Option.getOrUndefined(propertyOf(ast, '_tag'))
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
  return Object.freeze({ tag: tagProp.type.literal, schema: held })
}

// Admission and proof ask the same question before either checks field values.
export const emitFieldProblem = (
  entry: EmitSpec,
  declared: SchemaAST.AST,
): Option.Option<string> => {
  const ast = emitStruct(declared)
  const remaining = new Set(entry.fields.map(([name]) => name))
  for (let i = 0; i < ast.propertySignatures.length; i++) {
    const prop = ast.propertySignatures[i]!
    if (prop.name === '_tag') continue
    const name = String(prop.name)
    const supplied = typeof prop.name !== 'symbol' && remaining.delete(name)
    if (!supplied && !absenceOf(prop.type).forms.omitted) {
      return Option.some(`emit "${entry.tag}" is missing required field "${name}"`)
    }
  }
  for (const name of remaining) {
    if (signaturesOf(ast, name).length === 0) {
      return Option.some(`emit "${entry.tag}" has undeclared field "${name}"`)
    }
  }
  return Option.none()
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
    const problem = emitFieldProblem(entry, schema.ast)
    if (Option.isSome(problem))
      throw new Error(`[metakit] Transition.contract.implement: ${problem.value}`)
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
        readonly emits?: (
          env: TransitionPaths<State, Input, Supplied>,
        ) => CheckedEmits<Entries, Emit, EmitDeclared>
      }) => {
        const env = envPathsOf<State, Input, Supplied>(stateSchema, inputSchema, suppliedSchema)
        const { when: guard, apply, emits: records } = config
        const when =
          guard === undefined
            ? wrap<Env, boolean | null>(conjoinNodes(requiresClauses.map(clause => clause.node)))
            : wrap<Env, boolean | null>(closed(toNode(guard(env)), 'its guard'))
        const writes = checkedWrites(apply(env))
        const emits = checkedEmits(records?.(env) ?? [])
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
  const { state, input, supplied } = transitionSchemas<S, I, Sup>(config)
  declineUnwalkable('state', state)
  declineUnwalkable('input', input)
  declineUnwalkable('supplied values', supplied)
  compileHoldPlan(state.ast, [])
  return makeContract({
    stateSchema: state,
    inputSchema: input,
    suppliedSchema: supplied,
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
