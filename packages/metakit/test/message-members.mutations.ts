/**
 * One transition's Message member and the Schema of its emitted records.
 * `pnpm mutate packages/metakit/test/message-members.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/message-members.test.ts'],
})

export default [
  edit(
    'a record Schema is built per call',
    '../src/machineRecords.ts',
    'if (known !== undefined) return known',
    'void known',
  ),
  edit(
    'an expression with no result Schema is let through as unknown',
    '../src/machineRecords.ts',
    'Option.map(resultSchema(node, reads), schema =>',
    'Option.map(Option.orElse(resultSchema(node, reads), () => Option.some<Schema.Top>(Schema.Unknown)), schema =>',
  ),
  edit(
    'a computed field is a string',
    '../src/machineRecords.ts',
    'number: Schema.Number,',
    'number: Schema.String,',
  ),
  edit(
    'an operation of nullable operands has no null result',
    '../src/machineRecords.ts',
    'const orNull = (schema: Schema.Top, nullable: boolean): Schema.Top =>\n  nullable && !acceptsNull(schema)',
    'const orNull = (schema: Schema.Top, nullable: boolean): Schema.Top =>\n  false && nullable && !acceptsNull(schema)',
  ),
  edit(
    'the Messages of a machine are built per call',
    '../src/machineMessages.ts',
    'if (known !== undefined) return known as Messages<ClientTransitions<Transitions>>',
    'void known',
  ),
]
