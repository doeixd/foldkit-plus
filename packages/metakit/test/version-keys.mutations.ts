/** `pnpm mutate packages/metakit/test/version-keys.mutations.ts` */
const tests = ['packages/metakit/test/version-keys.test.ts']

export default [
  {
    name: 'a closure changes and its recorded hash does not',
    edits: [
      {
        file: './version-keys.table.ts',
        find: "{ version: '3', hash: '05e2eeff3ac66fc3dc04045c02488272ed5b5f2bc42f13138e171920b3a049a7' }",
        replace:
          "{ version: '3', hash: 'f5e2eeff3ac66fc3dc04045c02488272ed5b5f2bc42f13138e171920b3a049a7' }",
      },
    ],
    tests,
  },
  {
    name: 'the evaluator`s version moves without a record',
    edits: [
      {
        file: '../src/evaluationVersion.ts',
        find: 'export const EVALUATION_VERSION = 15',
        replace: 'export const EVALUATION_VERSION = 16',
      },
    ],
    tests,
  },
  {
    name: "the prover's reader version moves without a record",
    edits: [
      {
        file: '../src/prove/evidence.ts',
        find: '  version: `${PACKAGE_VERSION}+prove@10`,',
        replace: '  version: `${PACKAGE_VERSION}+prove@11`,',
      },
    ],
    tests,
  },
  {
    name: "the solver's lowering pass moves without a record",
    edits: [
      {
        file: '../src/prove/lowerTypes.ts',
        find: "export const z3LowerPass: PassMeta = { id: 'metakit.z3.lower', version: 1 }",
        replace: "export const z3LowerPass: PassMeta = { id: 'metakit.z3.lower', version: 2 }",
      },
    ],
    tests,
  },
  {
    name: 'a version is deleted from the table',
    edits: [
      {
        file: './version-keys.table.ts',
        find: "sites: ['hash.ts#domain:kept'],",
        replace: 'sites: [],',
      },
    ],
    tests,
  },
  {
    name: 'a record repeats a version and needs no reason',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: 'record.version === key.history[at - 1]!.version && !record.unchanged',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a version a row rests on is hashed again in the row',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: 'for (const file of modulesOf(lower, all, imports)) own.delete(file)',
        replace: 'for (const file of modulesOf(lower, all, imports)) own.add(file)',
      },
    ],
    tests,
  },
  {
    name: 'a folder a row names holds only the modules its roots import',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: 'if (key.dirs?.some(dir => file.startsWith(dir))) own.add(file)',
        replace: 'if (false) own.add(file)',
      },
    ],
    tests,
  },
  {
    name: 'comments count as code',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: "if (char === '/' && next === '/') {",
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a drift names every module, committed or not',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: '.filter(path => differing.has(path))',
        replace: '.filter(() => true)',
      },
    ],
    tests,
  },
  {
    name: 'the census reads the working tree where the index holds another content',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: "texts.set(entry.file, out.subarray(end + 1, end + 1 + size).toString('utf8'))",
        replace:
          "texts.set(entry.file, globalThis.process.getBuiltinModule('node:fs').readFileSync(cwd + '/' + prefix + entry.file, 'utf8'))",
      },
    ],
    tests,
  },
]
