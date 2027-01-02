/**
 * The check of optional peers: `pnpm mutate scripts/test/peersCheck.mutations.ts`.
 */
const file = '../peers-check.mjs'
const tests = ['scripts/test/peersCheck.test.ts']

export default [
  {
    name: 'CI compares only with the final exception list',
    edits: [
      {
        file,
        find: 'before === undefined',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'a peer of ours is refused too',
    edits: [{ file, find: ' && !ours.has(peer))', replace: ')' }],
    tests,
  },
  {
    name: 'a peer that is not optional is refused too',
    edits: [{ file, find: 'optional === true && ', replace: '' }],
    tests,
  },
  {
    name: 'a private package is held to the rule',
    edits: [{ file, find: 'manifest.private !== true', replace: 'true' }],
    tests,
  },
  {
    name: 'an exception lets the peer through for every package',
    edits: [
      {
        file,
        find: '!Object.hasOwn(allowed, entry)',
        replace:
          '!Object.keys(allowed).some(each => each.endsWith(entry.slice(entry.indexOf(" "))))',
      },
    ],
    tests,
  },
  {
    name: 'a stale exception stays',
    edits: [{ file, find: 'entry => !entries.has(entry)', replace: '() => false' }],
    tests,
  },
  {
    name: 'an exception may be added',
    edits: [{ file, find: 'before !== undefined && !before.includes(entry)', replace: 'false' }],
    tests,
  },
  {
    name: 'a list with no predecessor is held to none',
    edits: [
      {
        file,
        find: 'before !== undefined && !before.includes(entry)',
        replace: '!(before ?? []).includes(entry)',
      },
    ],
    tests,
  },
]
