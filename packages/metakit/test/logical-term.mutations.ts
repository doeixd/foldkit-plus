/** Mutations of what says that a computed value reads back as itself (`logicalTerm.ts`), and of the prover that asks it. */
const change = (name: string, file: string, find: string, replace: string, test: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})

export default [
  change(
    'a set operation is taken to give what its operands do',
    'logicalTerm.ts',
    ' || SCALAR_LISTS.has(op.id)) return true',
    ') return true',
    'builder-claims',
  ),
  change(
    'a record that stores an Option is taken to read back as itself',
    'logicalTerm.ts',
    '!fields.some((_, index) => storesOption(node, index)) && pass(...fields)',
    'pass(...fields)',
    'logical-term',
  ),
  change(
    'the rows a fold gives are not asked about',
    'logicalTerm.ts',
    'pass(over.list, ...Option.toArray(value)',
    'pass(...Option.toArray(value)',
    'logical-term',
  ),
  change(
    'a literal is taken to be of the domain',
    'logicalTerm.ts',
    "Object.is(toLogicalValue(value, 'a literal'), value)",
    'value !== undefined',
    'logical-term',
  ),
  change(
    'an operand is not asked about',
    'logicalTerm.ts',
    "if (op.id !== 'rec.make') return pass(...args)",
    "if (op.id !== 'rec.make') return true",
    'logical-term',
  ),
  change(
    'the elements of a computed list are known by a Schema alone',
    'abstract/replacedReads.ts',
    "? 'logical'\n              : []",
    '? []\n              : []',
    'builder-claims',
  ),
  change(
    'a computed value is known by its kind alone',
    'prove/fn.ts',
    'givesLogical(node, path => {',
    "node._tag !== 'Call' && givesLogical(node, path => {",
    'builder-claims',
  ),
  change(
    'a read of the parameters is taken to be of the domain',
    'prove/fn.ts',
    'return place !== undefined && keptLogically(place.declared)',
    'return true',
    'replaced-read',
  ),
]
