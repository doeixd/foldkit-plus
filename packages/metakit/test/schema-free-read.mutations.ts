/** Each part of the one read with no Schema, taken away in turn. */
const tests = ['packages/metakit/test/schema-free-read.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'a storage position opens one Option only',
    'loweredOption.ts',
    '    held = heldIn(inner)\n  }',
    '    return heldIn(inner)\n  }',
  ),
  mutation(
    'a read with no Schema refuses a number that is not finite',
    'pathRead.ts',
    "toLogicalValue(value, 'path', { allowNonFinite: true, shape })",
    "toLogicalValue(value, 'path', { shape })",
  ),
  {
    ...mutation(
      'a partial read with no Schema gives text as it is held',
      'ops/partial.ts',
      'enterRead(value, path, reads)',
      'value',
    ),
    tests: ['packages/metakit/test/undeclared-parts.test.ts'],
  },
  mutation(
    'a row a fold gives is read as one of a declared list',
    'pathRead.ts',
    '{ forms: list.forms, ast: Option.none() }',
    "{ forms: { positions: [], terminal: 'declared' }, ast: Option.none() }",
  ),
  mutation(
    'a row a fold gives of a declared list is read with no Schema',
    'pathRead.ts',
    '? elementBy(list.ast.value, held, readShape(held, reads), position)',
    '? enterRead(held, undefined, reads)',
  ),
  mutation(
    'an opaque term under a place reads one Option down',
    'nodeText.ts',
    "readValue(heldAt(current, 'storage'))",
    'readHeld(current)',
  ),
]
