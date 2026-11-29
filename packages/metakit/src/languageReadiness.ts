import { Effect, Match, Option } from 'effect'
import * as Node from './node.js'
import type { OperationImplementations } from './operation.js'
import type { ForeignLowerings, SqlDialect } from './operationSql.js'
import type { Expr } from './path.js'

/** Backend target inspected by `Language.readiness`. */
export type ReadinessTarget =
  | { readonly _tag: 'portable' }
  | { readonly _tag: 'js'; readonly foreign?: OperationImplementations }
  | {
      readonly _tag: 'sql'
      readonly dialect: SqlDialect
      readonly lowerings?: ForeignLowerings
    }
  | { readonly _tag: 'z3' }

/** Specific node or capability gap reported by `Language.readiness`. */
export interface UnsupportedReason {
  readonly path: string
  readonly kind: 'opaque' | 'non-portable-literal' | 'missing-foreign' | 'unsupported-node'
  readonly detail: string
}

/** Structured capability check result distinguishing portability from target support. */
export interface ReadinessReport {
  /** True when the expression lies within the portable fragment (no `Opaque` or non-JSON literals). */
  readonly portable: boolean
  /** True when `target` supports every node and foreign operation used by the expression. */
  readonly supported: boolean
  readonly requiredCoreOps: ReadonlyArray<Node.CoreOpId>
  readonly requiredForeignOps: ReadonlyArray<string>
  readonly unsupportedNodes: ReadonlyArray<UnsupportedReason>
}

const checkPortableLiteral = (value: unknown): string | undefined => {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return undefined
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return `non-finite number literal (${String(value)})`
    if (Object.is(value, -0)) return 'negative zero (-0) literal'
    return undefined
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const bad = checkPortableLiteral(item)
      if (bad !== undefined) return bad
    }
    return undefined
  }
  if (typeof value === 'object') {
    const proto: unknown = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return 'non-plain object literal'
    for (const v of Object.values(value as Record<string, unknown>)) {
      const bad = checkPortableLiteral(v)
      if (bad !== undefined) return bad
    }
    return undefined
  }
  return `literal of type ${typeof value}`
}

const SQL_UNSUPPORTED_OPS = new Set<Node.CoreOpId>([
  'arr.append',
  'arr.include',
  'arr.exclude',
  'arr.move',
  'set.union',
  'set.intersect',
  'set.difference',
  'set.subset',
  'set.disjoint',
])

const Z3_UNSUPPORTED_OPS = new Set<Node.CoreOpId>([
  'time.addMonths',
  'time.startOfMonth',
  'arr.append',
  'arr.move',
])

const SQL_UNSUPPORTED_RELATED_FOLDS = new Set<Node.RowsFold>(['find', 'keep', 'patch'])
const Z3_SUPPORTED_RELATED_FOLDS = new Set<Node.RowsFold>(['count', 'any', 'every'])

const checkSqlLiteral = (value: unknown): string | undefined => {
  if (typeof value === 'string' && value.includes('\u0000')) {
    return 'string literal containing NUL byte (\\u0000) is refused by SQL'
  }
  if (typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)) {
    return `integer literal ${value} outside safe range is refused by SQL`
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const bad = checkSqlLiteral(item)
      if (bad !== undefined) return bad
    }
  }
  return undefined
}

/**
 * Inspect `expr` against `target` and report portability, required core/foreign
 * operations, and every unsupported node/path rather than a bare boolean.
 */
export const readiness = (
  expr: Expr<never, unknown>,
  target: ReadinessTarget,
): Effect.Effect<ReadinessReport> =>
  Effect.sync(() => {
    const coreOps = new Set<Node.CoreOpId>()
    const foreignOps = new Set<string>()
    const unsupported: Array<UnsupportedReason> = []
    let portable = true

    const checkForeign = (op: Node.ForeignOp, at: string): void => {
      const key = Node.foreignName(op)
      foreignOps.add(key)
      Match.value(target).pipe(
        Match.tags({
          portable: () => undefined,
          js: ({ foreign }) => {
            if (foreign === undefined || !Object.hasOwn(foreign, key)) {
              unsupported.push({
                path: at,
                kind: 'missing-foreign',
                detail: `missing JS implementation for "${key}"`,
              })
            }
          },
          sql: ({ dialect, lowerings }) => {
            const entry = lowerings?.entries.get(key)
            const has =
              entry !== undefined &&
              (dialect === 'sqlite' ? entry.sqlite !== undefined : entry.postgres !== undefined)
            if (!has) {
              unsupported.push({
                path: at,
                kind: 'missing-foreign',
                detail: `missing ${dialect} SQL lowering for "${key}"`,
              })
            }
          },
          z3: () => {
            unsupported.push({
              path: at,
              kind: 'missing-foreign',
              detail: `foreign operation "${key}" is uninterpreted in Z3`,
            })
          },
        }),
        Match.exhaustive,
      )
    }

    const visit = (node: Node.Node, at: string, rowsDepth: number): void => {
      Node.$match(node, {
        Lit: ({ value }) => {
          const bad = checkPortableLiteral(value)
          if (bad !== undefined) {
            portable = false
            Match.valueTags(target, {
              js: () => undefined,
              portable: () => {
                unsupported.push({ path: at, kind: 'non-portable-literal', detail: bad })
              },
              sql: () => {
                unsupported.push({ path: at, kind: 'non-portable-literal', detail: bad })
              },
              z3: () => {
                unsupported.push({ path: at, kind: 'non-portable-literal', detail: bad })
              },
            })
            return
          }
          Match.valueTags(target, {
            js: () => undefined,
            portable: () => undefined,
            z3: () => undefined,
            sql: () => {
              const sqlBad = checkSqlLiteral(value)
              if (sqlBad !== undefined) {
                unsupported.push({ path: at, kind: 'unsupported-node', detail: sqlBad })
              }
            },
          })
        },
        Path: () => undefined,
        Call: ({ op, args }) => {
          if (Node.isForeign(op)) {
            checkForeign(op, at)
          } else {
            coreOps.add(op.id)
            Match.valueTags(target, {
              js: () => undefined,
              portable: () => undefined,
              sql: () => {
                if (SQL_UNSUPPORTED_OPS.has(op.id)) {
                  unsupported.push({
                    path: at,
                    kind: 'unsupported-node',
                    detail: `core operator "${op.id}" is not supported by SQL lowering`,
                  })
                }
              },
              z3: () => {
                if (Z3_UNSUPPORTED_OPS.has(op.id)) {
                  unsupported.push({
                    path: at,
                    kind: 'unsupported-node',
                    detail: `core operator "${op.id}" is not supported by Z3 lowering`,
                  })
                }
              },
            })
          }
          args.forEach((arg, i) => visit(arg, `${at}.args[${i}]`, rowsDepth))
        },
        If: ({ cond, then: t, otherwise }) => {
          visit(cond, `${at}.cond`, rowsDepth)
          visit(t, `${at}.then`, rowsDepth)
          visit(otherwise, `${at}.otherwise`, rowsDepth)
        },
        Match: ({ on, cases, otherwise }) => {
          visit(on, `${at}.on`, rowsDepth)
          cases.forEach(([, branch], i) => visit(branch, `${at}.cases[${i}]`, rowsDepth))
          if (Option.isSome(otherwise)) visit(otherwise.value, `${at}.otherwise`, rowsDepth)
        },
        Opaque: ({ name }) => {
          portable = false
          if (target._tag !== 'js') {
            unsupported.push({
              path: at,
              kind: 'opaque',
              detail: `opaque node "${name}" is not supported by target "${target._tag}"`,
            })
          }
        },
        Rows: rows => {
          Node.RowsOver.$match(rows.over, {
            List: ({ list }) => {
              if (target._tag === 'sql' || target._tag === 'z3') {
                unsupported.push({
                  path: at,
                  kind: 'unsupported-node',
                  detail: `Rows over List (fold "${rows.fold}") is not supported by ${target._tag}`,
                })
              }
              visit(list, `${at}.over.list`, rowsDepth)
            },
            Related: ({ of }) => {
              Match.valueTags(target, {
                js: () => undefined,
                portable: () => undefined,
                sql: () => {
                  if (rowsDepth > 0) {
                    unsupported.push({
                      path: at,
                      kind: 'unsupported-node',
                      detail: 'nested Rows folds are not supported by SQL lowering',
                    })
                  } else if (SQL_UNSUPPORTED_RELATED_FOLDS.has(rows.fold)) {
                    unsupported.push({
                      path: at,
                      kind: 'unsupported-node',
                      detail: `Rows fold "${rows.fold}" over Related is not supported by SQL lowering`,
                    })
                  }
                },
                z3: () => {
                  if (!Z3_SUPPORTED_RELATED_FOLDS.has(rows.fold)) {
                    unsupported.push({
                      path: at,
                      kind: 'unsupported-node',
                      detail: `Rows fold "${rows.fold}" over Related is not supported by Z3 lowering`,
                    })
                  }
                },
              })
              visit(of, `${at}.over.of`, rowsDepth)
            },
          })
          if (rows.op !== undefined) checkForeign(rows.op, `${at}.op`)
          if (Option.isSome(rows.where)) visit(rows.where.value, `${at}.where`, rowsDepth + 1)
          if (Option.isSome(rows.value)) visit(rows.value.value, `${at}.value`, rowsDepth + 1)
          rows.set.forEach(([field, v]) => visit(v, `${at}.set.${field}`, rowsDepth + 1))
        },
      })
    }

    visit(expr.node, '$', 0)

    return {
      portable,
      supported: unsupported.length === 0,
      requiredCoreOps: [...coreOps].sort(),
      requiredForeignOps: [...foreignOps].sort(),
      unsupportedNodes: unsupported,
    }
  })
