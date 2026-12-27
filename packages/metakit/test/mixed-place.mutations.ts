/** Each door to a place that may hold an `Option` or a record like one, left without its question. */
const tests = ['packages/metakit/test/mixed-place.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'compose joins a raw path without asking',
    'path.ts',
    'if (!identity) join.within([...outer.segments, ...inner.segments])',
    '',
  ),
  mutation('child takes the Schema it is given', 'path.ts', 'refuseMixedUnder(path, segments)', ''),
  mutation('lift puts a term without asking', 'nodePaths.ts', 'place?.within(joined)', ''),
  mutation(
    'a row is no place',
    'pathJoin.ts',
    'Option.getOrElse(startOf(path), () => anchorOf(path, path.node))',
    'anchorOf(path, path.node)',
  ),
  mutation(
    'a position of a tuple is read as an element where its place is refused',
    'ops/arrIndex.ts',
    'refuseMixed(place, name)',
    '',
  ),
  mutation(
    'a layout the reader does not resolve is refused as a mixed place is',
    'pathSchema.ts',
    "if (place.kind === 'unsupported' && place.mixed) throw",
    "if (place.kind === 'unsupported') throw",
  ),
  mutation(
    'the members of a union are not asked together',
    'pathSchema.ts',
    "if (ambiguity !== undefined) return { kind: 'unsupported', detail: ambiguity, mixed: true }",
    '',
  ),
]
