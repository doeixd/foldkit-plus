const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/kept-copy-obligations.test.ts'],
})

export default [
  edit(
    'a kept field has the same schema across variants',
    'abstract/recordFits',
    '!areSame(source.raw, held)',
    'false',
  ),
  edit(
    'a required child always has a parent',
    'abstract/recordFits',
    'source.mayMiss || mayHold(source.raw).noValue',
    'mayHold(source.raw).noValue',
  ),
  edit(
    'the abstract checker assumes the old parent exists',
    'abstract/stepCheck',
    'acceptsNull || state.hasValue(path)',
    'true',
  ),
  edit(
    'the solver assumes the old parent exists',
    'prove/transition',
    '!mayMiss || acceptsNull ? lit(true) : conjoin(nonNullGoal(path, shape))',
    'lit(true)',
  ),
  edit(
    'only direct paths carry stored absence forms',
    'abstract/stepCheck',
    'if (source !== undefined && !takesAbsence(info.takes, source.absent)) {',
    'if (fields.has(pathKey(from)) && source !== undefined && !takesAbsence(info.takes, source.absent)) {',
  ),
]
