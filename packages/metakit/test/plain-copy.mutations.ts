const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/copyWalk.ts', find, replace }],
  tests: ['packages/metakit/test/plain-copy.test.ts'],
})

export default [
  mutation('take a hidden property', '|| descriptor.enumerable !== true', ''),
  mutation('ignore a list’s extra key', 'if (layout.extra !== undefined)', 'if (false)'),
  mutation('allow an array subclass', 'return proto === arrayProto', 'return true'),
  mutation(
    'accept inherited fields',
    'const unowned = side.inherited(guide, out)',
    'const unowned = undefined',
  ),
  mutation(
    'leave copied arrays mutable',
    'freeze(out)\n  mark(out, deep)',
    'if (!isArray(out)) freeze(out)\n  mark(out, deep)',
  ),
]
