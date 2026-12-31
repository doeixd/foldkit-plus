/** `pnpm mutate packages/metakit/test/unsaid-any.mutations.ts`. */
const table = 'packages/metakit/test/stored-parts.test.ts'
const own = 'packages/metakit/test/unsaid-any.test.ts'
const mutation = (
  name: string,
  tests: ReadonlyArray<string>,
  file: string,
  find: string,
  replace: string,
) => ({ name, edits: [{ file: `../src/${file}.ts`, find, replace }], tests })

export default [
  mutation(
    'a result stores none for a null that says neither absence',
    [table, own],
    'collapsedAbsence',
    "undeclaredTwoWays(ast) === undefined ? held : { ...held, absentWrite: 'unsaid' }",
    'held',
  ),
  mutation(
    'no place that does not declare it is known to hold nothing in two ways',
    [table],
    'collapsedAbsence',
    'mayHold(absence.inner).noValue',
    'false',
  ),
  mutation(
    'a value read alike and held apart is made again',
    [table],
    'ops/passedOn',
    'if (alike && movesAsHeld(inOption(from), place)) return',
    'if (alike) return',
  ),
  mutation(
    'a form no one said passes a value on is taken to',
    [table, own],
    'ops/passedOn',
    "return op.returns === 'operand' ? read(args) : Option.none()",
    'return Option.none()',
  ),
  mutation(
    'a count of rows is taken for a value made again of them',
    [own],
    'ops/passedOn',
    "        case 'max':\n          return Option.none()",
    "        case 'max':\n          return read([source])",
  ),
  mutation(
    'what is left of a term says a value it cannot',
    [table, own],
    'ops/residualize',
    '        losesHeld(current)\n',
    '        false\n',
  ),
  mutation(
    'what is left of a term keeps every read of such a place',
    [own],
    'unheld',
    '  return holds(value)\n}',
    '  return true\n}',
  ),
  mutation(
    'what an operation answers is read before it is stored',
    [table, own],
    'ops/foreignCall',
    'return asHeld ? readBy(op.result.ast, result) : read',
    'return read',
  ),
  mutation(
    'what an operation is given is read where another place held it',
    [table],
    'openedFor',
    "Option.getOrElse(storedOf(value, ast), () =>\n        givenTo(value, Option.some(ast), undefined, 'reader'),\n      )",
    'Option.getOrElse(storedOf(value, ast), () => openedWhole(value))',
  ),
  mutation(
    'an operation is given a key its Schema does not declare, of a part of a record a term made',
    [own],
    'termValue',
    'givenTo(part, field, own?.value, destination)',
    'givenTo(part, field, own?.value)',
  ),
  mutation(
    'a whole row is written of one that may hold nothing in two ways',
    [table],
    'machineEachSubstitute',
    'lostMadeAgain(property.type, val)',
    'Option.none<string>()',
  ),
]
