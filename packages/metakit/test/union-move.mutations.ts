const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/union-move.test.ts'],
})

export default [
  mutation(
    'a complete set of keys suffices even if a field fails its check',
    'loweredMember',
    'member < 0 || !admits(cases[member]![0], value)',
    'member < 0',
  ),
  mutation(
    'a losing member never competes with a plain Option',
    'unopposed',
    'option && possible !== 1',
    'false',
  ),
  mutation(
    'a tie between full members goes to the last one',
    'unopposed',
    'if (full >= 0) return -1',
    '',
  ),
  mutation('an unowned row can bypass choice', 'unopposed', '!made.has(value) || ', ''),
  mutation(
    'the fast move keeps negative zero',
    'loweredPlaced',
    'asHeld(value, undefined)\n      )',
    'true\n      )',
  ),
]
