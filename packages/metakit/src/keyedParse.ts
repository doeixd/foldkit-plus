/**
 * What a declaration of a keyed list (`Arr.keyed`) runs as it parses one, here
 * beside the list (`keyedList.ts`) so a step's parse runs only code that calls
 * the built-ins MetaKit captured at load: `fromRows` the list of decoded rows,
 * or the issue of a key two hold; `parse` a value the declaration meets, given
 * its rows' parse.
 */
import { Effect, Option, type SchemaAST, SchemaIssue } from 'effect'
import type { StructuredKey } from './keySelection.js'
import { isKeyed, type Keyed, keyedFromRows } from './keyedList.js'
import { isRefusal } from './nodeOps.js'
import { every } from './platform.js'

export const keyedParsing = <Row>(key: string, structured: StructuredKey | undefined) => {
  const fromRows = (rows: ReadonlyArray<Row>): Effect.Effect<Keyed<Row>, SchemaIssue.Issue> => {
    const made = keyedFromRows<Row, string>({ keyField: key, structured, whole: true }, rows)
    return isRefusal(made)
      ? Effect.fail(new SchemaIssue.InvalidValue({ message: made.detail }, rows))
      : Effect.succeed(made)
  }
  const parse =
    (
      decodeRows: (
        rows: ReadonlyArray<unknown>,
        options: SchemaAST.ParseOptions,
      ) => Effect.Effect<ReadonlyArray<Row>, SchemaIssue.Issue>,
    ) =>
    (
      input: unknown,
      ast: SchemaAST.Declaration,
      options: SchemaAST.ParseOptions,
    ): Effect.Effect<Keyed<Row>, SchemaIssue.Issue> => {
      if (
        !isKeyed(input) ||
        !input.whole ||
        input.keyField !== key ||
        !input.structured !== !structured
      ) {
        return Effect.fail(new SchemaIssue.InvalidType(ast, Option.some(input), options))
      }
      const held = input.toArray() // frozen method
      return Effect.flatMapEager(decodeRows(held, options), decoded =>
        every(decoded, (each, index) => each === held[index])
          ? // cast: the declaration's rows are `Row`s, which the decoded values have checked
            Effect.succeed(input as Keyed<Row>)
          : fromRows(decoded),
      )
    }
  return { fromRows, parse }
}
