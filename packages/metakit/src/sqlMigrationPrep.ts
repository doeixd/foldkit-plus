/**
 * Struct-column extraction, record-field validation, and `toSchema` rule
 * substitution helpers for `sqlMigration.ts`.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { mayHold } from './build.js'
import * as Node from './node.js'
import { recordFields } from './ops/rec.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Path from './path.js'
import { isRedactedBranch } from './redactedFlow.js'
import { withValues } from './replaceReads.js'
import { givesRecord } from './sqlHeldRecord.js'
import type { Sql } from './sqlLowering.js'
import { columnPiece, q, unsupportedError } from './sqlPieces.js'
import { isNotNull } from './sqlNull.js'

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
const unwrapType = (ast: SchemaAST.AST): SchemaAST.AST => {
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
  /** The place of each struct entered, none of which may be null. */
  structs: Array<ReadonlyArray<string>> = [],
): Result.Result<void, LowerUnsupportedError> => {
  structs.push(prefix)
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
    const nullable = mayHold(prop.type).noValue
    const propType = unwrapType(prop.type)
    if (!nullable && SchemaAST.isObjects(propType) && propType.indexSignatures.length === 0) {
      const nested = collectStructColumns(propType, at, out, context, structs)
      if (Result.isFailure(nested)) return nested
    } else {
      out.push({ target: at, ast: prop.type, nullable })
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

/**
 * The conditions under which `transform` gives a record at each of `structs`.
 * A struct with a column that is never null needs none: that column says it is
 * there. Of the others the row cannot tell a null from a record of nulls.
 */
export const structsGiven = (
  transform: Node.Node,
  structs: ReadonlyArray<ReadonlyArray<string>>,
  columns: ReadonlyArray<TargetColumn>,
): Result.Result<ReadonlyArray<Node.Node>, string> => {
  const conditions: Array<Node.Node> = []
  for (const at of structs) {
    if (columns.some(col => !col.nullable && Path.isPrefix(at, col.target))) continue
    const given = Option.flatMap(
      Result.getSuccess(extractColumnNode(transform, at, false)),
      givesRecord,
    )
    if (Option.isNone(given)) {
      return Result.fail(
        `whether the transform gives a record at "${Path.format(at)}", whose columns may all be null`,
      )
    }
    if (!(Node.$is('Lit')(given.value) && given.value.value === true)) conditions.push(given.value)
  }
  return Result.succeed(conditions)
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
  const replaced = withValues(ruleNode, path => {
    const found = colByKey.get(JSON.stringify(path.segments))
    if (found === undefined) missing ??= Path.format(path.segments)
    return Option.map(Option.fromUndefinedOr(found), ({ expr }) => expr)
  })
  if (missing !== undefined)
    return Result.fail(`rule reads "${missing}" which has no lowered target column`)
  return replaced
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
    const nullable = mayHold(prop.type).noValue
    const propType = unwrapType(prop.type)
    if (!nullable && SchemaAST.isObjects(propType) && propType.indexSignatures.length === 0) {
      const nested = collectStructColumns(propType, [prop.name], cols, context)
      if (Result.isFailure(nested)) return Result.fail(nested.failure)
    } else {
      cols.push({ target: [prop.name], ast: prop.type, nullable })
    }
  }
  return Result.succeed(
    cols.filter(c => !c.nullable).map(c => q`(${isNotNull(columnPiece(c.target))})`),
  )
}
