/** `pnpm mutate packages/metakit/test/logical-union.mutations.ts`. */
const tests = ['packages/metakit/test/logical-union.test.ts']

const each = (name: string, find: string, replace: string) => ({
  name: `logical union: ${name}`,
  edits: [{ file: './support/logicalOracle.ts', find, replace }],
  tests,
})

export default [
  each(
    'the admitting member erases every supplemental field',
    'const members = alternatives.map(member => member.place)',
    'const members = admitted.map(member => member.place)',
  ),
  each(
    'an inner union projects before the outer union',
    'const alternatives = place.members.flatMap(alternativesOf)',
    'const alternatives = place.members',
  ),
  each(
    'a tag permits borrowing fields from an excluded variant',
    'if (tagged(members))',
    'if (false)',
  ),
  each(
    'the last supplemental reading wins a disagreement',
    'fields.has(name) && !oracleEqual(fields.get(name), part.value)',
    'false',
  ),
  each(
    'a member that declares everything goes before no other',
    'const admitted = declaring.length > 0 ? declaring : taking',
    'const admitted = taking',
  ),
  each(
    'the first member that takes the value reads it',
    'const admitted = declaring.length > 0 ? declaring : taking',
    'const admitted = taking.slice(0, 1)',
  ),
  each(
    'a dictionary may hold a set',
    'member => member.admits(stored) && mayHold(stored, member.place),\n      )',
    'member => member.admits(stored),\n      )',
  ),
  each(
    'a key is looked for at the top alone',
    'return held === undefined || declaresAll(held, field.place)',
    'return true',
  ),
  each(
    "a list's rows are not looked into",
    'return logicalListOf(stored)?.every(item => declaresAll(item, place.element)) ?? false',
    'return logicalListOf(stored) !== undefined',
  ),
  each(
    'Unknown declares what it holds',
    "return typeof stored !== 'object' || stored === null\n    case 'union'",
    "return true\n    case 'union'",
  ),
  {
    name: 'logical union: a field that may be left out is read as one that holds its value',
    edits: [
      {
        file: './support/drawnPlaces.ts',
        find: 'optional ? orNull(a.read) : a.read',
        replace: 'a.read',
      },
    ],
    tests,
  },
]
