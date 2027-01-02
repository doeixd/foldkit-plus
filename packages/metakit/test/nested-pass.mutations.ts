const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/passes/heldAsts.ts', find, replace }],
  tests: ['packages/metakit/test/nested-pass.test.ts'],
})

const condition = 'options[i] && members.some(member => absenceOf(member).isNestedOption)'
export default [
  mutation('an intermediate Option opens only once even when it holds another', condition, 'false'),
  mutation(
    'the first union arm alone decides whether a step crosses two Options',
    condition,
    'options[i] && absenceOf(members[0]!).isNestedOption',
  ),
  mutation(
    'a nested Option at the end of the path is declined too',
    '    options.push(members.some(member => Option.isSome(optionInner(member))))',
    '    options.push(members.some(member => Option.isSome(optionInner(member))))\n    if (i === segments.length && ' +
      condition +
      ") refuse('terminal nested Option')",
  ),
]
