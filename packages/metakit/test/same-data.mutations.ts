/** Mutations for `same-data.test.ts`: `pnpm mutate packages/metakit/test/same-data.mutations.ts`. */

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: [`packages/metakit/test/same-data.test.ts`],
})

export default [
  each(
    'a zero is the same whatever its sign',
    'sameData',
    'if (Object.is(a, b)) return true',
    'if (Object.is(a, b) || (a === 0 && b === 0)) return true',
  ),
  each(
    'a key the other lacks is passed over',
    'sameData',
    'Object.hasOwn(b, key) && same(',
    'same(',
  ),
  each(
    'a value of more keys is the same',
    'sameData',
    'keys.length === Reflect.ownKeys(b).length &&',
    '',
  ),
  each(
    'keys no list of keys shows are passed over',
    'sameData',
    'const keys = Reflect.ownKeys(a)',
    'const keys: Array<PropertyKey> = Object.keys(a as object)',
  ),
  each(
    'two values of no plain kind are compared by their keys',
    'sameData',
    '!(lists || (isPlainObject(a) && isPlainObject(b)))',
    '!(lists || (a instanceof Object && b instanceof Object) || (isPlainObject(a) && isPlainObject(b)))',
  ),
  each('a cycle is followed', 'sameData', 'depth > MAX_DEPTH || ', 'depth > MAX_DEPTH * 1e9 || '),
]
