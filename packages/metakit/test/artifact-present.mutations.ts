/**
 * Each way a decoder would take a field below a place that may hold no value as
 * always there, or fail to where a guard says it is:
 *   `pnpm mutate packages/metakit/test/artifact-present.mutations.ts`
 */
const tests = ['packages/metakit/test/artifact-present.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'a term under a guard is taken for the same term outside it',
    'artifactClaims.ts',
    'for (const { segments } of presentWhere(nodes, entry.cond, held)) narrows(segments)',
    '',
  ),
  mutation(
    'a guard proves the same whichever way it is turned',
    'artifactClaims.ts',
    'return presentWhere(nodes, first, !held)',
    'return presentWhere(nodes, first, held)',
  ),
  mutation(
    'a place found to hold no value holds one',
    'artifactClaims.ts',
    'return held ? [] : [nodes[first]]',
    'return [nodes[first]]',
  ),
  mutation(
    'the branch a guard leaves is taken as the one it takes',
    'artifactDecode.ts',
    'const left = yield* whereHeld(cond, false, scope)',
    'const left = yield* whereHeld(cond, true, scope)',
  ),
  mutation(
    'a key that may be left out may be left out where it was found',
    'caseNarrowing.ts',
    'present.some(SchemaAST.isOptional)',
    'false',
  ),
]
