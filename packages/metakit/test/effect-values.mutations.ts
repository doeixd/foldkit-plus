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
    'equalMethod(value, proto, shape) !== undefined && found(proto, mark, shape) !== undefined',
    'found(value, mark, shape) !== undefined',
  ),
  one(
    'an object under a parsed record is one of the kind',
    'effectValue.ts',
    'equalMethod(value, proto, shape) !== undefined && found(proto, mark, shape) !== undefined',
    'found(proto, mark, shape) !== undefined',
  ),
  one(
    'a proxy can send the walk around the same prototype chain forever',
    'effectValue.ts',
    "    if (at === checkpoint) throw new TypeError('a cyclic prototype chain')\n",
    '',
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
    "found(proto, '~effect/Equal', shape)",
    "found(value, '~effect/Equal', shape)",
  ),
  one(
    'an instance of a class with an equality and a field of that name is a HashSet',
    'effectValue.ts',
    ` &&
    typeof found(under, iterator, shape)?.value === 'function'`,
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
    "  shape.descriptor(value, '~effect/HashSet') !== undefined &&\n",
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
    'logicalWalk.ts',
    "if (time && heldBy(found(value, '_tag', shape))",
    "let tag:unknown; for (let at: object | null = value; at !== null; at = Object.getPrototypeOf(at)) { const own = Object.getOwnPropertyDescriptor(at, '_tag'); if (own !== undefined) { tag=heldBy(own); break } }\n    if (time && tag",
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
    "isObject(value) && found(value, '~effect/Schema') !== undefined",
    'isObject(value)',
  ),
  {
    name: 'a reader asks Effect',
    edits: [
      {
        file: '../src/valueJson.ts',
        find: "import { Option } from 'effect'",
        replace: "import { Option, Redacted } from 'effect'",
      },
      { file: '../src/valueJson.ts', find: 'isEffectRedacted(', replace: 'Redacted.isRedacted(' },
    ],
    tests,
  },
]
