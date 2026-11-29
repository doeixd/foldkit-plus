/**
 * Rules attached to a Schema: `Expr.refine` writes one, `Expr.rulesOf`
 * and `Expr.rulesOfExact` read them back.
 */
import { Match, Option, Predicate, Schema, SchemaAST } from 'effect'
import * as Node from './node.js'
import * as Bool from './ops/bool.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import { evalNode } from './ops/eval.js'
import { isNullOp } from './ops/null.js'
import { gtOp, gteOp, ltOp, lteOp } from './ops/ord.js'
import * as Path from './path.js'
import type { Expr as ExprType, PathAccessor } from './path.js'

/** Annotation key under which `Expr.refine` stores its `Node` on a `SchemaAST.Filter`. */
export const REFINEMENT_ANNOTATION_KEY = 'metakit/expr' as const

/**
 * Attach a symbolic `Expr` invariant to an Effect `Schema`.
 *
 * Compiles to a real `Schema.makeFilter` (so `Schema.decodeUnknownSync`
 * enforces it at runtime) AND stores the `Expr` `Node` in the filter's
 * `SchemaAST` annotations (so SQL, Zone, Z3, and Forms read the AST straight
 * off the Schema).
 */
export const refine =
  <S extends Schema.Top>(
    build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
    options?: { readonly message?: string },
  ) =>
  (schema: S): S['Rebuild'] => {
    const exprNode = toNode(build(Path.forSchema(schema)))
    const annotations: Record<string, unknown> = {
      [REFINEMENT_ANNOTATION_KEY]: exprNode,
    }
    if (options?.message !== undefined) {
      annotations['message'] = options.message
    }
    const filter = Schema.makeFilter<S['Type']>(input => {
      // A rule holds only where it is true: null and a refusal do not pass.
      return evalNode(exprNode, input) === true
        ? undefined
        : (options?.message ?? 'Refinement failed')
    }, annotations as Schema.Annotations.Filter)
    return schema.check(filter) as S['Rebuild']
  }

/** One rule `Expr.rulesOf` reads off a Schema. */
export interface Refinement<A> {
  /** Property path the check sits on; `[]` is the schema itself. */
  readonly at: ReadonlyArray<string>
  /** The rule over the whole schema's value (a property's rule reads through `at`). */
  readonly expr: ExprType<A, boolean>
  /** The check's `message` annotation, or its enclosing group's. */
  readonly message: Option.Option<string>
}

/** One check `Expr.rulesOfExact` could not express as an `Expr`. */
export interface UnreadCheck {
  /** Property path the check sits on; `[]` is the schema itself. */
  readonly at: ReadonlyArray<string>
  /** Representation id when the check carries one (e.g. `'effect/schema/isInt'`), otherwise none. */
  readonly id: Option.Option<string>
  /** Human-readable description of the unread check. */
  readonly describe: string
}

/** Result of `Expr.rulesOfExact`: every rule read, plus every check that could not be read. */
export interface ExactRules<A> {
  readonly rules: ReadonlyArray<Refinement<A>>
  readonly unread: ReadonlyArray<UnreadCheck>
}

/**
 * Read every rule attached to `schema`, along with any checks `rulesOf` could
 * not express as an `Expr` (such as `effect/schema/isInt`, custom filters, or
 * checks inside multi-branch non-nullish unions).
 */
export const rulesOfExact = <S extends Schema.Top>(schema: S): ExactRules<S['Type']> => {
  const { rules, unread } = collectAstRefinements(schema.ast, [])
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
 * each `Expr.refine` and each built-in Effect numeric bound (`isGreaterThan`,
 * `isGreaterThanOrEqualTo`, `isLessThan`, `isLessThanOrEqualTo`, and
 * `isBetween`, which gives one rule per side), on the schema itself, on
 * nested struct properties, and under `Schema.optional`, `Schema.optionalKey`,
 * and `Schema.NullOr` (guarded with `Null.isNull(at) || rule` so absent or
 * null values pass). Checks on multi-branch non-nullish unions are not read.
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

const boundNodes = (
  representation: { readonly id: string; readonly payload: Schema.Json },
  self: Node.Node,
): ReadonlyArray<Node.Node> => {
  const { id, payload } = representation
  const fields: Readonly<Record<string, unknown>> = Predicate.isObject(payload) ? payload : {}
  const bound = (op: Node.Op, key: string): ReadonlyArray<Node.Node> => {
    const value = fields[key]
    return typeof value === 'number' ? [Node.Call({ op, args: [self, Node.Lit({ value })] })] : []
  }
  const flag = (key: string): boolean => fields[key] === true
  switch (id) {
    case 'effect/schema/isGreaterThanOrEqualTo':
      return bound(gteOp, 'minimum')
    case 'effect/schema/isGreaterThan':
      return bound(gtOp, 'exclusiveMinimum')
    case 'effect/schema/isLessThanOrEqualTo':
      return bound(lteOp, 'maximum')
    case 'effect/schema/isLessThan':
      return bound(ltOp, 'exclusiveMaximum')
    case 'effect/schema/isBetween':
      return [
        ...bound(flag('exclusiveMinimum') ? gtOp : gteOp, 'minimum'),
        ...bound(flag('exclusiveMaximum') ? ltOp : lteOp, 'maximum'),
      ]
    default:
      return []
  }
}

const collectChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>>,
  at: ReadonlyArray<string>,
  groupMessage: Option.Option<string>,
  out: Array<RuleNode>,
  unread: Array<UnreadCheck>,
): void => {
  const self = Node.Path({ segments: at, ast: Option.none() })
  for (const check of checks) {
    const ann = check.annotations
    const message = Option.orElse(Option.fromUndefinedOr(ann?.message), () => groupMessage)
    let read = false
    if (ann !== undefined) {
      if (REFINEMENT_ANNOTATION_KEY in ann) {
        out.push({
          at,
          node: Node.prefix(ann[REFINEMENT_ANNOTATION_KEY] as Node.Node, at),
          message,
        })
        read = true
      }
      if (ann.representation !== undefined) {
        const nodes = boundNodes(ann.representation, self)
        for (const node of nodes) out.push({ at, node, message })
        if (nodes.length > 0) read = true
      }
    }
    Match.valueTags(check, {
      FilterGroup: group => {
        collectChecks(group.checks, at, message, out, unread)
      },
      Filter: () => {
        if (!read) {
          const repId = ann?.representation?.id
          const describe =
            repId ??
            (typeof ann?.expected === 'string'
              ? ann.expected
              : typeof ann?.title === 'string'
                ? ann.title
                : 'filter')
          unread.push({
            at,
            id: Option.fromUndefinedOr(repId),
            describe,
          })
        }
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

const collectAstRefinements = (
  ast: SchemaAST.AST,
  at: ReadonlyArray<string>,
): { readonly rules: ReadonlyArray<RuleNode>; readonly unread: ReadonlyArray<UnreadCheck> } => {
  const out: Array<RuleNode> = []
  const unread: Array<UnreadCheck> = []
  if (SchemaAST.isObjects(ast)) {
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name === 'string') {
        const childAt = [...at, prop.name]
        const isOptionalKey = SchemaAST.isOptional(prop.type)
        const child = collectAstRefinements(prop.type, childAt)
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
      const inner = collectAstRefinements(presentMembers[0]!, at)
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
        const sub = collectAstRefinements(member, at)
        return sub.rules.length > 0 || sub.unread.length > 0
      })
      if (hasNested) {
        unread.push({ at, id: Option.none(), describe: 'multi-branch union checks' })
      }
    }
  } else {
    const optInner = Path.optionInner(ast)
    if (Option.isSome(optInner)) {
      const inner = collectAstRefinements(optInner.value, at)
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
    collectChecks(ast.checks, at, Option.none(), out, unread)
  }
  return { rules: out, unread }
}
