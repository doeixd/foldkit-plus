/**
 * Internal 3-tier value drawing helpers for `temporalInputs.ts`:
 * Tier 1 exact finite enumeration (`Shape.valuesOf` + Option/Redacted wrappers),
 * Tier 2 guard-constant boundary harvesting, and Tier 3 redacted wrapper fallback.
 */
import type { Expr } from './path.js'
import { nodeOf } from './term.js'
import { Option, Redacted, Schema, SchemaAST } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { optionInner } from './absenceShape.js'
import { heldOption } from './heldOption.js'
import { absenceOf, isPlainObject } from './build.js'
import { valuesForSchema } from './conformanceValues.js'
import * as Node from './node.js'
import { Values, valuesOf } from './passes/shapeSchema.js'
import type { Transition } from './transitionShape.js'
import { redactedInner } from './wholeCheckForms.js'

export interface HarvestedLiteral {
  readonly path: ReadonlyArray<string>
  readonly value: unknown
}

const nullOrRedactedInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (!SchemaAST.isUnion(ast) || ast.types.length !== 2) return Option.none()
  const info = absenceOf(ast)
  if (!info.declaresNull || info.declaresUndefined || info.present.length !== 1)
    return Option.none()
  return redactedInner(info.present[0]!)
}

const OMITTED: unique symbol = Symbol('omitted')

const boundedProduct = (
  choices: ReadonlyArray<ReadonlyArray<unknown>>,
  cap: number,
): Option.Option<ReadonlyArray<ReadonlyArray<unknown>>> => {
  let rows: ReadonlyArray<ReadonlyArray<unknown>> = [[]]
  for (const choice of choices) {
    if (rows.length * choice.length > cap) return Option.none()
    rows = rows.flatMap(row => choice.map(v => [...row, v]))
  }
  return Option.some(rows)
}

/** Enumerate finite values of `ast` up to `cap`, handling Option and Redacted wrappers. */
export const enumerateAst = (
  ast: SchemaAST.AST,
  cap: number,
  seen: ReadonlySet<SchemaAST.AST>,
): Option.Option<ReadonlyArray<unknown>> => {
  if (cap <= 0 || seen.has(ast)) return Option.none()
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const nextSeen = new Set(seen).add(ast)

  const opt = optionInner(cur)
  if (Option.isSome(opt)) {
    const red = redactedInner(opt.value)
    if (Option.isSome(red)) {
      return Option.map(enumerateAst(red.value, cap - 1, nextSeen), vals => [
        Option.none(),
        ...vals.map(v => Option.some(Redacted.make(v))),
      ])
    }
    return Option.map(enumerateAst(opt.value, cap - 1, nextSeen), vals => [
      Option.none(),
      ...vals.map(Option.some),
    ])
  }

  const nullRed = nullOrRedactedInner(cur)
  if (Option.isSome(nullRed)) {
    return Option.map(enumerateAst(nullRed.value, cap - 1, nextSeen), vals => [
      null,
      ...vals.map(v => Redacted.make(v)),
    ])
  }

  const direct = valuesOf(cur, cap)
  if (Values.$is('Finite')(direct)) return Option.some(direct.values)

  // Support structs containing Option / Option(Redacted) / NullOr(Redacted) fields.
  if (SchemaAST.isObjects(cur) && cur.indexSignatures.length === 0) {
    const props = cur.propertySignatures
    if (props.every(p => typeof p.name === 'string')) {
      const choices: Array<ReadonlyArray<unknown>> = []
      for (const prop of props) {
        const sub = enumerateAst(prop.type, cap, nextSeen)
        if (Option.isNone(sub)) return Option.none()
        choices.push(absenceOf(prop.type).forms.omitted ? [OMITTED, ...sub.value] : sub.value)
      }
      return Option.map(boundedProduct(choices, cap), rows =>
        rows.map(row =>
          Object.fromEntries(
            row.flatMap((v, idx) => (v === OMITTED ? [] : [[props[idx]!.name as string, v]])),
          ),
        ),
      )
    }
  }

  return Option.none()
}

const harvestFromNode = (
  node: Node.Node,
  root: 'input' | 'supplied',
  out: Array<HarvestedLiteral>,
): void => {
  const pathUnderRoot = (n: Node.Node): ReadonlyArray<string> | undefined =>
    Node.$match(n, {
      Path: ({ segments }) =>
        segments.length >= 1 && segments[0] === root ? segments.slice(1) : undefined,
      Lit: () => undefined,
      Call: () => undefined,
      If: () => undefined,
      Match: () => undefined,
      Opaque: () => undefined,
      Rows: () => undefined,
    })

  const literalValue = (n: Node.Node): Option.Option<unknown> =>
    Node.$match(n, {
      Lit: ({ value }) => Option.some(value),
      Path: () => Option.none(),
      Call: () => Option.none(),
      If: () => Option.none(),
      Match: () => Option.none(),
      Opaque: () => Option.none(),
      Rows: () => Option.none(),
    })

  const pushBoundary = (opId: string, path: ReadonlyArray<string>, lit: unknown): void => {
    if (opId === 'eq.is') {
      out.push({ path, value: lit })
    } else if (opId === 'eq.in' && Array.isArray(lit)) {
      for (const item of lit) out.push({ path, value: item })
    } else if (opId === 'ord.lt' || opId === 'ord.lte' || opId === 'ord.gt' || opId === 'ord.gte') {
      if (typeof lit === 'number' && Number.isFinite(lit)) {
        out.push({ path, value: lit - 1 }, { path, value: lit }, { path, value: lit + 1 })
      } else if (typeof lit === 'string') {
        out.push({ path, value: lit })
      }
    }
  }

  Node.$match(node, {
    Lit: () => {},
    Path: () => {},
    Call: ({ op, args }) => {
      if (args.length === 2) {
        const [a, b] = args
        const pa = pathUnderRoot(a!)
        const pb = pathUnderRoot(b!)
        const lb = literalValue(b!)
        const la = literalValue(a!)
        if (pa !== undefined && Option.isSome(lb)) pushBoundary(op.id, pa, lb.value)
        else if (pb !== undefined && Option.isSome(la)) pushBoundary(op.id, pb, la.value)
      }
      for (const arg of args) harvestFromNode(arg, root, out)
    },
    If: ({ cond, then, otherwise }) => {
      harvestFromNode(cond, root, out)
      harvestFromNode(then, root, out)
      harvestFromNode(otherwise, root, out)
    },
    Match: ({ on, cases, otherwise }) => {
      harvestFromNode(on, root, out)
      for (const [, branch] of cases) harvestFromNode(branch, root, out)
      if (Option.isSome(otherwise)) harvestFromNode(otherwise.value, root, out)
    },
    Opaque: () => {},
    Rows: ({ over, where, value, set }) => {
      harvestFromNode(Node.rowsSource(over), root, out)
      if (Option.isSome(where)) harvestFromNode(where.value, root, out)
      if (Option.isSome(value)) harvestFromNode(value.value, root, out)
      for (const [, expr] of set) harvestFromNode(expr, root, out)
    },
  })
}

/** Harvest literal boundary constants compared against `input.*` or `supplied.*` in `arm`. */
export const harvestArmLiterals = (
  arm: Transition<unknown, unknown, unknown, unknown>,
  root: 'input' | 'supplied',
): ReadonlyArray<HarvestedLiteral> => {
  const out: Array<HarvestedLiteral> = []
  harvestFromNode(nodeOf(arm.when), root, out)
  if (
    'phaseEdges' in arm &&
    typeof arm.phaseEdges === 'object' &&
    arm.phaseEdges !== null &&
    'edges' in arm.phaseEdges &&
    Array.isArray(arm.phaseEdges.edges)
  ) {
    for (const edge of arm.phaseEdges.edges as ReadonlyArray<{
      readonly when?: Expr<never, unknown>
    }>) {
      if (edge.when !== undefined) harvestFromNode(nodeOf(edge.when), root, out)
    }
  }
  return out
}

export const patchPath = (base: unknown, path: ReadonlyArray<string>, value: unknown): unknown => {
  if (path.length === 0) return value
  if (!isPlainObject(base)) return undefined
  const [head, ...rest] = path
  const nextChild = rest.length === 0 ? value : patchPath(base[head!], rest, value)
  if (nextChild === undefined && rest.length > 0) return undefined
  return { ...base, [head!]: nextChild }
}

export const simpleKey = (value: unknown, redactedIds: Map<string, number>): string => {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number') {
    return Object.is(value, -0) ? 'n:-0' : `n:${String(value)}`
  }
  if (typeof value === 'string') return `s:${JSON.stringify(value)}`
  if (typeof value !== 'object') return `${typeof value}:${String(value)}`
  if (isEffectRedacted(value)) {
    const inner = simpleKey(Redacted.value(value), redactedIds)
    let id = redactedIds.get(inner)
    if (id === undefined) {
      id = redactedIds.size
      redactedIds.set(inner, id)
    }
    return `#r${id}`
  }
  if (Array.isArray(value)) return `[${value.map(v => simpleKey(v, redactedIds)).join(',')}]`
  const option = heldOption(value)
  if (Option.isSome(option)) {
    return Option.match(option.value, {
      onNone: () => 'opt:none',
      onSome: v => `opt:some(${simpleKey(v, redactedIds)})`,
    })
  }
  if (isPlainObject(value)) {
    const ks = Object.keys(value).sort()
    return `{${ks.map(k => `${JSON.stringify(k)}:${simpleKey(value[k], redactedIds)}`).join(',')}}`
  }
  return String(value)
}

/** Synthesize deterministic values for `Option(Redacted(T))` or `NullOr(Redacted(T))` when Tier 1 is not finite. */
export const drawRedactedWrapper = (
  ast: SchemaAST.AST,
  seed: number,
  maxValues: number,
): Option.Option<ReadonlyArray<unknown>> => {
  const opt = optionInner(ast)
  if (Option.isSome(opt)) {
    const red = redactedInner(opt.value)
    if (Option.isSome(red)) {
      const innerReport = valuesForSchema(Schema.make(red.value) as Schema.Codec<unknown>, {
        seed,
        count: Math.max(1, maxValues - 1),
      })
      return Option.some([
        Option.none(),
        ...innerReport.values.slice(0, maxValues - 1).map(v => Option.some(Redacted.make(v))),
      ])
    }
  }
  const nullRed = nullOrRedactedInner(ast)
  if (Option.isSome(nullRed)) {
    const innerReport = valuesForSchema(Schema.make(nullRed.value) as Schema.Codec<unknown>, {
      seed,
      count: Math.max(1, maxValues - 1),
    })
    return Option.some([
      null,
      ...innerReport.values.slice(0, maxValues - 1).map(v => Redacted.make(v)),
    ])
  }
  return Option.none()
}
