/**
 * Struct-column extraction, record-field validation, and `toSchema` rule
 * substitution helpers for `sqlMigration.ts`.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf, checkKindOfId } from './build.js'
import * as Node from './node.js'
import { recordFields } from './ops/rec.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Path from './path.js'
import { isRedactedBranch } from './redactedFlow.js'
import { safeInteger } from './sqlCheckExact.js'
import type { Sql, SqlDialect } from './sqlLowering.js'
import { columnPiece, q, unsupportedError } from './sqlPieces.js'

const LARGEST = String(Number.MAX_VALUE)

/** One target column of a struct `toSchema`. */
export interface TargetColumn {
  readonly target: ReadonlyArray<string>
  readonly ast: SchemaAST.AST
  readonly nullable: boolean
}

/** One lowered target column with its prepared expression, SQL value, and refusal guard. */
export interface LoweredColumn extends TargetColumn {
  readonly expr: Node.Node
  readonly sql: Sql
  readonly refused: Sql
}

/** Unwrap `Suspend` and encoding layers to the runtime AST type. */
export const unwrapType = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  while (SchemaAST.isSuspend(current)) current = current.thunk()
  return SchemaAST.toType(current)
}

/** Collect all scalar/leaf columns of a plain struct Schema, refusing `Schema.Redacted`. */
export const collectStructColumns = (
  rawAst: SchemaAST.AST,
  prefix: ReadonlyArray<string>,
  out: Array<TargetColumn>,
  context: string,
): Result.Result<void, LowerUnsupportedError> => {
  const ast = unwrapType(rawAst)
  if (!SchemaAST.isObjects(ast) || ast.indexSignatures.length > 0) {
    return Result.fail(
      unsupportedError(
        `${context}: SQL migration requires a plain struct Schema without index signatures`,
      ),
    )
  }
  if (ast.propertySignatures.length === 0) {
    return Result.fail(unsupportedError(`${context}: an empty struct has no SQL columns`))
  }
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== 'string') {
      return Result.fail(unsupportedError(`${context}: symbol keys have no SQL column`))
    }
    if (isRedactedBranch(prop.type)) {
      return Result.fail(
        unsupportedError(
          `${context}: Schema.Redacted field "${Path.format([...prefix, prop.name])}" cannot be lowered to SQL`,
        ),
      )
    }
    const at = [...prefix, prop.name]
    const abs = absenceOf(prop.type)
    const propType = unwrapType(prop.type)
    if (
      !abs.mayBeAbsent &&
      SchemaAST.isObjects(propType) &&
      propType.indexSignatures.length === 0
    ) {
      const nested = collectStructColumns(propType, at, out, context)
      if (Result.isFailure(nested)) return nested
    } else {
      out.push({ target: at, ast: prop.type, nullable: abs.mayBeAbsent })
    }
  }
  return Result.succeed(undefined)
}

/** Extract the `Node` computing column `rest` from a `Rec.make` / `If` / `Match` transform. */
export const extractColumnNode = (
  node: Node.Node,
  rest: ReadonlyArray<string>,
  nullable: boolean,
): Result.Result<Node.Node, string> => {
  const [head, ...tail] = rest
  if (head === undefined) return Result.succeed(node)
  return Node.$match(node, {
    Lit: ({ value }) => {
      if (Node.isRefusal(value)) return Result.succeed(node)
      if (value !== null && typeof value === 'object' && Object.hasOwn(value, head)) {
        const next = (value as Readonly<Record<string, unknown>>)[head]
        return extractColumnNode(Node.Lit({ value: next ?? null }), tail, nullable)
      }
      return nullable
        ? Result.succeed(Node.Lit({ value: null }))
        : Result.fail(`missing required field "${head}" in literal record`)
    },
    Call: call =>
      Option.match(recordFields(call), {
        onNone: () =>
          Result.fail(
            'SQL migration transform must construct a record via Rec.make or Migration.carry',
          ),
        onSome: fields => {
          const entry = fields.find(([name]) => name === head)
          if (entry === undefined) {
            return nullable
              ? Result.succeed(Node.Lit({ value: null }))
              : Result.fail(`missing required field "${head}" in record construction`)
          }
          return extractColumnNode(entry[1], tail, nullable)
        },
      }),
    If: ({ cond, then, otherwise }) =>
      Result.map(
        Result.all([
          extractColumnNode(then, rest, nullable),
          extractColumnNode(otherwise, rest, nullable),
        ]),
        ([t, e]) => Node.If({ cond, then: t, otherwise: e }),
      ),
    Match: ({ on, cases, otherwise }) =>
      Result.map(
        Result.all([
          Result.all(
            cases.map(([label, arm]) =>
              Result.map(
                extractColumnNode(arm, rest, nullable),
                lowered => [label, lowered] as const,
              ),
            ),
          ),
          Option.match(otherwise, {
            onNone: () => Result.succeed(Option.none<Node.Node>()),
            onSome: arm => Result.map(extractColumnNode(arm, rest, nullable), Option.some),
          }),
        ]),
        ([arms, other]) => Node.Match({ on, cases: arms, otherwise: other }),
      ),
    Path: () =>
      Result.fail(`cannot extract field "${head}" from whole-record path in SQL migration`),
    Rows: () => Result.fail('cannot lower Rows expression as a whole record in SQL migration'),
    Opaque: () => Result.fail('cannot lower an opaque expression to SQL'),
  })
}

/** Verify `node` constructs no record fields outside `allowed`. */
export const checkNoExtraRecordFields = (
  node: Node.Node,
  allowed: ReadonlyArray<ReadonlyArray<string>>,
  prefix: ReadonlyArray<string> = [],
): Result.Result<void, string> =>
  Node.$match(node, {
    Lit: () => Result.succeed(undefined),
    Path: () => Result.succeed(undefined),
    Rows: () => Result.succeed(undefined),
    Opaque: () => Result.succeed(undefined),
    Call: call =>
      Option.match(recordFields(call), {
        onNone: () => Result.succeed(undefined),
        onSome: fields => {
          for (const [name, fieldNode] of fields) {
            const sub = allowed.filter(col => col[0] === name).map(col => col.slice(1))
            if (sub.length === 0) {
              return Result.fail(
                `record field "${Path.format([...prefix, name])}" is not in target Schema`,
              )
            }
            if (sub.some(rest => rest.length > 0)) {
              const nested = checkNoExtraRecordFields(fieldNode, sub, [...prefix, name])
              if (Result.isFailure(nested)) return nested
            }
          }
          return Result.succeed(undefined)
        },
      }),
    If: ({ then, otherwise }) =>
      Result.flatMap(checkNoExtraRecordFields(then, allowed, prefix), () =>
        checkNoExtraRecordFields(otherwise, allowed, prefix),
      ),
    Match: ({ cases, otherwise }) => {
      for (const [, arm] of cases) {
        const checked = checkNoExtraRecordFields(arm, allowed, prefix)
        if (Result.isFailure(checked)) return checked
      }
      return Option.match(otherwise, {
        onNone: () => Result.succeed(undefined),
        onSome: arm => checkNoExtraRecordFields(arm, allowed, prefix),
      })
    },
  })

/** Substitute target-Schema paths in `ruleNode` with the lowered `transform` column expressions. */
export const substituteToRule = (
  ruleNode: Node.Node,
  colByKey: ReadonlyMap<string, LoweredColumn>,
): Result.Result<Node.Node, string> => {
  let missing: string | undefined
  const replaced = Node.mapPaths(ruleNode, path => {
    if (path.bound !== undefined) return path
    const found = colByKey.get(JSON.stringify(path.segments))
    if (found === undefined) {
      missing ??= Path.format(path.segments)
      return path
    }
    return found.expr
  })
  return missing === undefined
    ? Result.succeed(replaced)
    : Result.fail(`rule reads "${missing}" which has no lowered target column`)
}

/** Lower a Schema kind check (`isInt`, `isFinite`, `noNul`) directly against `valueSql`. */
export const kindCheckSql = (
  checkId: string,
  valueSql: Sql,
  dialect: SqlDialect,
): Option.Option<ReadonlyArray<Sql>> => {
  const kind = checkKindOfId(checkId)
  if (Option.isNone(kind)) return Option.none()
  switch (kind.value) {
    case 'int':
      return Option.some([q`((${valueSql}) IS NULL OR ${safeInteger(q`(${valueSql})`)})`])
    case 'finite':
      return Option.some([
        q`((${valueSql}) IS NULL OR ((${valueSql}) BETWEEN -${LARGEST} AND ${LARGEST}))`,
      ])
    case 'noNul':
      return Option.some(
        dialect === 'sqlite' ? [q`((${valueSql}) IS NULL OR instr(${valueSql}, char(0)) = 0)`] : [],
      )
    case 'ascii':
    case 'trimmed':
    case 'wellFormed':
      return Option.none()
  }
}

/** Non-null checks for every required non-redacted column of `fromRebuilt`. */
export const fromNonNullChecks = (
  fromRebuilt: Schema.Top,
  context: string,
): Result.Result<ReadonlyArray<Sql>, LowerUnsupportedError> => {
  const cols: Array<TargetColumn> = []
  const ast = unwrapType(fromRebuilt.ast)
  if (!SchemaAST.isObjects(ast) || ast.indexSignatures.length > 0) {
    return Result.succeed([])
  }
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    if (isRedactedBranch(prop.type)) continue
    const abs = absenceOf(prop.type)
    const propType = unwrapType(prop.type)
    if (
      !abs.mayBeAbsent &&
      SchemaAST.isObjects(propType) &&
      propType.indexSignatures.length === 0
    ) {
      const nested = collectStructColumns(propType, [prop.name], cols, context)
      if (Result.isFailure(nested)) return Result.fail(nested.failure)
    } else {
      cols.push({ target: [prop.name], ast: prop.type, nullable: abs.mayBeAbsent })
    }
  }
  return Result.succeed(
    cols.filter(c => !c.nullable).map(c => q`(${columnPiece(c.target)} IS NOT NULL)`),
  )
}
