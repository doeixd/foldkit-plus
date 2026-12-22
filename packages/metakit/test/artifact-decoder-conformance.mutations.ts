/**
 * Row 292 D (W12 item 73 (c)): the artifact decoder, each check of a carried
 * claim dropped in turn:
 * `pnpm mutate packages/metakit/test/artifact-decoder-conformance.mutations.ts`.
 */
const tests = ['packages/metakit/test/artifact-decoder-conformance.test.ts']
const claims = '../src/artifactClaims.ts'
const bundleDecode = '../src/bundleDecode.ts'

export default [
  {
    name: "a path's carried forms are taken unchecked (#875)",
    edits: [
      { file: claims, find: '    if (!taken.includes(claimed)) {', replace: '    if (false) {' },
    ],
    tests,
  },
  {
    name: "a path's carried read interface is taken for the receiver's first",
    edits: [
      {
        file: claims,
        find: '      if (text === claimed) matchedRead.push(candidate)',
        replace: '      matchedRead.push(candidate)',
      },
    ],
    tests,
  },
  {
    name: "a bundle's fingerprint is not compared with its content's",
    edits: [
      {
        file: bundleDecode,
        find: '    if (recomputed !== bundle.fingerprint) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
]
