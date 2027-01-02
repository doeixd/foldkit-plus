/**
 * How a flattened row tells that a struct holds no value: it keeps no column
 * for the struct itself, only its fields' columns, so a field that is never
 * null where the struct holds a value stands in for it.
 */
import { Option, Result, SchemaAST } from 'effect'
import { absenceOf, mayHold } from './build.js'
import * as Node from './node.js'
import { membersDroppingChecks } from './absenceShape.js'
import * as Path from './path.js'
import type { LowerUnsupportedError } from './passes/error.js'
import { placeAstOf, resolveRawSegments } from './schemaAt.js'
import { unsupported } from './sqlPieces.js'
import { taggedUnion } from './variantWrite.js'

export const mayHoldNoValue = (ast: SchemaAST.AST): boolean => mayHold(ast).noValue

/** A Schema of one of the kinds whose values no column stores as NULL. */
const holdsAValue = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isString(ast) ||
  SchemaAST.isNumber(ast) ||
  SchemaAST.isBoolean(ast) ||
  SchemaAST.isBigInt(ast) ||
  SchemaAST.isLiteral(ast) ||
  SchemaAST.isTemplateLiteral(ast) ||
  SchemaAST.isEnum(ast) ||
  SchemaAST.isArrays(ast) ||
  SchemaAST.isObjects(ast)

/**
 * Whether a field's column is null only where its struct holds no value: it
 * holds one on every row, and each of its members is a kind whose column says
 * so. A declaration's codec may write a value of it as NULL, so its column
 * stands for no struct.
 */
export const witnesses = (ast: SchemaAST.AST): boolean =>
  !mayHoldNoValue(ast) && absenceOf(ast).present.every(holdsAValue)

/** The fields of the one struct `ast` is, beside null and absence. */
export const fieldsOf = (
  ast: SchemaAST.AST,
): Option.Option<ReadonlyArray<SchemaAST.PropertySignature>> => {
  const members = membersDroppingChecks(ast)
  const [only] = members
  return members.length === 1 && only !== undefined && SchemaAST.isObjects(only)
    ? Option.some(only.propertySignatures)
    : Option.none()
}

/**
 * A column of the struct at `at` that holds a value wherever the struct does:
 * a flattened row keeps no column for the struct itself, so a null struct is
 * told by such a field being null.
 */
export const presence = (
  ast: SchemaAST.AST,
  at: ReadonlyArray<string>,
): Option.Option<ReadonlyArray<string>> => {
  const fields = fieldsOf(ast)
  if (Option.isNone(fields)) {
    return Option.map(taggedUnion(membersDroppingChecks(ast)), ({ tag }) => [...at, tag])
  }
  for (const field of fields.value) {
    if (typeof field.name !== 'string' || !witnesses(field.type)) continue
    const segments = [...at, field.name]
    if (
      Option.isNone(fieldsOf(field.type)) &&
      !membersDroppingChecks(field.type).some(SchemaAST.isObjects)
    ) {
      return Option.some(segments)
    }
    const inner = presence(field.type, segments)
    if (Option.isSome(inner)) return inner
  }
  return Option.none()
}

/**
 * The columns a flattened row keeps under the struct `fields` at `at`: `all`
 * of them, and `witnesses`, those null only where the struct holds no value.
 * A union of structs under it keeps columns of its own, which `all` leaves out.
 */
export const columnsUnder = (
  fields: ReadonlyArray<SchemaAST.PropertySignature>,
  at: ReadonlyArray<string>,
): {
  readonly all: ReadonlyArray<ReadonlyArray<string>>
  readonly witnesses: ReadonlyArray<ReadonlyArray<string>>
} => {
  const all: Array<ReadonlyArray<string>> = []
  const witnessing: Array<ReadonlyArray<string>> = []
  for (const field of fields) {
    if (typeof field.name !== 'string') continue
    const segments = [...at, field.name]
    const inner = fieldsOf(field.type)
    if (Option.isSome(inner)) {
      const under = columnsUnder(inner.value, segments)
      all.push(...under.all)
      if (witnesses(field.type)) witnessing.push(...under.witnesses)
    } else if (!membersDroppingChecks(field.type).some(SchemaAST.isObjects)) {
      all.push(segments)
      if (witnesses(field.type)) witnessing.push(segments)
    }
  }
  return { all, witnesses: witnessing }
}

/** A Schema of the rows a statement is asked of, and the place in the row it describes. */
export interface RowSchema {
  readonly at: ReadonlyArray<string>
  readonly ast: SchemaAST.AST
}

/**
 * The columns a flattened row declares: one for each place that may hold a
 * value which is not a struct, under each struct a place may hold. A struct
 * met again inside itself is not entered.
 */
interface RowColumns {
  readonly all: ReadonlyArray<ReadonlyArray<string>>
  /** The Schemas of the column at `segments`: one of each variant that has the field. */
  readonly of: (segments: ReadonlyArray<string>) => ReadonlyArray<SchemaAST.AST>
  /** Whether the place at `segments` is a column, why it has none, or none where the Schema does not describe it. */
  readonly at: (segments: ReadonlyArray<string>) => Option.Option<Result.Result<void, string>>
  /** The first place a struct holds itself at, whose columns have no end. */
  readonly endless: Option.Option<string>
}

const rowColumns = new WeakMap<SchemaAST.AST, RowColumns>() // state: each row Schema's columns, derived once

const columnsOfRow = (row: SchemaAST.AST): RowColumns => {
  const known = rowColumns.get(row)
  if (known !== undefined) return known
  const all: Array<ReadonlyArray<string>> = []
  const own = new Map<string, Array<SchemaAST.AST>>()
  const structs = new Set<string>()
  const recursive = new Set<string>()
  const open = new Set<string>()
  const walk = (
    ast: SchemaAST.AST,
    at: ReadonlyArray<string>,
    above: ReadonlyArray<SchemaAST.AST>,
  ): void => {
    const key = Path.format(at)
    const members = membersDroppingChecks(ast).map(Path.readerAst)
    if (members.length === 0 || !members.every(SchemaAST.isObjects)) {
      const known = own.get(key)
      if (known === undefined) {
        own.set(key, [ast])
        if (at.length > 0) all.push(at)
      } else known.push(ast)
    }
    for (const member of members) {
      if (!SchemaAST.isObjects(member)) continue
      structs.add(key)
      if (above.includes(member)) {
        recursive.add(key)
        continue
      }
      if (member.indexSignatures.length > 0) open.add(key)
      for (const { name, type } of member.propertySignatures) {
        if (typeof name !== 'symbol') walk(type, [...at, String(name)], [...above, member])
      }
    }
  }
  walk(row, [], [])
  const none = (why: string) => Option.some(Result.fail(why))
  const column = Option.some(Result.void)
  const place: RowColumns['at'] = segments => {
    const key = Path.format(segments)
    if (own.has(key)) return column
    if (structs.has(key)) {
      return none(
        `"${key}" is a struct: a flattened table has a column for each of its fields and none for the struct`,
      )
    }
    for (let length = segments.length - 1; length >= 0; length--) {
      const above = Path.format(segments.slice(0, length))
      if (recursive.has(above)) {
        return none(
          `"${key}" is inside a struct that holds itself, which has no fixed set of columns`,
        )
      }
      if (open.has(above)) {
        return none(
          `"${key}" is a key of an open record: a flattened table has a column for each declared field and none for such a key`,
        )
      }
      if (own.has(above) || structs.has(above)) break
    }
    return Option.none()
  }
  const columns: RowColumns = {
    all,
    of: segments => own.get(Path.format(segments)) ?? [],
    at: place,
    endless: Option.fromUndefinedOr([...recursive][0]),
  }
  rowColumns.set(row, columns)
  return columns
}

/** Refuses a table for a Schema with a struct inside itself, whose columns have no end. */
export const finiteColumns = (row: SchemaAST.AST): Result.Result<void, LowerUnsupportedError> =>
  Option.match(columnsOfRow(row).endless, {
    onNone: () => Result.void,
    onSome: at =>
      unsupported(
        `"${at}" is a struct inside itself, and a flattened table has a fixed set of columns`,
      ),
  })

type OnePath = (column: string, path: string) => Result.Result<void, LowerUnsupportedError>

/**
 * Checks a column against the Schemas of the rows before it is read or
 * written. A place the Schema gives no column is refused, and so is any column
 * of a table where two places come to one name: a statement would take one
 * field for the other, whichever of them it names. `nameOf` is the name a
 * place is stored under, none where the table has no such column, and
 * `onePath` holds each name to one path. The names are worked out at the
 * first column asked for. Gives the Schemas the rows declare the place with.
 */
export const columnOfRows = (
  rows: ReadonlyArray<RowSchema>,
  nameOf: (segments: ReadonlyArray<string>) => Option.Option<string>,
  onePath: () => OnePath,
): ((
  segments: ReadonlyArray<string>,
  name: string,
) => Result.Result<ReadonlyArray<SchemaAST.AST>, LowerUnsupportedError>) => {
  const described = rows.map(({ at, ast }) => {
    const { all, at: place, of } = columnsOfRow(ast)
    let names: OnePath | undefined
    let clash: Result.Result<void, LowerUnsupportedError> = Result.void
    return {
      place: (segments: ReadonlyArray<string>) =>
        Path.isPrefix(at, segments) ? place(segments.slice(at.length)) : Option.none(),
      of: (segments: ReadonlyArray<string>) =>
        Path.isPrefix(at, segments) ? of(segments.slice(at.length)) : [],
      named: (segments: ReadonlyArray<string>, name: string) => {
        if (names === undefined) {
          names = onePath()
          for (const column of all) {
            const place = [...at, ...column]
            const given = nameOf(place)
            if (Option.isSome(given) && Result.isSuccess(clash)) {
              clash = names(given.value, Path.format(place))
            }
          }
        }
        return Result.isFailure(clash) ? clash : names(name, Path.format(segments))
      },
    }
  })
  return (segments, name) => {
    // Two Schemas may each describe a part of one row: a place is a column where either says it is.
    const said = described.flatMap(row => Option.toArray(row.place(segments)))
    const [first] = said
    if (first !== undefined && Result.isFailure(first) && !said.some(Result.isSuccess)) {
      return unsupported(first.failure)
    }
    for (const row of described) {
      const named = row.named(segments, name)
      if (Result.isFailure(named)) return Result.fail(named.failure)
    }
    return Result.succeed(described.flatMap(row => row.of(segments)))
  }
}

/** The Schemas that `node`'s reads of the row under `rowPrefix` were built from. */
export const rowsOfTerm = (
  node: Node.Node,
  rowPrefix: ReadonlyArray<string>,
): ReadonlyArray<RowSchema> => {
  const rows: Array<RowSchema> = []
  const roots = new Set<SchemaAST.AST>()
  const visited = new Set<Node.Node>()
  const visit = (term: Node.Node): void => {
    if (visited.has(term)) return
    visited.add(term)
    if (!Node.$is('Path')(term)) {
      for (const part of Node.partsOf(term)) visit(part)
      return
    }
    const { root } = term
    if (root === undefined || roots.has(root.ast) || !Path.isPrefix(rowPrefix, term.segments)) {
      return
    }
    roots.add(root.ast)
    if (Path.isPrefix(rowPrefix, root.at)) {
      rows.push({ at: root.at.slice(rowPrefix.length), ast: root.ast })
      return
    }
    const row = resolveRawSegments(root.ast, rowPrefix.slice(root.at.length))
    if (Option.isSome(row)) rows.push({ at: [], ast: row.value })
  }
  visit(node)
  return rows
}

/** The rows a step writes, described whole by its state's Schema, where it has one. */
export const rowsOfSchema = (
  schema: Option.Option<{ readonly ast: SchemaAST.AST }>,
): ReadonlyArray<RowSchema> => (Option.isNone(schema) ? [] : [{ at: [], ast: schema.value.ast }])

/**
 * What `isNull` reads of `node`: a struct's presence column where `node` reads
 * a struct, since the row has no column of the struct; `node` itself otherwise.
 */
export const nullTestOf = (node: Node.Node): Result.Result<Node.Node, LowerUnsupportedError> => {
  if (!Node.$is('Path')(node)) return Result.succeed(node)
  const place = placeAstOf(node)
  if (Option.isNone(place)) {
    return unsupported(
      `whether "${Path.format(node.segments)}" holds no value: its path carries no Schema, and a struct has no column of its own; read it by a path made from the Schema`,
      node,
    )
  }
  const ast = place.value
  if (Option.isNone(fieldsOf(ast)) && !membersDroppingChecks(ast).some(SchemaAST.isObjects)) {
    return Result.succeed(node)
  }
  return Option.match(presence(ast, node.segments), {
    onNone: () =>
      unsupported(
        `whether "${Path.format(node.segments)}" holds no value: no field under it says when it holds no value`,
        node,
      ),
    onSome: segments =>
      Result.succeed(
        Node.Path({
          segments,
          ast: Option.none(),
          ...(node.bound === undefined ? {} : { bound: node.bound }),
        }),
      ),
  })
}
