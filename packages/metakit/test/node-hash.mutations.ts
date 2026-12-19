/**
 * W12 item 38's node hash broken in turn:
 * `pnpm mutate packages/metakit/test/node-hash.mutations.ts`.
 */
const tests = ['packages/metakit/test/node-hash.test.ts']

export default [
  {
    name: 'a term is walked whole before the bound refuses it',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: "        return limit('nodes', limits.maxNodes, size).pipe(",
        replace: "        return limit('nodes', Infinity, size).pipe(",
      },
    ],
    tests,
  },
  {
    name: 'visit skips the descent node bound (#743)',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: '        if (depth + 1 > limits.maxNodes) {',
        replace: '        if (false && depth + 1 > limits.maxNodes) {',
      },
    ],
    tests,
  },
  {
    name: 'visit skips the descent depth bound (#743)',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: '        if (depth > limits.maxDepth) {',
        replace: '        if (false && depth > limits.maxDepth) {',
      },
    ],
    tests,
  },
  {
    name: "a bundle's fingerprint is not its root's hash",
    edits: [
      {
        file: '../src/bundle.ts',
        find: '      fingerprint: table.hashes[node]!,',
        replace: '      fingerprint: table.hashes[0]!,',
      },
    ],
    tests,
  },
]
