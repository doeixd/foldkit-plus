/** `pnpm mutate packages/metakit/test/passed-on-parts.mutations.ts`. */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/passed-on-parts.test.ts'],
})

export default [
  mutation(
    'a native carry accepts any storage at a supplemental field',
    'placeGuide',
    'takesHeld(SchemaAST.toType(field.raw), value)',
    'true',
  ),
  mutation(
    'a page carries a supplemental field without checking its form',
    'placeGuideRead',
    '(field === undefined || admits(field.check, value, shape)) && !unasked',
    '!unasked',
  ),
  mutation(
    'a matched Option can be observed without a plan to restore it',
    'transitionObserveDomain',
    'if (!planMayBeOption(plan)) return outside',
    '',
  ),
  {
    name: 'a page orders a set carried unchanged under Unknown',
    edits: [
      {
        file: '../src/loweredPlaced.ts',
        find: "let all = asItIs === 'alike' && made.has(value)",
        replace: "let all = asItIs === 'alike'",
      },
      {
        file: '../src/loweredPlaced.ts',
        find: 'if (all && asHeld(value, undefined)) return value',
        replace: 'if (all && asHeld(value, sets)) return value',
      },
    ],
    tests: ['packages/metakit/test/passed-on-parts.test.ts'],
  },
  mutation(
    'one part that is not as a term reads it has the whole value made of what is read',
    'placeGuide',
    'storedTextOf(from) === storedTextOf(inOption(to))',
    'storedTextOf(from) === storedTextOf(inOption(to)) && readGuideOf(from).guide.some(each => each.whole)',
  ),
  mutation(
    'the page is not told which places hold alike',
    'compileGiven',
    'movesAsHeld(mine, place)',
    'false',
  ),
  mutation(
    'a key a union member does not declare is stored with it',
    'placeReading',
    'withTextRead(stored, this.#shape, readNumber, this.#guide)',
    'withTextRead(stored, this.#shape, readNumber)',
  ),
  mutation(
    'a page stores a key a union member does not declare',
    'loweredPlaced',
    'withTextRead(value, reads?.shape, heldPlace(followed))',
    'withTextRead(value, reads?.shape)',
  ),
  mutation(
    'a member is not chosen where a part is kept',
    'heldPlace',
    'if (entry?.choose !== undefined) {',
    'if (false) {',
  ),
  mutation(
    'what an Option holds is kept with its undeclared keys',
    'heldPlace',
    'inside: () => heldPlace(insideOption(from))',
    'inside: () => heldPlace({ guide: from.guide, at: null })',
  ),
  mutation(
    'what a list holds is kept with its undeclared keys',
    'heldPlace',
    'child: (key, length) => heldPlace(childOf(from, key, length))',
    'child: () => heldPlace({ guide: from.guide, at: null })',
  ),
  mutation(
    'a zero below none is stored as it is held',
    'termText',
    'value === 0 ? 0 : value',
    'value',
  ),
  mutation(
    'the type of a class Schema is another class',
    'readText',
    "Object(ownValue(ast.annotations, '~constructor'))",
    'ast',
  ),
]
