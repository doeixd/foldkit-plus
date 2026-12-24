/** What `effect-values.test.ts` catches. Run with `pnpm mutate packages/metakit/test/effect-values.mutations.ts`. */
const tests = ['packages/metakit/test/effect-values.test.ts']
const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    'a record that spells the key of an AST is one',
    'effectValue.ts',
    " &&\n  typeof found(protoOf(value), 'toString')?.value === 'function'",
    '',
  ),
  one(
    'anything with a text of its own is an AST',
    'effectValue.ts',
    "  descriptorOf(value, '~effect/Schema') !== undefined &&\n",
    '',
  ),
  one(
    'a key a value holds itself makes it one of the kind',
    'effectValue.ts',
    'byEffect(value) && found(protoOf(value), mark) !== undefined',
    "typeof value === 'object' && value !== null && found(value, mark) !== undefined",
  ),
  one(
    'an object under a parsed record is one of the kind',
    'effectValue.ts',
    'byEffect(value) && found(protoOf(value), mark) !== undefined',
    "typeof value === 'object' && value !== null && found(protoOf(value), mark) !== undefined",
  ),
  one(
    'data on Object.prototype is read as a key Effect gave',
    'effectValue.ts',
    ' && at !== objectProto',
    '',
  ),
  one(
    'an equality a value holds itself is run',
    'effectValue.ts',
    "found(protoOf(value), '~effect/Equal')",
    "found(value, '~effect/Equal')",
  ),
  one(
    'an instance of a class with an equality and a field of that name is a HashSet',
    'effectValue.ts',
    " &&\n  typeof found(protoOf(value), iterator, descriptorAt)?.value === 'function'",
    '',
  ),
  one(
    'an instance of a class with an equality and a field of that name is a Cause',
    'effectValue.ts',
    " &&\n  typeof found(protoOf(value), 'toJSON')?.value === 'function'",
    '',
  ),
  one(
    'any iterable value with an equality is a HashSet',
    'effectValue.ts',
    "  descriptorAt(value, '~effect/HashSet') !== undefined &&\n",
    '',
  ),
  one(
    'a record is handed to the equality of an instance',
    'storedSame.ts',
    'isPlainObject(x) === isPlainObject(y) && Equal.equals(x, y)',
    'Equal.equals(x, y)',
  ),
  one(
    'a module walks a prototype chain itself',
    'logicalDomain.ts',
    "  const toArray = heldBy(found(value, 'toArray', shape.descriptor))\n",
    "  let toArray: unknown\n  for (let at: object | null = value; at !== null; at = protoOf(at)) {\n    const own = descriptorOf(at, 'toArray')\n    if (own !== undefined) {\n      toArray = heldBy(own)\n      break\n    }\n  }\n",
  ),
  one(
    'a node written by hand is taken as a record',
    'schemaFreeze.ts',
    'held === PART ? claimsEffectAst(value) : isEffectAst(value)',
    'isEffectAst(value)',
  ),
  one(
    'whatever is no node of this copy claims to be one',
    'effectValue.ts',
    "value !== null && found(value, '~effect/Schema') !== undefined",
    'value !== null',
  ),
  one('a reader asks Effect', 'valueJson.ts', 'isEffectRedacted(', 'Redacted.isRedacted('),
]
