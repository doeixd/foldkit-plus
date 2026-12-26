const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/converted-read.test.ts'],
})

export default [
  mutation(
    'a converted read is thought to give what the place holds',
    'logicalSchema',
    'opensOnce(ast) && unchanged(ast)',
    'opensOnce(ast)',
  ),
  mutation(
    'no read with no Schema is thought to give what the place holds',
    'logicalSchema',
    'opensOnce(ast) && unchanged(ast)',
    'false',
  ),
  mutation(
    'the checker takes a converted read for the declared one',
    'abstract/fields',
    'Option.exists(declaredAstAt(fields, path.segments), keptLogically)',
    'Option.isSome(declaredAstAt(fields, path.segments))',
  ),
  mutation(
    'the solver takes a converted read for the value held',
    'prove/placeRead',
    "(path.forms.terminal === 'declared' || keptLogically(info.declared)) &&",
    'true &&',
  ),
  mutation(
    'the solver takes any form for the one its place declares',
    'prove/placeRead',
    'info !== undefined && givesHeld(shape, path, info) ? info : undefined',
    "info !== undefined && (path.forms.terminal === 'declared' || givesHeld(shape, path, info)) ? info : undefined",
  ),
  mutation(
    'a storage read of a nested Option is thought to open it once',
    'prove/placeRead',
    'declared !== undefined && opensOnce(declared) ? Option.some(declared) : undefined',
    'declared !== undefined ? Option.some(declared) : undefined',
  ),
  {
    ...mutation(
      'a converted read shares the name of the value held',
      'prove/placeRead',
      '? `read:${readName(path)}${Node.termKey(path)}`',
      '? readName(path)',
    ),
    survives:
      'no goal of the test tells the names apart: a converted read keeps its own flags for null and for a refusal, so none of them is proved from the shared name',
  },
  mutation(
    'the checker makes a part of a copied record with no forms',
    'abstract/stepCheck',
    'const part = heldRead([...value.segments, ...info.segments.slice(written.length)])',
    'const part = Node.Path({ segments: [...value.segments, ...info.segments.slice(written.length)], ast: Option.none() })',
  ),
  mutation(
    'a term moved to the state after a step loses its forms',
    'abstract/afterWrites',
    "path => (path.segments[0] === 'next' ? rerooted(path, 'state') : path),",
    "path => (path.segments[0] === 'next' ? heldRead(['state', ...path.segments.slice(1)]) : path),",
  ),
]
