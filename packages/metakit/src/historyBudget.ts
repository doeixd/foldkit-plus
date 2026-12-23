/**
 * The budget `History.verify` runs under (`resolveBudget`), and the single
 * read-once, bounded, cycle-safe expression snapshotter shared by `verify`
 * (`historyReplay.ts`) and `encode` (`historySchema.ts`).
 */
import { BigDecimal, Option, type SchemaAST } from 'effect'
import { isEffectDecimal, isEffectRedacted } from './effectValue.js'
import { heldOption } from './heldOption.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { isHeldList } from './pathStore.js'
import { create, protoOf } from './platform.js'
import { REDACTED_MARKER } from './redactedMarker.js'
import { isPlainRecord } from './transitionObserveSchema.js'
import { MAX_WIRE_DEPTH, setOwnSafe } from './historyEscape.js'
import { DEFAULT_BUDGET, type VerifyBudget } from './historyTypes.js'
import type { VerificationRun } from './historyVerdict.js'

const CORE_ONLY = 'history expressions may use core operators only (no foreign or opaque terms)'

type Limit = 'steps' | 'evaluations'

/** The `Exceeded` variant of a run. */
type ExceededRun = Extract<VerificationRun, { readonly _tag: 'Exceeded' }>

/** A budget ready to charge. */
export interface ResolvedBudget {
  readonly budget: VerifyBudget
  /** The first limit that is not a finite count, which ends the run before its first step. */
  readonly invalid: Option.Option<Limit>
  readonly exceeded: (which: Limit, entry: number) => ExceededRun
}

const usable = (limit: number): boolean => Number.isFinite(limit) && limit >= 0

/** Resolve the budget a caller gave (`undefined` for none) into the one a run charges. */
export const resolveBudget = (given: VerifyBudget | undefined): ResolvedBudget => {
  const budget = given ?? DEFAULT_BUDGET
  const defaulted = given === undefined
  let invalid: Option.Option<Limit> = Option.none()
  if (!usable(budget.steps)) invalid = Option.some('steps')
  else if (!usable(budget.evaluations)) invalid = Option.some('evaluations')
  return {
    budget,
    invalid,
    exceeded: (which, entry) => ({
      _tag: 'Exceeded',
      budget: which,
      entry,
      limit: budget[which],
      defaulted,
    }),
  }
}

/** AST node exposing Effect's structural `recur` helper. */
export interface RecursAst {
  readonly recur: (recur: (ast: SchemaAST.AST) => SchemaAST.AST) => SchemaAST.AST
}

/** Preserve `checks` and `context` when replacing an AST node during history adaptation. */
export const withContextAndChecks = (decl: SchemaAST.AST, source: SchemaAST.AST): SchemaAST.AST =>
  source.checks !== undefined || source.context !== undefined
    ? Object.assign(create(protoOf(decl)), decl, {
        ...(source.checks !== undefined ? { checks: source.checks } : {}),
        ...(source.context !== undefined ? { context: source.context } : {}),
      })
    : decl

/** Require a genuine Array and copy its elements by index without calling caller `.map()`. */
export const copyArrayOnce = (raw: unknown, label: string): Array<unknown> => {
  if (!Array.isArray(raw)) throw new Error(`${label} must be an array`)
  const len = raw.length
  const out: Array<unknown> = []
  for (let i = 0; i < len; i++) out.push(raw[i])
  return out
}

const readOption = <A>(value: unknown): Option.Option<A> => {
  const held: Option.Option<unknown> = Option.flatten(heldOption(value))
  // cast: a caller's node says what its Option holds; each reader below checks it
  return Option.filter(held, inside => inside !== null && inside !== undefined) as Option.Option<A>
}

const readLabel = (raw: Readonly<Record<string, unknown>>): { readonly label?: string } => {
  const label = raw.label
  if (label === undefined) return {}
  if (typeof label !== 'string') throw new Error('expression label must be a string')
  return { label }
}

/** What an opaque node's function gives, read once; anything but the two its constructors write is refused. */
const readGives = (raw: unknown): Node.OpaqueGives => {
  if (raw === 'term' || raw === 'state') return raw
  throw new Error('Opaque.gives must be "term" or "state"')
}

const readStringArray = (raw: unknown, label: string): ReadonlyArray<string> => {
  const items = copyArrayOnce(raw, label)
  for (let i = 0; i < items.length; i++) {
    if (typeof items[i] !== 'string') throw new Error(`${label}[${i}] must be a string`)
  }
  return Object.freeze(items as Array<string>)
}

/**
 * Build a read-once, depth-bounded, cycle-safe expression snapshotter.
 * When `coreOnly` is true, refuses `Opaque` nodes and foreign ops up front.
 */
export const makeSnapshotExpr = (
  cloneValue: (value: unknown, seen?: Map<object, unknown>) => unknown,
  options?: { readonly coreOnly?: boolean },
) => {
  const coreOnly = options?.coreOnly === true

  const snapshotRowsOver = (
    over: unknown,
    depth: number,
    seen: Map<object, unknown>,
    active: Set<object>,
  ): Node.RowsOver => {
    if (depth > MAX_WIRE_DEPTH) throw new Error('expression exceeds maximum nesting depth')
    if (over === null || typeof over !== 'object') throw new Error('Rows.over must be an object')
    const raw = over as Readonly<Record<string, unknown>>
    const tag = raw._tag
    if (typeof tag !== 'string') throw new Error('invalid Rows.over tag')
    const overReaders: Readonly<Record<string, () => Node.RowsOver>> = {
      List: () => Node.RowsOver.List({ list: snapshotNode(raw.list, depth + 1, seen, active) }),
      Related: () => {
        const ref = raw.ref
        const id = raw.id
        const cardinality = raw.cardinality
        return Node.RowsOver.Related({
          of: snapshotNode(raw.of, depth + 1, seen, active),
          relation: raw.relation as string,
          ...(ref !== undefined ? { ref: ref as { readonly slot: symbol } } : {}),
          ...(id !== undefined ? { id: id as string } : {}),
          ...(cardinality !== undefined
            ? { cardinality: cardinality as 'one' | 'optional' | 'many' }
            : {}),
        })
      },
    }
    if (!Object.hasOwn(overReaders, tag)) throw new Error('invalid Rows.over tag')
    return Object.freeze(overReaders[tag]!())
  }

  const snapshotPairs = (
    raw: unknown,
    label: string,
    depth: number,
    seen: Map<object, unknown>,
    active: Set<object>,
  ): ReadonlyArray<readonly [string, Node.Node]> => {
    const items = copyArrayOnce(raw, label)
    const out: Array<readonly [string, Node.Node]> = []
    for (let i = 0; i < items.length; i++) {
      const pair = copyArrayOnce(items[i], `${label}[${i}]`)
      if (pair.length < 2 || typeof pair[0] !== 'string') {
        throw new Error(`${label}[${i}] must be a [string, Node] pair`)
      }
      out.push(Object.freeze([pair[0], snapshotNode(pair[1], depth + 1, seen, active)] as const))
    }
    return Object.freeze(out)
  }

  const snapshotNode = (
    node: unknown,
    depth = 0,
    seen = new Map<object, unknown>(),
    active = new Set<object>(),
  ): Node.Node => {
    if (depth > MAX_WIRE_DEPTH) throw new Error('expression exceeds maximum nesting depth')
    if (node === null || typeof node !== 'object') {
      throw new Error('expression node must be an object')
    }
    if (active.has(node)) throw new Error('cyclic expression node is not supported')
    const existing = seen.get(node)
    if (existing !== undefined) return existing as Node.Node
    const raw = node as Readonly<Record<string, unknown>>
    const tag = raw._tag
    if (typeof tag !== 'string') throw new Error('invalid expression node tag')
    active.add(node)
    try {
      const nodeReaders: Readonly<Record<string, () => Node.Node>> = {
        Lit: () => Node.Lit({ value: cloneValue(raw.value, seen), ...readLabel(raw) }),
        Path: () => {
          const segments = readStringArray(raw.segments, 'Path.segments')
          const ast = readOption<SchemaAST.AST>(raw.ast)
          const bound = raw.bound
          const root = raw.root
          const forms = raw.forms
          return Node.Path({
            segments,
            ast,
            ...(bound !== undefined ? { bound: bound as Node.Binder } : {}),
            ...(root !== undefined ? { root: root as Node.PathNode['root'] } : {}),
            ...(forms !== undefined
              ? {
                  forms: Object.freeze(
                    copyArrayOnce(forms, 'Path.forms'),
                  ) as ReadonlyArray<Node.HeldRead>,
                }
              : {}),
            ...readLabel(raw),
          })
        },
        Call: () => {
          const op = raw.op as Node.AnyOp
          if (typeof op !== 'object' || op === null) throw new Error('Call.op must be an object')
          if (coreOnly && Node.isForeign(op)) {
            throw new Error(CORE_ONLY)
          }
          const rawArgs = copyArrayOnce(raw.args, 'Call.args')
          const args: Array<Node.Node> = []
          for (let i = 0; i < rawArgs.length; i++) {
            args.push(snapshotNode(rawArgs[i], depth + 1, seen, active))
          }
          return Node.Call({ op, args: Object.freeze(args), ...readLabel(raw) })
        },
        If: () =>
          Node.If({
            cond: snapshotNode(raw.cond, depth + 1, seen, active),
            then: snapshotNode(raw.then, depth + 1, seen, active),
            otherwise: snapshotNode(raw.otherwise, depth + 1, seen, active),
            ...readLabel(raw),
          }),
        Match: () =>
          Node.Match({
            on: snapshotNode(raw.on, depth + 1, seen, active),
            cases: snapshotPairs(raw.cases, 'Match.cases', depth, seen, active),
            otherwise: Option.map(readOption<unknown>(raw.otherwise), o =>
              snapshotNode(o, depth + 1, seen, active),
            ),
            ...readLabel(raw),
          }),
        Opaque: () => {
          if (coreOnly) {
            throw new Error(CORE_ONLY)
          }
          const reads = Option.map(readOption<unknown>(raw.reads), r => {
            const list = copyArrayOnce(r, 'Opaque.reads')
            const out: Array<ReadonlyArray<string>> = []
            for (let i = 0; i < list.length; i++) {
              out.push(readStringArray(list[i], `Opaque.reads[${i}]`))
            }
            return Object.freeze(out)
          })
          return Node.Opaque({
            name: raw.name as string,
            gives: readGives(raw.gives),
            reads,
            run: raw.run as (env: unknown) => unknown,
            ...readLabel(raw),
          })
        },
        Rows: () => {
          const op = raw.op as Node.ForeignOp | undefined
          if (coreOnly && op !== undefined) throw new Error(CORE_ONLY)
          return Node.Rows({
            fold: raw.fold as Node.Rows['fold'],
            over: snapshotRowsOver(raw.over, depth + 1, seen, active),
            where: Option.map(readOption<unknown>(raw.where), w =>
              snapshotNode(w, depth + 1, seen, active),
            ),
            value: Option.map(readOption<unknown>(raw.value), v =>
              snapshotNode(v, depth + 1, seen, active),
            ),
            set: snapshotPairs(raw.set, 'Rows.set', depth, seen, active),
            ...(op !== undefined ? { op } : {}),
            binder: raw.binder as Node.Binder,
            ...readLabel(raw),
          })
        },
      }
      if (!Object.hasOwn(nodeReaders, tag)) throw new Error('invalid expression node tag')
      const out = nodeReaders[tag]!()
      Object.freeze(out)
      seen.set(node, out)
      return out
    } finally {
      active.delete(node)
    }
  }

  return (expr: unknown): unknown => {
    if (typeof expr !== 'object' || expr === null) {
      throw new Error('history expression must be an object')
    }
    const node = snapshotNode((expr as Readonly<Record<string, unknown>>).node)
    return Object.freeze(wrap(node))
  }
}

const cloneCoreLit = (
  value: unknown,
  seen = new Map<object, unknown>(),
  depth = 0,
  active = new Set<object>(),
): unknown => {
  if (depth > MAX_WIRE_DEPTH) throw new Error('literal exceeds maximum nesting depth')
  if (value === null || typeof value !== 'object') return value
  if (active.has(value)) throw new Error('cyclic literal is not supported')
  const existing = seen.get(value)
  if (existing !== undefined) return existing
  if (isEffectDecimal(value)) {
    const out = Object.freeze(BigDecimal.normalize(BigDecimal.make(value.value, value.scale)))
    seen.set(value, out)
    return out
  }
  if (value instanceof Date) {
    const out = new Date(value.getTime())
    seen.set(value, out)
    return out
  }
  if (value instanceof URL) {
    const out = new URL(value.href)
    seen.set(value, out)
    return out
  }
  active.add(value)
  try {
    const option = heldOption(value)
    if (Option.isSome(option)) {
      const out = Option.map(option.value, held => cloneCoreLit(held, seen, depth + 1, active))
      seen.set(value, out)
      return out
    }
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) {
        throw new Error('non-plain array in expression literal')
      }
      const len = value.length
      const out: Array<unknown> = []
      for (let i = 0; i < len; i++) out.push(cloneCoreLit(value[i], seen, depth + 1, active))
      Object.freeze(out)
      seen.set(value, out)
      return out
    }
    if (!isPlainRecord(value)) throw new Error('non-plain object in expression literal')
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(value)) {
      setOwnSafe(out, k, cloneCoreLit(value[k], seen, depth + 1, active))
    }
    Object.freeze(out)
    seen.set(value, out)
    return out
  } finally {
    active.delete(value)
  }
}

/** Single-read snapshot of a core-only expression for `encodeExprCore` (H1). */
export const snapshotCoreExpr = makeSnapshotExpr(cloneCoreLit, { coreOnly: true })

/** The length of `list`, read once; one that is no count is refused, since a loop to it would drop what the list holds. */
export const lengthOf = (list: ReadonlyArray<unknown>): number => {
  const { length } = list
  if (!Number.isSafeInteger(length) || length < 0) throw new Error('an array has no length')
  return length
}

/**
 * Read-once, bounded, cycle-safe snapshot of schema-directed runtime payloads
 * (`start`, `Sent.input`, `Sent.supplied`, `emitted`, `write.value`), refusing
 * own accessor descriptors and array subclasses before any reader consumes them (H1).
 */
export const snapshotPayloadOnce = (
  value: unknown,
  depth = 0,
  ancestors = new Set<object>(),
): unknown => {
  if (depth > MAX_WIRE_DEPTH) throw new Error('value exceeds maximum nesting depth')
  if (value === null || typeof value !== 'object') return value
  // The marker itself says a write held a secret, and a copy of it is data.
  if (isEffectRedacted(value) || isHeldList(value) || value === REDACTED_MARKER) return value
  if (isEffectDecimal(value)) {
    return Object.freeze(BigDecimal.normalize(BigDecimal.make(value.value, value.scale)))
  }
  if (value instanceof Date) return new Date(value.getTime())
  if (value instanceof URL) return new URL(value.href)
  if (ancestors.has(value)) throw new Error('cyclic object is not allowed')
  ancestors.add(value)
  try {
    const option = heldOption(value)
    if (Option.isSome(option)) {
      return Option.map(option.value, held => snapshotPayloadOnce(held, depth + 1, ancestors))
    }
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) {
        throw new Error('non-plain array is not allowed')
      }
      const len = lengthOf(value)
      const out: Array<unknown> = []
      for (let i = 0; i < len; i++) {
        const desc = Object.getOwnPropertyDescriptor(value, i)
        if (desc !== undefined && ('get' in desc || 'set' in desc)) {
          throw new Error('accessor property is not allowed')
        }
        out.push(snapshotPayloadOnce(Reflect.get(value, i), depth + 1, ancestors))
      }
      return out
    }
    if (value instanceof Map) {
      const out = new Map<unknown, unknown>()
      for (const [k, v] of value.entries()) {
        out.set(
          snapshotPayloadOnce(k, depth + 1, ancestors),
          snapshotPayloadOnce(v, depth + 1, ancestors),
        )
      }
      return out
    }
    if (value instanceof Set) {
      const out = new Set<unknown>()
      for (const item of value.values()) out.add(snapshotPayloadOnce(item, depth + 1, ancestors))
      return out
    }
    const out: Record<string, unknown> = isPlainRecord(value)
      ? {}
      : (create(protoOf(value)) as Record<string, unknown>)
    for (const k of Object.keys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, k)
      if (desc === undefined || 'get' in desc || 'set' in desc) {
        throw new Error('accessor property is not allowed')
      }
      setOwnSafe(out, k, snapshotPayloadOnce(Reflect.get(value, k), depth + 1, ancestors))
    }
    return out
  } finally {
    ancestors.delete(value)
  }
}
