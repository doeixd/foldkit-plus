/**
 * A machine's Messages as one Schema, and an intent's Message checked by
 * the arm's own input Schema.
 * `pnpm mutate packages/metakit/test/machine-messages.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/machine-messages.test.ts'],
})

export default [
  edit(
    'an arm that declares supplied values drops them from its Message',
    '../src/machineMessages.ts',
    "Schema.TaggedStruct(tag, { input: inputOf(tag, arm, 'Machine.messages'), supplied }),",
    "inputMessageOf(tag, arm, 'Machine.messages'),",
  ),
  edit(
    'an arm with no supplied values asks for an empty supplied field',
    '../src/machineMessages.ts',
    'schema.ast.propertySignatures.length > 0',
    'schema.ast.propertySignatures.length >= 0',
  ),
  edit(
    'an arm with no input Schema takes any input',
    '../src/machineMessages.ts',
    'Option.getOrThrowWith(',
    'Option.getOrElse(() => Schema.Unknown)(',
  ),
  edit(
    'the Schema is built again on every call',
    '../src/machineMessages.ts',
    'if (known !== undefined) return known as Messages<Transitions>',
    '',
  ),
  edit(
    "an intent builds its Message where it is made, so a loaded arm's intent throws before can",
    '../src/can.ts',
    'let Message: ReturnType<typeof inputMessageOf> | undefined',
    "let Message: ReturnType<typeof inputMessageOf> | undefined = inputMessageOf(arm.name, transition, 'Machine.intent')",
  ),
  edit(
    "an intent's Message is not checked",
    '../src/can.ts',
    'return Message.make({ input }) as',
    'return ({ _tag: arm.name, input }) as',
  ),
]
