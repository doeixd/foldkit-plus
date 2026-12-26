const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/logical-guide.test.ts'],
})

export default [
  edit(
    'a plain Some record is opened wherever a guide reaches',
    'logicalWalk',
    'guide !== undefined && entryOf(guide)?.option !== undefined',
    'guide !== undefined',
  ),
  edit(
    'an undecided place is read as data',
    'logicalWalk',
    "plain !== undefined && guide?.at === 'undecided'",
    'false',
  ),
  edit(
    'what an Option holds is read with no guide',
    'logicalWalk',
    'guide === undefined ? undefined : insideOption(guide)',
    'undefined',
  ),
  edit(
    'a member of a set or a held list is read with no guide',
    'logicalWalk',
    'guide === undefined ? undefined : eachOf(guide)',
    'undefined',
  ),
  edit('every variant is read by the first', 'logicalGuide', 'matchesTag(one[0], tag)', 'true'),
  edit(
    'alternatives that disagree are settled by one of them',
    'passes/logicalGuide',
    'optionAmbiguity(members) !== undefined ||',
    '',
  ),
  edit(
    'a key only a pattern admits is read as one of every key',
    'passes/logicalGuide',
    "everyKey ? rest : 'undecided'",
    'rest',
  ),
  edit(
    'a printed read leaves its guide out',
    'compileSets',
    "hoist(scope.unit, 'g', J.value(given))",
    'J.value(undefined)',
  ),
  edit(
    'a checked read loses a conversion that changes its value',
    'compileSets',
    'leaf.every(ast => Option.isSome(resultOf(path.forms, Option.some(ast))))',
    'true',
  ),
  edit(
    'a page carries the walk for a read it changes nothing of',
    'compileSets',
    '!convertsNothing(scope, path, leaf)',
    'true',
  ),
  edit(
    'a value nothing checked is taken for one its Schema admits',
    'compileSets',
    'scope.checked &&\n  leaf.length > 0 &&',
    'leaf.length > 0 &&',
  ),
]
