/**
 * W4 step C5's manifest and `semanticDiff`, broken in turn:
 * `pnpm mutate packages/metakit/test/c5-manifest.mutations.ts` checks that a
 * test fails for every one.
 */
const tests = ['packages/metakit/test/c5-manifest.test.ts']
const file = '../src/toolingManifest.ts'
const diffFile = '../src/toolingDiff.ts'

export default [
  {
    name: 'a manifest takes two entries under one name',
    edits: [{ file, find: '      if (ids.has(id)) {', replace: '      if (false) {' }],
    tests,
  },
  {
    name: 'a referred definition gets no name of its own',
    edits: [{ file, find: '            referred.push([referent.name, contract])', replace: '' }],
    tests,
  },
  {
    name: 'a referred definition already named is named again',
    edits: [{ file, find: '      if (hasName.has(contract)) continue', replace: '' }],
    tests,
  },
  {
    name: 'a referred name taken by another definition is overwritten',
    edits: [
      {
        file,
        find: '      if (taken !== undefined && taken !== contract) {',
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a definition lists no references',
    edits: [{ file, find: '          references.push(contract)', replace: '' }],
    tests,
  },
  {
    name: "a machine's transitions are named by tag alone",
    edits: [{ file, find: 'name: `${id}.${tag}`,', replace: 'name: tag,' }],
    tests,
  },
  {
    name: 'definitions keep the order they were met in',
    edits: [
      {
        file,
        find: 'definitions: [...definitions.values()].sort((a, b) => byCodeUnits(a.contract, b.contract)),',
        replace: 'definitions: [...definitions.values()],',
      },
    ],
    tests,
  },
  {
    name: 'semanticDiff finds no rename',
    edits: [
      {
        file: diffFile,
        find: 'for (let i = 0; i < Math.min(gone.length, fresh.length); i++) {',
        replace: 'for (let i = 0; i < 0; i++) {',
      },
    ],
    tests,
  },
  {
    name: 'a name still present counts as gone for a rename',
    edits: [
      {
        file: diffFile,
        find: 'const gone = was.filter(name => !afterNames.has(name)).sort(byCodeUnits)',
        replace: 'const gone = was.filter(name => !names.includes(name)).sort(byCodeUnits)',
      },
    ],
    tests,
  },
  {
    name: 'nothing is masked, so nothing is affected',
    edits: [
      {
        file: diffFile,
        find: ".map(text => text.replace(/sha256:[0-9a-f]{64}/g, '#'))",
        replace: '.map(text => text)',
      },
    ],
    tests,
  },
  {
    name: "a definition's nodes are not compared, so a change inside one reads as affected",
    edits: [
      {
        file: diffFile,
        find: '[definition.canonical.executable, definition.canonical.contract, ...definition.canonical.nodes]',
        replace: '[definition.canonical.executable, definition.canonical.contract]',
      },
    ],
    tests,
  },
  {
    name: 'semanticDiff drops the unhashable names',
    edits: [
      {
        file: diffFile,
        find: 'unhashable: [...unhashable].sort(byCodeUnits),',
        replace: 'unhashable: [],',
      },
    ],
    tests,
  },
  {
    name: 'SemanticIndex writes no state path for a machine',
    edits: [
      {
        file: '../src/toolingAnalysis.ts',
        find: 'writes: armsOf(machine).flatMap(([, transition]) => writesOf(transition)),',
        replace: 'writes: [],',
      },
    ],
    tests,
  },
]
