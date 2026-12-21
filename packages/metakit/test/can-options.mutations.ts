const can = '../src/can.ts'
const tests = ['packages/metakit/test/can-options.test.ts']

const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: can, find, replace }],
  tests,
})

export default [
  edit(
    'Transition.can drops the rewrite policy',
    'judgeNode(transition.when.node, partial, checked.foreign, checked.rewritePolicy)',
    'judgeNode(transition.when.node, partial, checked.foreign)',
  ),
  edit(
    'Machine.intent drops reader options',
    'can: partial => canWith(transition, partial, checked),',
    'can: partial => canWith(transition, partial, checkReaderOptions(undefined)),',
  ),
  edit(
    'Machine.affordances drops reader options',
    'Verdict.match(canWith(transition, partial, checked), {',
    'Verdict.match(canWith(transition, partial, checkReaderOptions(undefined)), {',
  ),
]
