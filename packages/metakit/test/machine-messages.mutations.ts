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
    'a posted body carrying a supplied field is silently accepted',
    '../src/machineMessages.ts',
    'supplied: Schema.optionalKey(forbidSupplied),',
    '',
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
    'if (known !== undefined) return known as Messages<ClientTransitions<Transitions>>',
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
