/**
 * Static `SqlSlotKind` derivation, `SqlParamSlot` / `SqlTemplate` codecs,
 * value-specialization checks, and runtime `bindSlots` for
 * `@doeixd/metakit/sql/stored`.
 */
import { Match, Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf, normalizeRead, readSegments } from './build.js'
import { guardOf } from './fnGuard.js'
import * as Node from './node.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Path from './path.js'
import { isInteger } from './schemaAdmits.js'
import type { Sql, SqlDialect } from './sqlLowering.js'
import { rawValuePiece, unheld, unsupported, type ParameterCast } from './sqlPieces.js'
import { bound } from './sqlRender.js'
import { asParam, type SqlFragment, type SqlParam } from './sqlText.js'

/** Static SQL representation kind derived solely from Schema / Path AST. */
export type SqlSlotKind =
  | 'int'
  | 'float'
  | 'text'
  | 'boolean'
  | 'int[]'
  | 'float[]'
  | 'text[]'
  | 'boolean[]'

/** Scalar-only subset of `SqlSlotKind` (used by `WhereId` and array elements). */
export type SqlScalarSlotKind = Exclude<SqlSlotKind, `${string}[]`>

/** One parameter position in a `SqlTemplate`, in placeholder order. */
export type SqlParamSlot =
  | { readonly _tag: 'Input'; readonly path: ReadonlyArray<string>; readonly kind: SqlSlotKind }
  | { readonly _tag: 'Supplied'; readonly path: ReadonlyArray<string>; readonly kind: SqlSlotKind }
  | { readonly _tag: 'Env'; readonly path: ReadonlyArray<string>; readonly kind: SqlSlotKind }
  | { readonly _tag: 'WhereId'; readonly field: string; readonly kind: SqlScalarSlotKind }
  | { readonly _tag: 'Literal'; readonly value: SqlParam }

/** A parameterized SQL statement kept in `EvidenceStore`, independent of any instance values. */
export interface SqlTemplate<D extends SqlDialect = SqlDialect> {
  readonly dialect: D
  readonly text: string
  readonly slots: ReadonlyArray<SqlParamSlot>
}

type DynamicSlot = Exclude<SqlParamSlot, { readonly _tag: 'Literal' }>

const SqlScalarKindSchema = Schema.Literals(['int', 'float', 'text', 'boolean'])
const SqlSlotKindSchema = Schema.Literals([
  'int',
  'float',
  'text',
  'boolean',
  'int[]',
  'float[]',
  'text[]',
  'boolean[]',
])
const SqlLiteralParamSchema = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Array(Schema.NullOr(Schema.Union([Schema.String, Schema.Number, Schema.Boolean]))),
])
const SqlParamSlotSchema = Schema.Union([
  Schema.TaggedStruct('Input', { path: Schema.Array(Schema.String), kind: SqlSlotKindSchema }),
  Schema.TaggedStruct('Supplied', { path: Schema.Array(Schema.String), kind: SqlSlotKindSchema }),
  Schema.TaggedStruct('Env', { path: Schema.Array(Schema.String), kind: SqlSlotKindSchema }),
  Schema.TaggedStruct('WhereId', { field: Schema.String, kind: SqlScalarKindSchema }),
  Schema.TaggedStruct('Literal', { value: SqlLiteralParamSchema }),
])

/** Codec for storing and hashing `SqlTemplate` entries inside `EvidenceStore`. */
export const SqlTemplateSchema = Schema.Struct({
  dialect: Schema.Literals(['postgres', 'sqlite']),
  text: Schema.String,
  slots: Schema.Array(SqlParamSlotSchema),
})

const SLOT_BRAND = Symbol('@doeixd/metakit/sql/slot')

interface SlotValue {
  readonly [SLOT_BRAND]: true
  readonly slot: DynamicSlot
}

export const isSlotValue = (value: unknown): value is SlotValue =>
  typeof value === 'object' && value !== null && SLOT_BRAND in value

export const isArrayKind = (kind: SqlSlotKind): kind is `${SqlScalarSlotKind}[]` =>
  kind.endsWith('[]')

export const slotPiece = (slot: DynamicSlot): Sql => {
  const value: SlotValue = { [SLOT_BRAND]: true, slot }
  const needsCast = slot.kind !== 'text' && slot.kind !== 'text[]'
  return rawValuePiece(value, needsCast ? 'operand' : undefined)
}

const pgTypeForSlotKind = (kind: SqlSlotKind): string => {
  switch (kind) {
    case 'int':
      return 'bigint'
    case 'float':
      return 'double precision'
    case 'text':
      return 'text'
    case 'boolean':
      return 'boolean'
    case 'int[]':
      return 'bigint[]'
    case 'float[]':
      return 'double precision[]'
    case 'text[]':
      return 'text[]'
    case 'boolean[]':
      return 'boolean[]'
  }
}

export const renderSlotPlaceholder = (
  kind: SqlSlotKind,
  cast: ParameterCast | undefined,
  dialect: SqlDialect,
  index: number,
): string => {
  if (dialect === 'sqlite') {
    if (isArrayKind(kind)) return 'json(?)'
    return kind === 'int' && cast !== undefined ? 'CAST(? AS INTEGER)' : '?'
  }
  const placeholder = `$${index}`
  return cast === undefined ? placeholder : `${placeholder}::${pgTypeForSlotKind(kind)}`
}

const scalarOfLiteral = (
  value: unknown,
  label: string,
): Result.Result<SqlScalarSlotKind, string> => {
  if (typeof value === 'string') return Result.succeed('text')
  if (typeof value === 'boolean') return Result.succeed('boolean')
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) {
      return Result.fail(`${label}: literal number ${value} is outside safe SQL range`)
    }
    return Result.succeed(Number.isInteger(value) ? 'int' : 'float')
  }
  return Result.fail(`${label}: literal of type ${typeof value} cannot be a SQL parameter slot`)
}

const scalarKindOfMember = (
  member: SchemaAST.AST,
  label: string,
): Result.Result<SqlScalarSlotKind, string> => {
  if (SchemaAST.isString(member) || SchemaAST.isTemplateLiteral(member)) {
    return Result.succeed('text')
  }
  if (SchemaAST.isBoolean(member)) return Result.succeed('boolean')
  if (SchemaAST.isNumber(member)) {
    return isInteger(member)
      ? Result.succeed('int')
      : Result.fail(
          `${label}: Schema.Number without Schema.Int is ambiguous between integer and floating-point SQL representations`,
        )
  }
  if (SchemaAST.isLiteral(member)) return scalarOfLiteral(member.literal, label)
  if (SchemaAST.isEnum(member)) {
    if (member.enums.length === 0) return Result.fail(`${label}: empty enum has no SQL slot kind`)
    const kinds = new Set<SqlScalarSlotKind>()
    for (const [, value] of member.enums) {
      const each = scalarOfLiteral(value, label)
      if (Result.isFailure(each)) return each
      kinds.add(each.success)
    }
    if (kinds.size !== 1) {
      return Result.fail(`${label}: enum mixes distinct SQL slot kinds (${[...kinds].join(', ')})`)
    }
    return Result.succeed([...kinds][0]!)
  }
  return Result.fail(`${label}: Schema cannot be parameterized as a SQL scalar slot`)
}

const scalarKindOfAst = (
  ast: SchemaAST.AST,
  label: string,
): Result.Result<SqlScalarSlotKind, string> => {
  const { declaresAbsence, present: members } = absenceOf(ast)
  if (declaresAbsence) {
    return Result.fail(
      `${label}: nullable, optional, or Option slot cannot be parameterized in SQL`,
    )
  }
  if (members.length === 0) {
    return Result.fail(`${label}: empty Schema cannot be parameterized in SQL`)
  }
  const kinds = new Set<SqlScalarSlotKind>()
  for (const member of members) {
    const each = scalarKindOfMember(member, label)
    if (Result.isFailure(each)) return each
    kinds.add(each.success)
  }
  if (kinds.size !== 1) {
    return Result.fail(`${label}: union mixes distinct SQL slot kinds (${[...kinds].join(', ')})`)
  }
  return Result.succeed([...kinds][0]!)
}

/** Derive a monomorphic non-null `SqlSlotKind` statically from `ast`, refusing nullable or ambiguous Schemas. */
export const slotKindOfAst = (
  ast: SchemaAST.AST,
  label: string,
): Result.Result<SqlSlotKind, LowerUnsupportedError> => {
  const { declaresAbsence, present: members } = absenceOf(ast)
  if (declaresAbsence) {
    return unsupported(
      `${label}: nullable, optional, or Option slot cannot be parameterized in SQL`,
    )
  }
  if (members.length === 0) {
    return unsupported(`${label}: empty Schema cannot be parameterized in SQL`)
  }
  const kinds = new Set<SqlSlotKind>()
  for (const member of members) {
    if (SchemaAST.isArrays(member)) {
      const elements = [...member.elements, ...member.rest]
      if (elements.length === 0) {
        return unsupported(`${label}: empty tuple has no static SQL array element kind`)
      }
      const elementKinds = new Set<SqlScalarSlotKind>()
      for (const element of elements) {
        const each = scalarKindOfAst(element, `${label}[]`)
        if (Result.isFailure(each)) return unsupported(each.failure)
        elementKinds.add(each.success)
      }
      if (elementKinds.size !== 1) {
        return unsupported(
          `${label}: array mixes distinct SQL element kinds (${[...elementKinds].join(', ')})`,
        )
      }
      kinds.add(`${[...elementKinds][0]!}[]`)
    } else {
      const each = scalarKindOfMember(member, label)
      if (Result.isFailure(each)) return unsupported(each.failure)
      kinds.add(each.success)
    }
  }
  if (kinds.size !== 1) {
    return unsupported(`${label}: union mixes distinct SQL slot kinds (${[...kinds].join(', ')})`)
  }
  return Result.succeed([...kinds][0]!)
}

export const resolveInputAst = (
  root: SchemaAST.AST,
  path: ReadonlyArray<string>,
  label: string,
): Result.Result<SchemaAST.AST, LowerUnsupportedError> => {
  let current: SchemaAST.AST = root
  for (const segment of path) {
    const { declaresAbsence, present: members } = absenceOf(current)
    if (declaresAbsence || members.length === 0) {
      return unsupported(`${label}: parent path may be absent and cannot be parameterized in SQL`)
    }
    const next = new Set<SchemaAST.AST>()
    for (const member of members) {
      if (!SchemaAST.isObjects(member)) {
        return unsupported(`${label}: non-struct parent cannot be traversed for a SQL slot`)
      }
      const field = member.propertySignatures.find(sig => sig.name === segment)
      if (field === undefined) {
        return unsupported(`${label}: field "${segment}" is not declared on every variant`)
      }
      next.add(field.type)
    }
    if (next.size !== 1) {
      return unsupported(`${label}: field "${segment}" has distinct Schemas across variants`)
    }
    current = [...next][0]!
  }
  return Result.succeed(current)
}

const containsParamPath = (node: Node.Node, isParam: (read: Node.PathNode) => boolean): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Opaque: () => false,
    Path: read => read.bound === undefined && isParam(read),
    Call: ({ args }) => args.some(arg => containsParamPath(arg, isParam)),
    If: ({ cond, then, otherwise }) =>
      containsParamPath(cond, isParam) ||
      containsParamPath(then, isParam) ||
      containsParamPath(otherwise, isParam),
    Match: ({ on, cases, otherwise }) =>
      containsParamPath(on, isParam) ||
      cases.some(([, arm]) => containsParamPath(arm, isParam)) ||
      Option.exists(otherwise, arm => containsParamPath(arm, isParam)),
    Rows: ({ where, value }) =>
      Option.exists(where, w => containsParamPath(w, isParam)) ||
      Option.exists(value, v => containsParamPath(v, isParam)),
  })

export const checkNoValueSpecialization = (
  node: Node.Node,
  isParam: (read: Node.PathNode) => boolean,
): Result.Result<void, LowerUnsupportedError> =>
  Node.$match(node, {
    Lit: () => Result.succeed(undefined),
    Opaque: () => Result.succeed(undefined),
    Path: () => Result.succeed(undefined),
    Call: ({ args }) => {
      for (const arg of args) {
        const checked = checkNoValueSpecialization(arg, isParam)
        if (Result.isFailure(checked)) return checked
      }
      return Result.succeed(undefined)
    },
    If: ({ cond, then, otherwise }) =>
      Result.flatMap(checkNoValueSpecialization(cond, isParam), () =>
        Result.flatMap(checkNoValueSpecialization(then, isParam), () =>
          checkNoValueSpecialization(otherwise, isParam),
        ),
      ),
    Match: matchNode => {
      if (Option.isNone(guardOf(matchNode)) && containsParamPath(matchNode.on, isParam)) {
        return unsupported(
          'value-specialized Match on parameterized input/env path cannot be lowered to a static SQL template; use Sql.toUpdate or Sql.toWhere instead',
          matchNode,
        )
      }
      const onChecked = checkNoValueSpecialization(matchNode.on, isParam)
      if (Result.isFailure(onChecked)) return onChecked
      for (const [, arm] of matchNode.cases) {
        const armChecked = checkNoValueSpecialization(arm, isParam)
        if (Result.isFailure(armChecked)) return armChecked
      }
      return Option.match(matchNode.otherwise, {
        onNone: () => Result.succeed(undefined),
        onSome: arm => checkNoValueSpecialization(arm, isParam),
      })
    },
    Rows: ({ where, value }) =>
      Result.flatMap(
        Option.match(where, {
          onNone: () => Result.succeed(undefined),
          onSome: w => checkNoValueSpecialization(w, isParam),
        }),
        () =>
          Option.match(value, {
            onNone: () => Result.succeed(undefined),
            onSome: v => checkNoValueSpecialization(v, isParam),
          }),
      ),
  })

/** Collect the sorted, deduplicated list of `env` path strings referenced outside `rowPrefix`. */
export const collectEnvSlotPaths = (
  node: Node.Node,
  rowPrefix: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const found = new Set<string>()
  const visit = (current: Node.Node): void => {
    Node.$match(current, {
      Lit: () => {},
      Opaque: () => {},
      Path: read => {
        if (read.bound === undefined && !Path.isPrefix(rowPrefix, read.segments)) {
          found.add(Path.format(read.segments))
        }
      },
      Call: ({ args }) => {
        for (const arg of args) visit(arg)
      },
      If: ({ cond, then, otherwise }) => {
        visit(cond)
        visit(then)
        visit(otherwise)
      },
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        for (const [, arm] of cases) visit(arm)
        if (Option.isSome(otherwise)) visit(otherwise.value)
      },
      Rows: ({ where, value }) => {
        if (Option.isSome(where)) visit(where.value)
        if (Option.isSome(value)) visit(value.value)
      },
    })
  }
  visit(node)
  return [...found].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

const checkScalarBound = (
  value: unknown,
  kind: SqlScalarSlotKind,
  label: string,
): Result.Result<string | number | boolean, LowerUnsupportedError> => {
  if (value === null || value === undefined) {
    return unsupported(`${label}: null or undefined cannot be bound to non-null SQL slot (${kind})`)
  }
  const normalized = normalizeRead(value)
  const why = unheld(normalized)
  if (Option.isSome(why)) return unsupported(`${label}: ${why.value}`)
  switch (kind) {
    case 'int':
      return typeof normalized === 'number' && Number.isInteger(normalized)
        ? Result.succeed(normalized)
        : unsupported(`${label}: expected safe integer for SQL slot, got ${String(normalized)}`)
    case 'float':
      return typeof normalized === 'number'
        ? Result.succeed(normalized)
        : unsupported(`${label}: expected finite number for SQL slot, got ${String(normalized)}`)
    case 'text':
      return typeof normalized === 'string'
        ? Result.succeed(normalized)
        : unsupported(`${label}: expected string for SQL slot, got ${typeof normalized}`)
    case 'boolean':
      return typeof normalized === 'boolean'
        ? Result.succeed(normalized)
        : unsupported(`${label}: expected boolean for SQL slot, got ${typeof normalized}`)
  }
}

const bindSlotValue = <D extends SqlDialect>(
  raw: unknown,
  kind: SqlSlotKind,
  dialect: D,
  label: string,
): Result.Result<SqlParam<D>, LowerUnsupportedError> => {
  if (isArrayKind(kind)) {
    if (!Array.isArray(raw)) {
      return unsupported(`${label}: expected array for SQL slot (${kind}), got ${typeof raw}`)
    }
    // cast: `kind` ends with `'[]'`, so stripping the suffix yields `SqlScalarSlotKind`.
    const elementKind = kind.slice(0, -2) as SqlScalarSlotKind
    const elements: Array<string | number | boolean> = []
    for (const item of raw) {
      const checked = checkScalarBound(item, elementKind, `${label}[]`)
      if (Result.isFailure(checked)) return Result.fail(checked.failure)
      elements.push(checked.success)
    }
    // cast: `bound` produces a `SqlParam<D>` for every checked array.
    return Result.succeed(asParam(bound(elements, dialect)) as SqlParam<D>)
  }
  return Result.map(
    checkScalarBound(raw, kind, label),
    // cast: `bound` produces a `SqlParam<D>` for every checked scalar.
    checked => asParam(bound(checked, dialect)) as SqlParam<D>,
  )
}

/**
 * Bind runtime values (`input`, `supplied`, `env`, `whereIdValue`) into `template.slots`,
 * enforcing prototype-safe `readSegments`, `-0 -> 0` normalization, `unheld()`
 * checks on every value, and dialect-specific `bound()`.
 */
export const bindSlots = <D extends SqlDialect>(
  template: SqlTemplate<D>,
  bindings: {
    readonly input?: unknown
    readonly supplied?: unknown
    readonly env?: Readonly<Record<string, unknown>> | undefined
    readonly whereIdValue?: unknown
  },
): Result.Result<SqlFragment<D>, LowerUnsupportedError> => {
  const params: Array<SqlParam<D>> = []
  for (const slot of template.slots) {
    const boundParam: Result.Result<SqlParam<D>, LowerUnsupportedError> = Match.valueTags(slot, {
      // cast: `Literal.value` was encoded by `templateRenderer` for `template.dialect`.
      Literal: ({ value }) => Result.succeed(asParam(value) as SqlParam<D>),
      Input: ({ path, kind }) =>
        bindSlotValue(
          readSegments(bindings.input, path),
          kind,
          template.dialect,
          Path.format(['input', ...path]),
        ),
      Supplied: ({ path, kind }) =>
        bindSlotValue(
          readSegments(bindings.supplied, path),
          kind,
          template.dialect,
          Path.format(['supplied', ...path]),
        ),
      Env: ({ path, kind }) =>
        bindSlotValue(readSegments(bindings.env, path), kind, template.dialect, Path.format(path)),
      WhereId: ({ field, kind }) =>
        bindSlotValue(bindings.whereIdValue, kind, template.dialect, `whereId "${field}"`),
    })
    if (Result.isFailure(boundParam)) return Result.fail(boundParam.failure)
    params.push(boundParam.success)
  }
  return Result.succeed({ text: template.text, params })
}
