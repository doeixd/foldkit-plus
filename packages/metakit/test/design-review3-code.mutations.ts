/**
 * Mutations for the third design review's H1 (the compiled path follows row 164's wire rule, row 180's
 * 'internal' origin and multi-edge answer validation) and H4 (one writer per part accepts row 179's
 * initial `Machine.each` rows on state entry and refuses appends of rows not in their start state).
 *
 * `pnpm mutate packages/metakit/test/design-review3-code.mutations.ts`.
 */
const tests = ['packages/metakit/test/design-review3-code.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  // The compiled and the interpreted machine read a message through one reader (`dispatched`).
  edit(
    'a machine step accepts a message carrying supplied',
    '../src/loweredStep.ts',
    "if ('supplied' in message) return no({ _tag: 'Supplied' })",
    "if (false) return no({ _tag: 'Supplied' })",
  ),
  edit(
    'a machine step reads host supplied from an inherited property',
    '../src/loweredStep.ts',
    "ownData(options, 'supplied')",
    "('supplied' in options ? (options as Record<string, unknown>).supplied : undefined)",
  ),
  edit(
    'a machine step finds an arm through the prototype chain',
    '../src/loweredStep.ts',
    '!hasOwn(table, tag)',
    '!(tag in table)',
  ),
  edit(
    'Compile.machineClient keeps answer and internal arms',
    '../src/compileLower.ts',
    '!clientOnly || isClientArm(transition)',
    'true',
  ),
  edit(
    'dispatchClient steps answer and internal arms',
    '../src/machineRun.ts',
    'arm => !clientOnly || isClientArm(arm)',
    '() => true',
  ),
  edit(
    'Machine.messages keeps internal and answer arms',
    '../src/machineMessages.ts',
    'isClientArm(arm))',
    'true)',
  ),
  edit(
    'one writer lets an append of a row outside the start state through',
    '../src/machineMake.ts',
    'if (place.each && !appendsValidRows(write.value.node, place)) return true',
    '',
  ),
  edit(
    'one writer lets any entry write initialize an each list',
    '../src/machineMake.ts',
    "allowsAncestor(write.value.node, [], place, stateAst, 'entry')",
    'true',
  ),
  edit(
    'a multi-argument append of a row outside the start state is accepted',
    '../src/machineMake.ts',
    'if (args.length === 2) return isValidStartRowNode(args[1]!, place)',
    'if (args.length === 2) return true',
  ),
  edit(
    'a multi-edge answer needs only one edge to leave the state',
    '../src/machineMakeStates.ts',
    'edges.some(edge => edge.from.includes(entry.state))',
    'edges.every(edge => edge.from.includes(entry.state))',
  ),
  edit(
    'an answer arm may leave a state that does not declare it',
    '../src/machineMakeStates.ts',
    'if (!declaredStates.includes(source.name)) {',
    'if (false) {',
  ),
]
