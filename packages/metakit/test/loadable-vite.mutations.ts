/**
 * W12 item 41 (f), the build step that writes definitions for a page, broken
 * in turn: `pnpm mutate packages/metakit/test/loadable-vite.mutations.ts`.
 */
const tests = ['packages/metakit/test/loadable-vite.test.ts']
const plugin = '../src/vite.ts'
const writer = '../src/loadableWrite.ts'

export default [
  {
    name: 'a page imports the definitions module as it is, Schemas and all',
    edits: [
      { file: plugin, find: 'if (page && definitionsFile.test(id)) {', replace: 'if (false) {' },
    ],
    tests,
  },
  {
    name: 'an operator is taken from its entry whatever its id',
    edits: [{ file: writer, find: '            value.id === id &&\n', replace: '' }],
    tests,
  },
  {
    name: 'the loader is handed one operator fewer than the definition calls',
    edits: [
      {
        file: writer,
        find: '[${operators\n      .map(',
        replace: '[${operators\n      .slice(1)\n      .map(',
      },
    ],
    tests,
  },
  {
    name: 'an export that is not a transition is passed over',
    edits: [
      {
        file: plugin,
        find: 'if (!Transition.isTransition(value))\n      throw',
        replace: 'if (!Transition.isTransition(value))\n      continue\n    if (false) throw',
      },
    ],
    tests,
  },
  {
    name: 'a definition outside the profile is passed over',
    edits: [
      {
        file: plugin,
        find: '    if (Result.isFailure(encoded)) {\n',
        replace: '    if (Result.isFailure(encoded)) {\n      continue\n',
      },
    ],
    tests,
  },
  {
    name: 'a field named __proto__ is written as a prototype',
    edits: [
      {
        file: writer,
        find: "(name === '__proto__' ? '[\"__proto__\"]' : JSON.stringify(name))",
        replace: 'JSON.stringify(name)',
      },
    ],
    tests,
  },
  {
    name: 'a bigint is written as a number',
    edits: [{ file: writer, find: 'return `${value}n`', replace: 'return `${value}`' }],
    tests,
  },
  {
    name: 'a change to a module a definition imports keeps what was written',
    edits: [
      {
        file: plugin,
        find: 'lastChange.reaches.forEach(each => written.delete(each))',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the index in a page imports the definitions module, not the loaded definition',
    edits: [
      {
        file: plugin,
        find: 'specifier: page ? definitionSpecifier(name, file) : file,',
        replace: 'specifier: file,',
      },
    ],
    tests,
  },
  {
    name: 'the index finds a hash it was not given',
    edits: [
      {
        file: writer,
        find: `"export const trusted = hash => { const load = written.get(hash); return load === undefined ? none : { _tag: 'Some', value: load } }",`,
        replace: `"export const trusted = hash => { const load = written.get(hash) ?? [...written.values()][0]; return load === undefined ? none : { _tag: 'Some', value: load } }",`,
      },
    ],
    tests,
  },
  {
    name: 'the generated index imports Option from effect',
    edits: [
      {
        file: writer,
        find: `"const none = { _tag: 'None' }",`,
        replace: `"import { Option } from 'effect'\\nconst none = { _tag: 'None' }",`,
      },
    ],
    tests,
  },
  {
    name: 'a Compile-lowered step is left out of the hash index',
    edits: [
      {
        file: plugin,
        find: 'hash = Option.some(computed.success)',
        replace: 'hash = Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'isTransition takes anything tagged Transition',
    edits: [
      {
        file: '../src/transitionRecorded.ts',
        find: 'Object.getPrototypeOf(u) === transitionProto',
        replace: "'_tag' in u",
      },
    ],
    tests,
  },
]
