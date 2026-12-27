/** Each thing a guide from outside could hold that the one check of it would let through. */
const tests = ['packages/metakit/test/artifact-guide.test.ts']
const guide = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/artifactGuide.ts', find, replace }],
  tests,
})

export default [
  guide('a union may be its own alternative', "!isAt(here, 'Choice')", 'true'),
  guide('an Option may lead to an Option', "!isAt(entry['inner'], 'Option')", 'true'),
  guide(
    'a union may lead through an Option to a union',
    "isAt(ref, 'Option') ? at(ref)['inner'] : ref",
    'ref',
  ),
  guide('any pattern is taken', "KEY_PATTERN.test(rule['source'])", 'true'),
  guide('a pattern may have any number of wild parts', '<= WILDS', '<= Infinity'),
  guide('a pattern may carry flags', "rule['flags'] === ''", "typeof rule['flags'] === 'string'"),
  guide(
    'a reference may lead outside the guide',
    'Object.hasOwn(guide, ref) && ref < guide.length',
    'true',
  ),
  guide('a guide may be of any length', 'guide.length > ENTRIES', 'guide.length > Infinity'),
  guide('a field may be named twice', 'new Set(names).size === names.length', 'names.length >= 0'),
  guide('an entry may hold more than it says', 'keys.includes(key)', 'true'),
  guide('a refusal may be marked by any value', "entry['loses'] === true", 'true'),
  guide('a guide may stand at a scalar', "root['_tag'] !== 'Scalar'", 'true'),
  {
    name: 'a decoder builds the call without asking',
    edits: [
      {
        file: '../src/artifactWire.ts',
        find: "!Node.isForeign(op) && op.id === 'value.as' ? placeProblem(args[1]) : undefined",
        replace: 'undefined',
      },
    ],
    tests,
  },
  {
    name: 'the encoder writes what no decoder takes',
    edits: [
      {
        file: '../src/artifactEncode.ts',
        find: 'return wrong === undefined\n',
        replace: 'return wrong !== null\n',
      },
    ],
    tests,
  },
  {
    name: 'an operand that is no guide is followed as one',
    edits: [{ file: '../src/placeGuided.ts', find: 'isArray(place.guide) &&', replace: '' }],
    tests,
  },
]
