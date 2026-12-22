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
    edits: [{ file: claims, find: '    if (!agrees) {', replace: '    if (false) {' }],
    tests,
  },
  {
    name: "a path's carried read interface is taken for the receiver's first",
    edits: [
      {
        file: claims,
        find: '      if (text === claimed) return candidate',
        replace: '      return candidate',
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
  {
    name: 'a class instance read with no Schema is taken as it is, which closes the known entry unseen',
    edits: [
      {
        file: '../src/logicalDomain.ts',
        find: '\n  return unsupported(at, `a value outside the logical domain (class instance: ${ctorLabel(value)})`)',
        replace: '\n  return value',
      },
    ],
    tests,
  },
]
