/** One mutation a reader of `learning-more.test.ts`: each takes what is not known yet as known. */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/learning-more.test.ts'],
})

const unfilled = '{ a: null, p: null, v: null, x: 0, s: "a", ...(partialEnv as object) }'

export default [
  mutation(
    'judge reads a place not known yet as null',
    'exprRead',
    'return judgeNode(nodeOf(expr), partialEnv,',
    `return judgeNode(nodeOf(expr), ${unfilled},`,
  ),
  mutation(
    'residualize reads a place not known yet as null',
    'exprRead',
    'residualizeNode(given, partialEnv,',
    `residualizeNode(given, ${unfilled},`,
  ),
  mutation(
    'can reads a place not known yet as null',
    'can',
    'canWith(ownTransition(transition), partial, checkReaderOptions(options))',
    'canWith(ownTransition(transition), { state: { a: null }, ...(partial as object) }, checkReaderOptions(options))',
  ),
]
