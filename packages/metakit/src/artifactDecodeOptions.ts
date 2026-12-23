/** What `decodeExpr` and `decodeForSchema` take (`@doeixd/metakit/artifact`). */
import { Result, Schema, type SchemaAST } from 'effect'
import { ownDataOption, type OptionKey } from './optionReads.js'
import {
  arrayProto,
  descriptorOf,
  hasOwn,
  isArray,
  isSafeInteger,
  objectProto,
  ownKeys,
  protoOf,
  put,
  setItems,
  mapItems,
} from './platform.js'
import { ArtifactDecodeError } from './artifactSchema.js'
import { resolveLimits } from './artifactLimits.js'
import { emptyRegistry } from './artifactRegistry.js'
import { isReceiverRelation } from './artifactRelations.js'
import type { OperationRegistry } from './artifactRegistry.js'
import type { ArtifactLimits } from './artifactSchema.js'
import { isAuthentic } from './made.js'
import * as Node from './node.js'
import type { Top as RelationTop } from './relation.js'

/** Allowed operations, captured at decode request time from dense data arrays or native Sets. */
export interface AllowlistPolicy {
  /** Allowed core operator ids; omit to allow all closed-set core operators. */
  readonly core?: ReadonlySet<Node.CoreOpId> | ReadonlyArray<Node.CoreOpId>
  /** Allowed foreign operator names (`id@version`); empty by default when `allowlist` is passed. */
  readonly foreign?: ReadonlySet<string> | ReadonlyArray<string>
}

export interface DecodeBaseOptions<R extends Schema.Top> {
  /** Expected result Schema for the decoded expression. */
  readonly result: R
  /** Registry resolving foreign `(id, version)` calls. Defaults to `emptyRegistry` (core ops only). */
  readonly registry?: OperationRegistry
  /** Resource bounds enforced during decode. Defaults to `DEFAULT_LIMITS`. */
  readonly limits?: Partial<ArtifactLimits>
  /**
   * Operator allowlist. When omitted, all core operators and all operations
   * registered in `registry` are allowed. Pass `{ foreign: [] }` for a safe
   * core-only default on untrusted wire inputs.
   */
  readonly allowlist?: AllowlistPolicy
  /**
   * Permit `Path` entries carrying `read: null` (produced by untyped `Path.of` / `Path.make`)
   * even when the receiver resolves a Schema at that path. Defaults to `false`, refusing
   * untyped reads with `ArtifactClaimError` so carried interface checks cannot be bypassed.
   */
  readonly allowUntypedReads?: boolean
  /**
   * The relations whose rows a decoded fold may read, each made by
   * `Relation.define`. A fold holds its relation's digest, so one that
   * differs from the sender's in a name, an end or a field is refused,
   * whatever it is called.
   */
  readonly relations?: ReadonlyArray<RelationTop>
}

export interface DecodeEnvOptions<
  Shape extends Readonly<Record<string, Schema.Top>>,
  R extends Schema.Top,
> extends DecodeBaseOptions<R> {
  readonly env: Shape
}

export interface DecodeSchemaOptions<
  S extends Schema.Top,
  R extends Schema.Top,
> extends DecodeBaseOptions<R> {
  readonly schema: S
}

const positions = <A>(input: unknown, take: (value: unknown) => A): ReadonlyArray<A> => {
  if (!isArray(input) || protoOf(input) !== arrayProto) throw new Error()
  const length: unknown = descriptorOf(input, 'length')?.value
  if (typeof length !== 'number' || !isSafeInteger(length) || length < 0) throw new Error()
  const items: A[] = []
  for (let i = 0; i < length; i++) {
    const d = descriptorOf(input, i)
    if (!d || !hasOwn(d, 'value')) throw new Error()
    items.push(take(d.value))
  }
  return items
}

const operatorName = (value: unknown) => {
  if (typeof value !== 'string') throw new Error()
  return value
}

const names = (input: unknown) => {
  const out = new Set<string>()
  if (input === undefined) return out
  if (typeof input !== 'object' || input === null) throw new Error()
  if (isArray(input)) return new Set(positions(input, operatorName))
  for (const name of setItems(input)) out.add(operatorName(name))
  return out
}

// Only core and foreign descriptors carry the operation stamp.
const isOp = (value: unknown): value is Node.AnyOp => isAuthentic('op', value)
const operationDescriptor = (value: unknown) => {
  if (typeof value !== 'function' && (typeof value !== 'object' || value === null))
    throw new Error()
  const descriptor: unknown = descriptorOf(value, 'descriptor')?.value
  if (!isOp(descriptor) || !Node.isForeign(descriptor)) throw new Error()
  return descriptor
}

const environment = (env: unknown, slices: Map<string, SchemaAST.AST>) => {
  if (typeof env !== 'object' || env === null) throw new Error()
  const proto = protoOf(env)
  if (proto !== objectProto && proto !== null) throw new Error()
  const fields: Record<string, Schema.Top> = {}
  for (const key of ownKeys(env)) {
    const d = descriptorOf(env, key)
    if (
      typeof key !== 'string' ||
      !d?.enumerable ||
      !hasOwn(d, 'value') ||
      !Schema.isSchema(d.value)
    )
      throw new Error()
    put(fields, key, d.value)
    slices.set(key, d.value.ast)
  }
  return Schema.Struct(fields).ast
}

type Inputs = DecodeBaseOptions<Schema.Top> & {
  readonly env?: Readonly<Record<string, Schema.Top>>
  readonly schema?: Schema.Top
}

/** Capture receiver choices before the returned Effect can be delayed or run again. */
export const takeDecodeOptions = (options: Inputs, root: 'env' | 'schema') => {
  let path = 'options'
  const read = <A extends object, K extends keyof A & OptionKey>(
    input: A,
    key: K,
    parent = 'options',
  ) => {
    path = parent + '.' + key
    const field = ownDataOption(input, key)
    if (!field.ok) throw new Error()
    return field.value
  }
  return Result.try({
    try: () => {
      const slices = new Map<string, SchemaAST.AST>()
      const source = read(options, root)
      const rootAst = root === 'env' ? environment(source, slices) : schemaAst(source)
      const result = { ast: schemaAst(read(options, 'result')) }
      const allowUntypedReads = read(options, 'allowUntypedReads')
      if (allowUntypedReads !== undefined && typeof allowUntypedReads !== 'boolean')
        throw new Error()
      const policy = read(options, 'allowlist')
      const core = policy === undefined ? undefined : read(policy, 'core', 'options.allowlist')
      const coreAllow = core === undefined ? undefined : names(core)
      const foreignAllow =
        policy === undefined ? undefined : names(read(policy, 'foreign', 'options.allowlist'))
      const list = read(options, 'relations')
      const relations =
        list === undefined
          ? []
          : positions(list, value => {
              if (!isReceiverRelation(value)) throw new Error()
              return value
            })
      const bounds = read(options, 'limits')
      const given: Partial<Record<keyof ArtifactLimits, number>> = {}
      if (bounds !== undefined) {
        for (const key of ['maxDepth', 'maxNodes', 'maxStringLength'] as const) {
          const value = read(bounds, key, 'options.limits')
          if (value === undefined) continue
          if (typeof value !== 'number') throw new Error()
          given[key] = value
        }
      }
      path = 'options.limits'
      const limits = resolveLimits(given)
      const selected = read(options, 'registry')
      const reg = selected === undefined ? emptyRegistry : selected
      const resolve = read(reg, 'resolve', 'options.registry')
      if (typeof resolve !== 'function') throw new Error()
      const entries = read(reg, 'operations', 'options.registry')
      if (entries === undefined) throw new Error()
      const operations = new Map<string, ReadonlyArray<Node.ForeignOp>>()
      for (const [key, variants] of mapItems(entries)) {
        if (typeof key !== 'string') throw new Error()
        operations.set(key, positions(variants, operationDescriptor))
      }
      const registry = { resolve: resolve.bind(reg), operations }
      return {
        slices,
        rootAst,
        result,
        allowUntypedReads,
        coreAllow,
        foreignAllow,
        relations,
        limits,
        registry,
      }
    },
    catch: () =>
      new ArtifactDecodeError({
        phase: 'schema',
        path,
        detail: 'expected an own data property with a valid decoder option',
      }),
  })
}

const schemaAst = (value: unknown) => {
  if (!Schema.isSchema(value)) throw new Error()
  return value.ast
}
