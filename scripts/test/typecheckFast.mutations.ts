/**
 * `typecheck:fast`: `pnpm mutate scripts/test/typecheckFast.mutations.ts`.
 */
const file = '../typecheck-fast.mjs'
const tests = ['scripts/test/typecheckFast.test.ts']

export default [
  {
    name: 'a project maps only what it references itself',
    edits: [{ file, find: 'for (const dir of dirs) {', replace: 'for (const dir of [start]) {' }],
    tests,
  },
  {
    name: 'a reference’s mapping replaces the project’s own',
    edits: [{ file, find: 'paths[name] ??= targets', replace: 'paths[name] = targets' }],
    tests,
  },
  {
    name: 'a mapping stays relative to the project that wrote it',
    edits: [{ file, find: 'relative(start, join(dir, target))', replace: 'target' }],
    tests,
  },
  {
    name: 'a listed error fails the run',
    edits: [
      {
        file,
        find: 'return { status: fresh.length + stale.length > 0 ? 1 : 0,',
        replace: 'return { status: errors.length > 0 ? 1 : 0,',
      },
    ],
    tests,
  },
  {
    name: 'an error beside a listed one is let through',
    edits: [
      {
        file,
        find: 'return { status: fresh.length + stale.length > 0 ? 1 : 0,',
        replace: 'return { status: stale.length > 0 ? 1 : 0,',
      },
    ],
    tests,
  },
  {
    name: 'a listed error matches by its file alone',
    edits: [
      {
        file,
        find: 'each => each.file === file && each.code === code && says.startsWith(each.says)',
        replace: 'each => each.file === file',
      },
    ],
    tests,
  },
  {
    name: 'a listed error matches in any file',
    edits: [
      { file, find: 'each => each.file === file && each.code', replace: 'each => each.code' },
    ],
    tests,
  },
  {
    name: 'a listed error matches under any code',
    edits: [
      {
        file,
        find: 'each.file === file && each.code === code &&',
        replace: 'each.file === file &&',
      },
    ],
    tests,
  },
  {
    name: 'an entry lets through any number of its error',
    edits: [{ file, find: 'left.set(entry, more - 1)', replace: 'left.set(entry, more)' }],
    tests,
  },
  {
    name: 'an entry that is gone stays',
    edits: [
      {
        file,
        find: 'return { status: fresh.length + stale.length > 0 ? 1 : 0,',
        replace: 'return { status: fresh.length > 0 ? 1 : 0,',
      },
    ],
    tests,
  },
  {
    name: 'a dependent settles an entry of another project',
    edits: [{ file, find: 'entry.file.startsWith(`${project}/`) && left', replace: 'left' }],
    tests,
  },
  {
    name: 'a project owns what its name begins',
    edits: [
      {
        file,
        find: 'entry.file.startsWith(`${project}/`)',
        replace: 'entry.file.startsWith(project)',
      },
    ],
    tests,
  },
  {
    name: 'a failed run that names no error passes',
    edits: [
      {
        file,
        find: 'return { status: 2, known: [], fresh: [], stale: [] }',
        replace: 'return { status: 0, known: [], fresh: [], stale: [] }',
      },
    ],
    tests,
  },
]
