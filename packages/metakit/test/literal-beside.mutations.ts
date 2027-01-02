// Row 323: a literal beside a declared place, comparisons refused where they are built, and a record beside a term with no Schema.
const tests = ['packages/metakit/test/literal-beside.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  mutation(
    'a field of a row is asked of every alternative, whatever the tag beside it',
    'transitionElement',
    'const whole = placeOfFields(place, given)',
    'const whole = place',
  ),
  mutation(
    'a list whose alternative the state names is refused',
    'literalWhole',
    'completing(true, true, filledIn)(ast, literal)',
    'completing(true, false, filledIn)(ast, literal)',
  ),
  mutation(
    'a tag that contradicts an alternative does not rule it out',
    'placeParts',
    '!includes(literals, value)',
    'false',
  ),
  mutation(
    'a literal is left as written',
    'ops/beside',
    'return labelled(how.as(whole, filledIn), node.label)',
    'return node',
  ),
  mutation(
    'an arm of another kind is completed as this one',
    'ops/writtenBeside',
    'mayBe(ast, literal) ? completedBy(ast, literal, filledIn) : literal',
    'completedBy(ast, literal, filledIn)',
  ),
  mutation(
    'a choice claims the Schema of the one arm that has one',
    'ops/termAst',
    'return Option.isSome(structAstOf(ast)) && mayBe(ast, value)',
    'return Option.isSome(structAstOf(ast))',
  ),
  mutation(
    'a written literal does not ask the strict completion first',
    'literalWhole',
    'const whole = completedBy(ast, literal, filledIn)\n  return isRefusal(whole) ? completing(true, false, filledIn)(ast, literal) : whole',
    'return completing(true, false, filledIn)(ast, literal)',
  ),
  mutation(
    'a written literal is held to every key',
    'ops/writtenBeside',
    "unheld(value, undefined, 'literal'), at, { by, as: asGiven })",
    "unheld(value, undefined, 'literal'), at, { by: by && completedBy, as: asGiven })",
  ),
  mutation(
    'an item of a list made is left as written',
    'ops/arrMake',
    'madeBeside(positionOf(ast, items.length, index), item,',
    'madeBeside(positionOf(ast, 0, -1), item,',
  ),
  mutation(
    'sides that can never be equal are compared',
    'ops/compared',
    "Option.isSome(why) &&\n    why.value !== '' &&",
    "Option.isSome(why) &&\n    at === '' &&",
  ),
  mutation(
    'two lists of different elements are never equal',
    'ops/compared',
    'if (a.kind !== b.kind) return',
    "if (a.kind !== b.kind || a.kind === 'list') return",
  ),
  mutation(
    'a place that may hold nothing is not said to',
    'ops/shapes',
    "mayHold(ast).noValue ? [{ kind: 'null' }, ...shapes] : shapes",
    'shapes',
  ),
  mutation(
    'a term with no Schema is compared all the same',
    'ops/compared',
    'if (Option.isNone(term)) return',
    'if (Option.isSome(term) || Option.isNone(term)) return',
  ),
  mutation(
    'text in a literal keeps a lone surrogate',
    'nodeTree',
    "typeof value === 'string' ? wellFormed(value) : value",
    'value',
  ),
  mutation(
    'a field name in a literal keeps a lone surrogate',
    'literalValue',
    "typeof key === 'string' ? wellFormed(key) : key",
    'key',
  ),
]
