/**
 * The checks of a stored row's form that its Schema's rules do not state,
 * for `lowerCheckPartial` (`sqlStatements.ts`): what a `CHECK` must add so it
 * admits no row `Schema.is` refuses, or name as left out.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from './build.js'
import type * as Expr from './expr.js'
import type { Sql, SqlDialect } from './sqlLowering.js'
import { columnPiece, joined, q } from './sqlPieces.js'
import { isNotNull, isNull } from './sqlNull.js'
import { columnsUnder, fieldsOf } from './sqlPresence.js'

/** SQLite's `typeof` of a column holding a value of `ast`, as stored. */
const sqliteTypes = (ast: SchemaAST.AST): ReadonlyArray<string> =>
  SchemaAST.isNumber(ast) ? ['integer', 'real'] : SchemaAST.isString(ast) ? ['text'] : []

/**
 * A value stored in a form only its decode reads: a transformation of a
 * kind (`NumberFromString`), or a declaration of a leaf value (`BigDecimal`,
 * `DateTimeUtc`). A declaration over other Schemas (a set, a class) is held
 * as they are, and its parts are checked where they are read.
 */
const decodedOnRead = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isDeclaration(ast) ? ast.typeParameters.length === 0 : ast.encoding !== undefined

/**
 * A struct that may hold no value holds all of its columns null, or each of
 * its never-null fields not null: no `NOT NULL` can say "null only with its
 * struct". On SQLite, which types a column by nothing, a column of numbers
 * or of text holds that kind. A field stored in a form only its decode reads
 * is in `omitted`: SQL does not tell which stored values decode.
 */
export const storedFormRules = (
  root: SchemaAST.AST,
  dialect: SqlDialect,
): {
  readonly rules: ReadonlyArray<Sql>
  readonly omitted: ReadonlyArray<Expr.UnreadCheck>
} => {
  const rules: Array<Sql> = []
  const omitted: Array<Expr.UnreadCheck> = []
  const walk = (ast: SchemaAST.AST, at: ReadonlyArray<string>): void => {
    const info = absenceOf(ast)
    const fields = fieldsOf(ast)
    if (Option.isSome(fields)) {
      const { all, witnesses } = columnsUnder(fields.value, at)
      if (info.declaresAbsence && witnesses.length > 0 && all.length > 1) {
        const each = (columns: ReadonlyArray<ReadonlyArray<string>>, test: (column: Sql) => Sql) =>
          joined(
            columns.map(column => test(columnPiece(column))),
            ' AND ',
          )
        rules.push(q`((${each(all, isNull)}) OR (${each(witnesses, isNotNull)}))`)
      }
      for (const field of fields.value) {
        if (typeof field.name === 'string') walk(field.type, [...at, field.name])
      }
      return
    }
    if (at.length === 0) return
    if (info.present.some(decodedOnRead)) {
      omitted.push({
        at,
        id: Option.none(),
        describe: 'a value stored in a form only its decode reads',
      })
      return
    }
    if (dialect !== 'sqlite') return
    const types = info.present.map(sqliteTypes)
    if (types.length === 0 || types.some(each => each.length === 0)) return
    const listed = [...new Set(['null', ...types.flat()])].map(type => `'${type}'`).join(', ')
    rules.push(q`typeof(${columnPiece(at)}) IN (${listed})`)
  }
  walk(root, [])
  return { rules, omitted }
}
