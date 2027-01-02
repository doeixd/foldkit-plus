/**
 * `typecheck:fast`: `pnpm mutate scripts/test/typecheckFast.mutations.ts`.
 */
const file = '../typecheck-fast.mjs'
const tests = ['scripts/test/typecheckFast.test.ts']

export default [
  {
    name: 'what a project reads and may not is let by',
    edits: [
      {
        file,
        find: 'const foreign = foreignFiles(project, listed)',
        replace: 'const foreign = []',
      },
    ],
    tests,
  },
  {
    name: 'a file outside rootDir is let by',
    edits: [
      { file, find: 'if (!within(file, rootDir)) return said', replace: 'if (false) return said' },
    ],
    tests,
  },
  {
    name: 'a file no list holds is let by',
    edits: [{ file, find: 'if (!lists(own, dirname(start), file))', replace: 'if (false)' }],
    tests,
  },
  {
    name: 'a referenced project’s file is refused',
    edits: [
      {
        file,
        find: 'referenced.some(([config, dir]) => lists(config, dir, file))',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'every file’s errors are reported under --files',
    edits: [{ file, find: 'return file === undefined || files.has(file)', replace: 'return true' }],
    tests,
  },
  {
    name: 'an error of no file is hidden',
    edits: [
      {
        file,
        find: 'return file === undefined || files.has(file)',
        replace: 'return files.has(file)',
      },
    ],
    tests,
  },
  {
    name: 'a file no project reads passes',
    edits: [{ file, find: 'if (unread.size > 0) {', replace: 'if (false) {' }],
    tests,
  },
  {
    name: 'what no declaration can say is let by',
    edits: [
      {
        file,
        find: 'emitDeclarationOnly: false,',
        replace: 'emitDeclarationOnly: false,\n        declaration: false,',
      },
    ],
    tests,
  },
  {
    name: 'an export typed by any name of another project is let by',
    edits: [
      {
        file,
        find: "new RegExp(`^export const ${name} = (?:async )?[(<]`, 'm')",
        replace: "new RegExp('')",
      },
    ],
    tests,
  },
  {
    name: 'an export typed by an arrow function of its own project is let by',
    edits: [{ file, find: "[^']*node_modules\\/[^']+", replace: "[^']+" }],
    tests,
  },
  {
    name: 'an export typed by an arrow function of another project fails the run',
    edits: [{ file, find: 'if (namesArrow(line)) {', replace: 'if (false) {' }],
    tests,
  },
  {
    name: 'a ref beside a named project is dropped',
    edits: [{ file, find: 'if (since !== undefined && named.length > 0)', replace: 'if (false)' }],
    tests,
  },
  {
    name: 'the dependents of a named project are left out',
    edits: [
      {
        file,
        find: 'return dependents ? withDependents(projects, graph) : projects',
        replace: 'return projects',
      },
    ],
    tests,
  },
  {
    name: 'a named project brings its dependents unasked',
    edits: [
      {
        file,
        find: 'return dependents ? withDependents(projects, graph) : projects',
        replace: 'return withDependents(projects, graph)',
      },
    ],
    tests,
  },
  {
    name: 'a name is taken as it is written',
    edits: [
      {
        file,
        find: "named.map(project => project.replace(/\\\\/g, '/').replace(/\\/$/, ''))",
        replace: 'named',
      },
    ],
    tests,
  },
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
