import { Path } from '@doeixd/metakit'
import { Option, Predicate, Schema, SchemaAST } from 'effect'
import { fieldRead } from './expr/operand.js'
import type { OrderTerm } from './expr/order.js'
import { SchemaShape } from './shape.js'

/**
 * Whether values encoded by `ast` order the same everywhere: numbers and
 * booleans, never text. A null among them does too: where it goes is said on
 * every order term.
 */
const ordersIntrinsically = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNumber(ast) ||
  SchemaAST.isBoolean(ast) ||
  (SchemaAST.isLiteral(ast) && typeof ast.literal !== 'string') ||
  (SchemaAST.isUnion(ast) &&
    ast.types.every(member => SchemaAST.isNull(member) || ordersIntrinsically(member)))

const isDate = (ast: SchemaAST.AST): boolean => {
  if (!SchemaAST.isDeclaration(ast)) return false
  const represents: unknown = ast.annotations?.['representation']
  return Predicate.hasProperty(represents, 'id') && represents.id === 'effect/schema/Date'
}

/** What a field that is no text and does not order the same everywhere stores, as a message says it. */
const storedAs = (ast: SchemaAST.AST): Option.Option<string> => {
  const present = SchemaShape.present(ast)
  if (present.some(SchemaShape.isText)) return Option.none()
  if (present.some(SchemaAST.isBigInt)) return Option.some('a bigint')
  return Option.some(present.some(isDate) ? 'a Date' : 'neither text, a number nor a boolean')
}

/**
 * Why an order term cannot be answered the same by every reader: a field of
 * text that declares no collation, or one that stores a `Date` or a bigint.
 * SQLite compares text by its bytes, Postgres follows its database's locale
 * and JavaScript compares UTF-16 units, and no reader is held to how it
 * compares the others, so `Query.placement` and `evaluate` both refuse it.
 */
export const uncollatedText = (orderTerm: OrderTerm): Option.Option<string> =>
  Option.flatMap(fieldRead(Path.nodeOf(orderTerm.expr)), ({ field }) =>
    Option.isNone(orderTerm.collation) && !ordersIntrinsically(Schema.toEncoded(field.schema).ast)
      ? Option.some(
          `it orders by ${field.owner.name}.${field.key}, ${Option.match(
            storedAs(Schema.toEncoded(field.schema).ast),
            {
              onNone: () => 'text with no declared collation',
              onSome: stored =>
                `stored as ${stored}, which only the database orders; store it as a number to order by it here`,
            },
          )}`,
        )
      : Option.none<string>(),
  )
