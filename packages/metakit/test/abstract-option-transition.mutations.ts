const tests = ['packages/metakit/test/abstract-option-transition.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/abstract/' + file + '.ts', find, replace }],
  tests,
})

export default [
  edit(
    'a transition meeting its goals is always called vacuous',
    'stepCheck',
    'return done(overall)\n}',
    "return done(Verdict.isTrue(overall) ? provedVacuously('zone') : overall)\n}",
  ),
  edit(
    'replay looks for a bare Some value',
    'replay',
    'forms.none ? values.map(Option.some) : values',
    'values',
  ),
  edit(
    'replay tries null for Option.none',
    'replay',
    'if (forms.none) choices.push(Option.none())',
    'if (forms.none) choices.push(null)',
  ),
  {
    ...edit(
      'a dropped assumption loses its obligation',
      'stepCheck',
      'Option.some(first),',
      'Option.none(),',
    ),
    tests: ['packages/metakit/test/k19-dropped-assumption.test.ts'],
  },
  edit(
    'a dropped assumption prevents replay of a refutation',
    'stepCheck',
    'if (Verdict.isFalse(overall) && Verdict.isUnknown(verdict)) breakingBranches.push(state)',
    '',
  ),
  edit(
    'a replay candidate masks a Schema gap',
    'stepCheck',
    'gap === undefined ? breakingBranches : []',
    'breakingBranches',
  ),
]
