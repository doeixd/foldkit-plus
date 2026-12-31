const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/stateCopyClass.ts', find, replace }],
  tests: ['packages/metakit/test/spec-class-snapshot.test.ts'],
})

export default [
  edit(
    'enumerate the caller’s class twice',
    'const own = shape.ownKeys(value)',
    'shape.ownKeys(value)\n  const own = shape.ownKeys(value)',
  ),
  edit(
    'trust a class its place does not declare',
    'if (form === undefined) return ancestor === undefined ? NOT_MINE : subclassOf(proto, ancestor)',
    'if (form === undefined) return value',
  ),
  edit(
    'rebuild the class from the live field instead of its copy',
    'put(input, key, part)',
    'put(input, key, descriptor.value)',
  ),
]
