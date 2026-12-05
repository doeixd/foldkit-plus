/** The derived update against the hand-written one: `pnpm mutate examples/todo-app/test/replay.mutations.ts` */
const tests = ['examples/todo-app/test/replay.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'the derived update runs emitted records in reverse order',
    '../../../packages/surface/src/declaredCore.ts',
    '    for (const emittedRecord of emitted) {\n      // The table is looked up by name, and a name it lacks is reported below.',
    '    for (const emittedRecord of [...emitted].reverse()) {\n      // The table is looked up by name, and a name it lacks is reported below.',
  ),
  edit(
    'the derived update returns a new Model for a step that changes nothing',
    '../../../packages/surface/src/declaredCore.ts',
    '    const [next, emitted] = updateMachine(machine, model, machineMessage, readerOptions)\n    if (emitted.length === 0) return { model: next }',
    '    const [next, emitted] = updateMachine(machine, model, machineMessage, readerOptions)\n    if (emitted.length === 0) return { model: { ...next } }',
  ),
  edit(
    'a requested todo’s fact loses the request it answers',
    '../src/app.ts',
    "...(typeof requestId === 'string' ? { requestId } : {}),",
    '...{},',
  ),
  edit(
    'a new todo’s fact is not given the id it was supplied',
    '../src/app.ts',
    '      Message.SubmittedTodo({\n        id,',
    "      Message.SubmittedTodo({\n        id: 'minted',",
  ),
]
