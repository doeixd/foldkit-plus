/**
 * Rules attached to a Schema: `Expr.refine` (`exprRefine.ts`) writes one,
 * `Expr.rulesOf` and `Expr.rulesOfExact` read them back.
 */
import { Match, Option, Schema, SchemaAST, type SchemaRepresentation } from 'effect'
import * as Node from './node.js'
import * as Bool from './ops/bool.js'
import { wrap } from './ops/core.js'
import { isNullOp } from './ops/optOps.js'
import * as Path from './path.js'
import type { Expr as ExprType } from './path.js'
import { projectedRead } from './parsedReads.js'
import { readForms } from './pathReadOf.js'
import { formOf, readerAst } from './pathSchema.js'
import { REFINEMENT_ANNOTATION_KEY } from './pathSchemaLists.js'
import { CheckMeaning, readCheck } from './schemaChecks.js'

export { REFINEMENT_ANNOTATION_KEY }

/** One rule `Expr.rulesOf` reads off a Schema. */
export interface Refinement<A> {
  /** Property path the check sits on; `[]` is the schema itself. */
  readonly at: ReadonlyArray<string>
  /** The rule over the whole schema's value (a property's rule reads through `at`). */
  readonly expr: ExprType<A, boolean>
  /** The check's `message` annotation, or its enclosing group's. */
  readonly message: Option.Option<string>
}

/**
 * The id of an unread check that is a rule reading through a node whose
 * parsed value may differ from storage (`projectedRead`): it holds of what
 * Effect's parser hands the filter, so no reader may assume or prove it of
 * the stored value.
 */
export const PROJECTED_READ_ID = 'metakit/projected-read' as const

/** One check `Expr.rulesOfExact` could not express as an `Expr`. */
export interface UnreadCheck {
  /** Property path the check sits on; `[]` is the schema itself. */
  readonly at: ReadonlyArray<string>
  /**
   * Representation id when the check carries one (e.g. `'effect/schema/isInt'`),
   * `PROJECTED_READ_ID` for a rule read through a projecting node, otherwise none.
   */
  readonly id: Option.Option<string>
  /** Human-readable description of the unread check. */
  readonly describe: string
  /**
   * For `PROJECTED_READ_ID`, the path the rule reads (from the schema's root;
   * `[]` a whole value) whose stored form differs from the parsed one.
   */
  readonly reads?: ReadonlyArray<string>
}

/** Whether `check` is a rule read through a projecting node (`PROJECTED_READ_ID`). */
export const isProjectedRead = (check: UnreadCheck): boolean =>
  Option.contains(check.id, PROJECTED_READ_ID)

/** Result of `Expr.rulesOfExact`: every rule read, plus every check that could not be read. */
export interface ExactRules<A> {
  readonly rules: ReadonlyArray<Refinement<A>>
  readonly unread: ReadonlyArray<UnreadCheck>
}

/**
 * Read every rule attached to `schema`, along with any checks `rulesOf` could
 * not express as an `Expr` (such as `effect/schema/isInt`, custom filters, or
 * checks inside multi-branch non-nullish unions). A rule that reads where the
 * parsed value may differ from storage (a field some union member does not
 * declare, a struct read whole) is unread too, with id `PROJECTED_READ_ID`:
 * it holds of what the parser hands the filter, not of the stored value.
 */
export const rulesOfExact = <S extends Schema.Top>(schema: S): ExactRules<S['Type']> => {
  const { rules, unread } = collectAstRefinements(schema.ast, [], schema.ast, [formOf(schema.ast)])
  return {
    rules: rules.map(rule => ({
      at: rule.at,
      expr: wrap<S['Type'], boolean>(rule.node),
      message: rule.message,
    })),
    unread,
  }
}

/**
 * Read every rule attached to `schema`, with where it sits and its message:
 * each `Expr.refine` and each built-in Effect check lowered by `SCHEMA_CHECKS`
 * — numeric bounds (`isGreaterThan`, `isGreaterThanOrEqualTo`, `isLessThan`,
 * `isLessThanOrEqualTo`, `isBetween`, which gives one rule per side),
 * `isMultipleOf` (on integer Schemas), text prefix/suffix/substring
 * (`isStartingWith`, `isEndingWith`, `isIncluding`), array lengths
 * (`isMinLength`, `isMaxLength`, `isBetweenLength`), and string code-point
 * lengths (`isMinCodePoints`, `isMaxCodePoints`, `isBetweenCodePoints`) — on
 * the schema itself, on nested struct properties, and under `Schema.optional`,
 * `Schema.optionalKey`, `Schema.NullOr`, and `Schema.Option` (guarded with
 * `Opt.isNone(at) || rule` so absent or null values pass). Checks on
 * multi-branch non-nullish unions are not read.
 */
export const rulesOf = <S extends Schema.Top>(schema: S): ReadonlyArray<Refinement<S['Type']>> =>
  rulesOfExact(schema).rules

/** The expressions of `Expr.rulesOf`, in the same order. */
export const refinementsOf = <S extends Schema.Top>(
  schema: S,
): ReadonlyArray<ExprType<S['Type'], boolean>> => rulesOf(schema).map(rule => rule.expr)

interface RuleNode {
  readonly at: ReadonlyArray<string>
  readonly node: Node.Node
  readonly message: Option.Option<string>
}

const splitAnd = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$is('Call')(node) && node.op.id === 'bool.and' ? node.args.flatMap(splitAnd) : [node]

type NumericBoundKey = 'minimum' | 'exclusiveMinimum' | 'maximum' | 'exclusiveMaximum'

const isRootPath = (node: Node.Node): boolean =>
  Node.$is('Path')(node) && node.bound === undefined && node.segments.length === 0

const finiteLiteral = (node: Node.Node): number | undefined =>
  Node.$is('Lit')(node) && typeof node.value === 'number' && Number.isFinite(node.value)
    ? node.value
    : undefined

const boundFromCompare = (node: Node.Node): readonly [NumericBoundKey, number] | undefined => {
  if (!Node.$is('Call')(node) || node.args.length !== 2) return undefined
  const [left, right] = node.args
  if (left === undefined || right === undefined) return undefined
  const opId = node.op.id
  if (isRootPath(left)) {
    const value = finiteLiteral(right)
    if (value === undefined) return undefined
    if (opId === 'ord.gte') return ['minimum', value]
    if (opId === 'ord.gt') return ['exclusiveMinimum', value]
    if (opId === 'ord.lte') return ['maximum', value]
    if (opId === 'ord.lt') return ['exclusiveMaximum', value]
    return undefined
  }
  if (isRootPath(right)) {
    const value = finiteLiteral(left)
    if (value === undefined) return undefined
    if (opId === 'ord.lte') return ['minimum', value]
    if (opId === 'ord.lt') return ['exclusiveMinimum', value]
    if (opId === 'ord.gte') return ['maximum', value]
    if (opId === 'ord.gt') return ['exclusiveMaximum', value]
    return undefined
  }
  return undefined
}

/** The JSON Schema bounds a rule's comparisons of the root with literals state; `Expr.refine` records them. */
export const jsonSchemaForRefine = (
  exprNode: Node.Node,
): SchemaRepresentation.ToJsonSchema.Check => {
  let minimum: number | undefined
  let exclusiveMinimum: number | undefined
  let maximum: number | undefined
  let exclusiveMaximum: number | undefined
  let exact = true

  for (const conjunct of splitAnd(exprNode)) {
    const bound = boundFromCompare(conjunct)
    if (bound === undefined) {
      exact = false
      continue
    }
    const [key, value] = bound
    if (key === 'minimum') {
      minimum = minimum === undefined ? value : Math.max(minimum, value)
    } else if (key === 'exclusiveMinimum') {
      exclusiveMinimum = exclusiveMinimum === undefined ? value : Math.max(exclusiveMinimum, value)
    } else if (key === 'maximum') {
      maximum = maximum === undefined ? value : Math.min(maximum, value)
    } else {
      exclusiveMaximum = exclusiveMaximum === undefined ? value : Math.min(exclusiveMaximum, value)
    }
  }

  if (minimum !== undefined && exclusiveMinimum !== undefined) {
    if (exclusiveMinimum >= minimum) minimum = undefined
    else exclusiveMinimum = undefined
  }
  if (maximum !== undefined && exclusiveMaximum !== undefined) {
    if (exclusiveMaximum <= maximum) maximum = undefined
    else exclusiveMaximum = undefined
  }

  const bounds: Record<string, number> = {}
  if (minimum !== undefined) bounds['minimum'] = minimum
  if (exclusiveMinimum !== undefined) bounds['exclusiveMinimum'] = exclusiveMinimum
  if (maximum !== undefined) bounds['maximum'] = maximum
  if (exclusiveMaximum !== undefined) bounds['exclusiveMaximum'] = exclusiveMaximum

  return ({ type }) => {
    if (type !== undefined && type !== 'number' && type !== 'integer') {
      return [{}, true]
    }
    const fragment = { ...bounds }
    return exact && (type === 'number' || type === 'integer') ? fragment : [fragment, true]
  }
}

/**
 * `place` is how a read takes each position from the root to `at`, as the root
 * Schema stores them: a rule written over a Schema an `Option` at `at` holds
 * reads that place as the `Option` it is stored as.
 */
const collectChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>>,
  at: ReadonlyArray<string>,
  place: ReadonlyArray<Node.HeldRead>,
  ast: SchemaAST.AST,
  root: SchemaAST.AST,
  groupMessage: Option.Option<string>,
  out: Array<RuleNode>,
  unread: Array<UnreadCheck>,
): void => {
  // The place is read as the root stores it (`place`: an `Option` there is opened), the end
  // as `ast` declares it only where `place` carries no Schema, as a refinement's prefix reads.
  const self = Node.Path({
    segments: at,
    ast: Option.some(ast),
    ...Node.placedForms(place, readForms([], Option.some(ast)).forms),
  })
  // A rule holds of the parsed value; one that reads where storage may differ is unread.
  const keep = (node: Node.Node, message: Option.Option<string>): void =>
    Option.match(projectedRead(root, node), {
      onNone: () => {
        out.push({ at, node, message })
      },
      onSome: read => {
        unread.push({
          at,
          id: Option.some(PROJECTED_READ_ID),
          reads: read,
          describe: `reads ${read.length === 0 ? 'a value' : `"${Path.format(read)}"`} through a node whose parsed value may differ from what is stored`,
        })
      },
    })
  for (const check of checks) {
    const ann = check.annotations
    const message = Option.orElse(Option.fromUndefinedOr(ann?.message), () => groupMessage)
    if (ann !== undefined && REFINEMENT_ANNOTATION_KEY in ann) {
      keep(Node.prefix(ann[REFINEMENT_ANNOTATION_KEY] as Node.Node, at, place), message)
      continue
    }
    Match.valueTags(check, {
      FilterGroup: group => {
        if (ann?.representation !== undefined) {
          const handled = CheckMeaning.$match(readCheck(check, self, ast), {
            Term: ({ expr }) => {
              for (const node of splitAnd(expr)) keep(node, message)
              return true
            },
            Kind: () => false,
            Refused: () => false,
          })
          if (handled) return
        }
        collectChecks(group.checks, at, place, ast, root, message, out, unread)
      },
      Filter: () => {
        CheckMeaning.$match(readCheck(check, self, ast), {
          Term: ({ expr }) => {
            for (const node of splitAnd(expr)) keep(node, message)
          },
          Kind: ({ id }) => {
            unread.push({
              at,
              id: Option.some(id),
              describe: id,
            })
          },
          Refused: ({ id, reason }) => {
            unread.push({
              at,
              id: ann?.representation?.id === undefined ? Option.none() : Option.some(id),
              describe: reason,
            })
          },
        })
      },
    })
  }
}

const isGuardedAt = (node: Node.Node, at: ReadonlyArray<string>): boolean => {
  if (!Node.$is('Call')(node) || node.op.id !== 'bool.or' || node.args.length !== 2) return false
  const left = node.args[0]!
  if (!Node.$is('Call')(left) || left.op.id !== 'null.isNull' || left.args.length !== 1) {
    return false
  }
  const target = left.args[0]!
  return (
    Node.$is('Path')(target) &&
    target.bound === undefined &&
    target.segments.length === at.length &&
    target.segments.every((seg, i) => seg === at[i])
  )
}

const guardNullable = (node: Node.Node, at: ReadonlyArray<string>): Node.Node =>
  isGuardedAt(node, at)
    ? node
    : Node.Call({
        op: Bool.orOp,
        args: [
          Node.Call({ op: isNullOp, args: [Node.Path({ segments: at, ast: Option.none() })] }),
          node,
        ],
      })

/** The Schemas `collectAstRefinements` goes on to from `ast`. */
const belowOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  if (SchemaAST.isSuspend(ast)) return [ast.thunk()]
  if (SchemaAST.isUnion(ast)) return ast.types
  if (SchemaAST.isObjects(ast)) return ast.propertySignatures.map(({ type }) => type)
  return Option.toArray(Path.optionInner(ast))
}

const SELF_HELD = 'a check in a Schema that holds itself'

/** Where `lazy` comes back to itself, whether a Schema under it carries a check: each is looked at once. */
const heldByItself = (lazy: SchemaAST.Suspend): Option.Option<{ readonly checked: boolean }> => {
  const seen = new Set<SchemaAST.AST>()
  const next: Array<SchemaAST.AST> = [lazy]
  let [again, checked] = [false, false]
  for (let ast = next.pop(); ast !== undefined; ast = next.pop()) {
    if (seen.has(ast)) {
      if (ast === lazy) again = true
      continue
    }
    seen.add(ast)
    if ((ast.checks ?? []).length > 0) checked = true
    next.push(...belowOf(ast))
  }
  return again ? Option.some({ checked }) : Option.none()
}

const collectAstRefinements = (
  schemaAst: SchemaAST.AST,
  at: ReadonlyArray<string>,
  root: SchemaAST.AST,
  place: ReadonlyArray<Node.HeldRead>,
): { readonly rules: ReadonlyArray<RuleNode>; readonly unread: ReadonlyArray<UnreadCheck> } => {
  // A keyed list is read as the list of its rows, as a path to it reads it.
  const ast = readerAst(schemaAst)
  const out: Array<RuleNode> = []
  const unread: Array<UnreadCheck> = []
  if (SchemaAST.isSuspend(ast)) {
    const holds = heldByItself(ast)
    if (Option.isSome(holds)) {
      if (holds.value.checked) unread.push({ at, id: Option.none(), describe: SELF_HELD })
      return { rules: out, unread }
    }
    const under = collectAstRefinements(ast.thunk(), at, root, place)
    out.push(...under.rules)
    unread.push(...under.unread)
  } else if (SchemaAST.isObjects(ast)) {
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name === 'string') {
        const childAt = [...at, prop.name]
        const isOptionalKey = SchemaAST.isOptional(prop.type)
        const child = collectAstRefinements(prop.type, childAt, root, [...place, formOf(prop.type)])
        for (const rule of child.rules) {
          out.push(
            isOptionalKey
              ? { at: rule.at, node: guardNullable(rule.node, childAt), message: rule.message }
              : rule,
          )
        }
        unread.push(...child.unread)
      }
    }
  } else if (SchemaAST.isUnion(ast)) {
    const nullish = ast.types.filter(t => SchemaAST.isNull(t) || SchemaAST.isUndefined(t))
    const presentMembers = ast.types.filter(t => !SchemaAST.isNull(t) && !SchemaAST.isUndefined(t))
    if (nullish.length > 0 && presentMembers.length === 1) {
      const inner = collectAstRefinements(presentMembers[0]!, at, root, place)
      for (const rule of inner.rules) {
        out.push({
          at: rule.at,
          node: guardNullable(rule.node, at),
          message: rule.message,
        })
      }
      unread.push(...inner.unread)
    } else if (presentMembers.length > 1) {
      const hasNested = presentMembers.some(member => {
        const sub = collectAstRefinements(member, at, root, place)
        return sub.rules.length > 0 || sub.unread.length > 0
      })
      if (hasNested) {
        unread.push({ at, id: Option.none(), describe: 'multi-branch union checks' })
      }
    }
  } else {
    const optInner = Path.optionInner(ast)
    if (Option.isSome(optInner)) {
      const inner = collectAstRefinements(optInner.value, at, root, place)
      for (const rule of inner.rules) {
        out.push({
          at: rule.at,
          node: guardNullable(rule.node, at),
          message: rule.message,
        })
      }
      unread.push(...inner.unread)
    }
  }
  if (ast.checks !== undefined) {
    collectChecks(ast.checks, at, place, ast, root, Option.none(), out, unread)
  }
  return { rules: out, unread }
}
