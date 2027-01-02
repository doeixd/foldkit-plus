/**
 * The leaves that read a value again by a Schema, or tell what a read of it fits: a set's members in
 * a choice, a term put where a declared read was, a row found on a page, a decoded receiver and a Schema a write names.
 *
 * Run: `pnpm mutate packages/metakit/test/read-leaves.mutations.ts`
 */
const one = (
  name: string,
  file: string,
  find: string,
  replace: string,
  ...tests: ReadonlyArray<string>
) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: tests.map(test => `packages/metakit/test/${test}.test.ts`),
})

export default [
  one(
    'a member is not told by what a HashSet holds',
    'effectValue.ts',
    ': isEffectHashSet(value, shape)\n      ? hashSetItems(value, shape)\n      : undefined\n\n/** An AST',
    ': undefined\n\n/** An AST',
    'place-guide-data',
  ),
  one(
    'a term put in a place is taken to give its fields',
    'enter.ts',
    'readTextOf(declared) === SCALARS ||\n    Option.exists(',
    'readTextOf(declared) === SCALARS ||\n    !Option.exists(',
    'made-as-read',
  ),
  one(
    'a list a term adds to is taken to give its fields',
    'enter.ts',
    "case 'set.intersect':",
    "case 'set.intersect':\n        case 'arr.append':",
    'composed-fields',
  ),
  one(
    'a row a page finds is opened where its Schema declares no Option',
    'compileGiven.ts',
    'tupleBody(bound, ast.value)(row)',
    'Node.Path({ segments: [], ast, bound })',
    'found-on-page',
  ),
  one(
    'a found row chooses a member after opening its Option',
    'compileGiven.ts',
    'guideAt(scope, held, node)',
    'guideAt(scope, mine, node)',
    'found-on-page',
  ),
  one(
    'moving a found record leaves its outer Option in place',
    'compileGiven.ts',
    'asItIs && held !== mine',
    'false',
    'found-on-page',
  ),
  one(
    'a tuple scan never advances after its first test',
    'compileRows.ts',
    "J.assign(cursor, J.binary('+', index, J.value(1)))",
    'J.assign(cursor, J.value(0))',
    'found-on-page',
  ),
  one(
    'a row in the tail is read by the repeating place',
    'compileRows.ts',
    "J.binary('<=', after, J.value(tail))",
    "J.binary('<', after, J.value(tail))",
    'found-on-page',
  ),
  one(
    'a converted read is not known to fit its Schema',
    'logicalSchema.ts',
    'ast : Option.filter(ast, each => alike(each, () => false))',
    'ast : Option.none()',
    'artifact-round-trip',
  ),
  one(
    'a converted read of a record that declares fields is taken for its own',
    'logicalSchema.ts',
    'const answer = alike(ast, declaresFields)',
    'const answer = alike(ast, () => false)',
    'logical-schema',
  ),
  one(
    'a Schema a write names is frozen as plain data',
    'transitionRecorded.ts',
    'if (isEffectAst(value) || frozenWhole.has(value)) return value',
    'if (frozenWhole.has(value)) return value',
    'written-annotation',
  ),
  one(
    'an absence no Schema of the place can tell apart is written',
    'mayHold.ts',
    "absentWrite === 'refused' || absentWrite === 'unsaid') return 'refused'",
    "absentWrite === 'refused') return 'refused'",
    'absence',
  ),
]
