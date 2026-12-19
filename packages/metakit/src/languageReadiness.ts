import { Match, Option } from 'effect'
import { DEFAULT_LIMITS, type ArtifactLimits } from './artifactLimits.js'
import * as Node from './node.js'
import * as Front from './passes/front.js'
import type { OperationImplementations } from './operation.js'
import { differenceFrom } from './operationImplementations.js'
import type { Transition } from './transitionShape.js'
import type { ForeignLowerings, SqlDialect } from './operationSql.js'
import type { Expr } from './path.js'

/** The node kinds a profile can admit. `Rows` and `Opaque` are outside every profile. */
export type ProfileNode = 'Lit' | 'Path' | 'Call' | 'If' | 'Match'

/**
 * A named, bounded fragment of the language with exact semantics, which
 * `Language.readiness` checks an expression against: the core operators and
 * node kinds it admits and the size it allows. Its literals are a safe
 * integer, a boolean, null or text with no NUL and no lone surrogate; a
 * foreign call is outside it (expand derived operations first). It does not
 * check kinds: `readiness` sees no Schema.
 */
export interface ReadinessProfile<Op extends Node.CoreOpId = Node.CoreOpId> {
  readonly _tag: 'profile'
  /** `<owner>/<name>@<version>`, as a bundle records it. */
  readonly id: string
  readonly operators: ReadonlyArray<Op>
  readonly nodes: ReadonlyArray<ProfileNode>
  /** The size bound a bundle of this profile is held to, counted as the artifact codec counts. */
  readonly limits: ArtifactLimits
}

/** Backend target inspected by `Language.readiness`. */
export type ReadinessTarget =
  | { readonly _tag: 'portable' }
  | { readonly _tag: 'js'; readonly foreign?: OperationImplementations }
  | {
      readonly _tag: 'sql'
      readonly dialect: SqlDialect
      readonly lowerings?: ForeignLowerings
      /** Rewrites to run before listing the operations SQL needs. */
      readonly front?: Front.Front
      /**
       * Why `Sql.toUpdate` refuses a transition's `UPDATE`, asked by its own
       * lowering, which `Tooling.explain` reports at the path `update`. Set by
       * `Sql.readiness`; a target without it checks the lowerings and operators only.
       */
      readonly update?: (
        transition: Transition<never, never, unknown, unknown>,
      ) => Option.Option<string>
    }
  | { readonly _tag: 'z3' }
  | ReadinessProfile

/**
 * `metakit/safe-int-k3@1`: integers within ±(2^53−1) that refuse rather than
 * wrap, booleans and text under three-valued null, over `Lit`, `Path`,
 * `Call`, `If` and `Match`, at most 64 deep and 2,048 nodes per expression.
 * Its 27 operators are every core operator but division, remainder, scaled
 * multiplication, `eq.in`, `eq.among` and the list, set and time operators
 * (`Eq.isNot` is `bool.not` over `eq.is`).
 */
export const safeIntK3 = {
  _tag: 'profile',
  id: 'metakit/safe-int-k3@1',
  operators: [
    'bool.and',
    'bool.not',
    'bool.or',
    'eq.equals',
    'eq.is',
    'null.coalesce',
    'null.isNull',
    'num.add',
    'num.mul',
    'num.neg',
    'num.sub',
    'ord.gt',
    'ord.gte',
    'ord.lt',
    'ord.lte',
    'str.concat',
    'str.contains',
    'str.endsWith',
    'str.gt',
    'str.gte',
    'str.len',
    'str.lowerAscii',
    'str.lt',
    'str.lte',
    'str.startsWith',
    'str.trim',
    'str.upperAscii',
  ],
  nodes: ['Lit', 'Path', 'Call', 'If', 'Match'],
  limits: DEFAULT_LIMITS,
} as const satisfies ReadinessProfile

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/** Why `text` is not admissible in a profile (a NUL or a lone surrogate), or `undefined`. */
export const inadmissibleText = (text: string): string | undefined =>
  text.includes('\u0000')
    ? `text ${JSON.stringify(text)} holds a NUL character`
    : LONE_SURROGATE.test(text)
      ? `text ${JSON.stringify(text)} holds a lone surrogate`
      : undefined

/** Why a portable literal is outside a profile, or `undefined`. */
const outsideProfile = (value: unknown): string | undefined => {
  if (value === null || typeof value === 'boolean') return undefined
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) ? undefined : `literal ${value} is not a safe integer`
  }
  if (typeof value === 'string') return inadmissibleText(value)
  return `a ${Array.isArray(value) ? 'list' : 'record'} literal is not a scalar`
}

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
  'arr.at',
  'arr.with',
  'rec.make',
  'rec.get',
  'set.union',
  'set.intersect',
  'set.difference',
])

/**
 * `arr.at` of a list held in a column at a literal safe integer, which SQL
 * reads as the dialect's element read at a constant position (`sqlElementAt.ts`,
 * which also refuses a position holding no number, text or boolean).
 */
const readsHeldPosition = (id: Node.CoreOpId, args: ReadonlyArray<Node.Node>): boolean =>
  id === 'arr.at' &&
  Node.$is('Path')(args[0]!) &&
  Node.$is('Lit')(args[1]!) &&
  Number.isSafeInteger(args[1].value)

const Z3_UNSUPPORTED_OPS = new Set<Node.CoreOpId>([
  'time.addMonths',
  'time.startOfMonth',
  'arr.append',
  'arr.move',
  'arr.at',
  'arr.with',
  'rec.make',
  'rec.get',
])

const SQL_UNSUPPORTED_RELATED_FOLDS = new Set<Node.RowsFold>(['find', 'keep', 'patch'])
const Z3_SUPPORTED_RELATED_FOLDS = new Set<Node.RowsFold>([
  'count',
  'countDistinct',
  'any',
  'every',
])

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
 * Report expression portability, required operations, and unsupported paths for `target`.
 */
export const readiness = (expr: Expr<never, unknown>, target: ReadinessTarget): ReadinessReport => {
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
          const entry =
            foreign !== undefined && Object.hasOwn(foreign, key) ? foreign[key] : undefined
          if (entry === undefined) {
            unsupported.push({
              path: at,
              kind: 'missing-foreign',
              detail: `missing JS implementation for "${key}"`,
            })
            return
          }
          if (entry.mismatch === undefined) {
            unsupported.push({
              path: at,
              kind: 'missing-foreign',
              detail: `JS implementation for "${key}" is not bound to an operation; use Operation.implement`,
            })
            return
          }
          const how = entry.mismatch(op)
          if (Option.isSome(how)) {
            unsupported.push({
              path: at,
              kind: 'missing-foreign',
              detail: `JS implementation for "${key}" was bound to another operation of it (${how.value})`,
            })
          }
        },
        sql: ({ dialect, lowerings }) => {
          const entry = lowerings?.entries.get(key)
          if (entry === undefined) {
            unsupported.push({
              path: at,
              kind: 'missing-foreign',
              detail: `missing ${dialect} SQL lowering for "${key}"`,
            })
            return
          }
          const how = differenceFrom(entry.op, op)
          if (Option.isSome(how)) {
            unsupported.push({
              path: at,
              kind: 'missing-foreign',
              detail: `${dialect} SQL lowering for "${key}" was declared for another operation of it (${how.value})`,
            })
            return
          }
          if (entry[dialect] === undefined) {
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
        profile: ({ id }) => {
          unsupported.push({
            path: at,
            kind: 'unsupported-node',
            detail: `foreign operation "${key}" is outside the profile ${id} (expand derived operations first)`,
          })
        },
      }),
      Match.exhaustive,
    )
  }

  // A profile's node kinds and operators; every other target reads every kind.
  const profile: Option.Option<ReadinessProfile> = Match.value(target).pipe(
    Match.tag('profile', p => Option.some(p)),
    Match.orElse(() => Option.none()),
  )
  const admitted = Option.map(profile, p => new Set<Node.Node['_tag']>(p.nodes))
  const profileOps: ReadonlySet<Node.CoreOpId> = new Set(
    Option.match(profile, { onNone: () => [], onSome: p => p.operators }),
  )

  const seen = new Map<Node.Node, Set<number>>()

  const visit = (node: Node.Node, at: string, rowsDepth: number): void => {
    let depths = seen.get(node)
    if (depths?.has(rowsDepth)) return
    if (depths === undefined) seen.set(node, (depths = new Set()))
    depths.add(rowsDepth)
    if (Option.isSome(admitted) && node._tag !== 'Opaque' && !admitted.value.has(node._tag)) {
      unsupported.push({
        path: at,
        kind: 'unsupported-node',
        detail: `a ${node._tag} node is outside the profile`,
      })
      return
    }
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
            profile: () => {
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
          profile: () => {
            const outside = outsideProfile(value)
            if (outside !== undefined) {
              unsupported.push({ path: at, kind: 'unsupported-node', detail: outside })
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
              if (SQL_UNSUPPORTED_OPS.has(op.id) && !readsHeldPosition(op.id, args)) {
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
            profile: ({ id }) => {
              if (!profileOps.has(op.id)) {
                unsupported.push({
                  path: at,
                  kind: 'unsupported-node',
                  detail: `core operator "${op.id}" is outside the profile ${id}`,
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
        if (Option.isSome(profile)) {
          for (const [label] of cases) {
            const outside = inadmissibleText(label)
            if (outside !== undefined) {
              unsupported.push({
                path: at,
                kind: 'unsupported-node',
                detail: `case label ${outside}`,
              })
            }
          }
        }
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
        const owner = Node.ownerOf(rows.fold)
        if (Option.isSome(owner)) {
          // It runs `owner`'s own code, as an `Opaque` node does: no artifact carries it (`artifactTable.ts`).
          portable = false
          if (target._tag !== 'js') {
            unsupported.push({
              path: at,
              kind: 'opaque',
              detail: `the fold "${rows.fold.id}" of ${owner.value} reads by a function of its own, which target "${target._tag}" cannot run`,
            })
          }
        }
        Node.RowsOver.$match(rows.over, {
          List: ({ list }) => {
            if (target._tag === 'sql' || target._tag === 'z3') {
              unsupported.push({
                path: at,
                kind: 'unsupported-node',
                detail: `Rows over List (fold "${rows.fold.id}") is not supported by ${target._tag}`,
              })
            }
            visit(list, `${at}.over.list`, rowsDepth)
          },
          Related: ({ of }) => {
            Match.valueTags(target, {
              js: () => undefined,
              portable: () => undefined,
              // A profile admits no `Rows` (`ProfileNode`): `visit` reported it before descending.
              profile: () => undefined,
              sql: () => {
                if (rowsDepth > 0) {
                  unsupported.push({
                    path: at,
                    kind: 'unsupported-node',
                    detail: 'nested Rows folds are not supported by SQL lowering',
                  })
                } else if (SQL_UNSUPPORTED_RELATED_FOLDS.has(rows.fold.id)) {
                  unsupported.push({
                    path: at,
                    kind: 'unsupported-node',
                    detail: `Rows fold "${rows.fold.id}" over Related is not supported by SQL lowering`,
                  })
                }
              },
              z3: () => {
                if (!Z3_SUPPORTED_RELATED_FOLDS.has(rows.fold.id)) {
                  unsupported.push({
                    path: at,
                    kind: 'unsupported-node',
                    detail: `Rows fold "${rows.fold.id}" over Related is not supported by Z3 lowering`,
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

  let root = expr.node
  if (target._tag === 'sql' && target.front !== undefined) root = Front.run(target.front, root)
  visit(root, '$', 0)

  return {
    portable,
    supported: unsupported.length === 0,
    requiredCoreOps: [...coreOps].sort(),
    requiredForeignOps: [...foreignOps].sort(),
    unsupportedNodes: unsupported,
  }
}
