/** Mutations for what a constructor gives (`made-plain.test.ts`, and the operators' own tests). */
const edit = (name: string, file: string, find: string, replace: string, test: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})

export default [
  {
    name: 'a record holds an Option of what it is given',
    edits: [
      {
        file: '../src/ops/recMake.ts',
        find: "import * as Node from '../node.js'",
        replace: "import { Option } from 'effect'\nimport * as Node from '../node.js'",
      },
      {
        file: '../src/ops/recMake.ts',
        find: '(name, index) => [name, values[index] ?? null]',
        replace: '(name, index) => [name, Option.fromNullOr(values[index])]',
      },
    ],
    tests: ['packages/metakit/test/made-plain.test.ts'],
  },
  edit(
    'an appended record holds an Option of what it is given',
    'ops/arrOps',
    '(name, index) => [name, values[index] ?? null]',
    "(name, index) => [name, { _tag: 'Some', value: values[index] }]",
    'rows',
  ),
  edit(
    'Rec.make leaves out a field given no value',
    'ops/rec',
    '    else leftOut.push(name)\n',
    '',
    'rec',
  ),
  edit(
    'a page leaves a null out of a record',
    'loweredOps',
    'put(out, fields[index]!, values[index] ?? null)',
    'if (values[index] !== null) put(out, fields[index]!, values[index])',
    'list-fields',
  ),
  edit(
    'a page appends the names of the fields in place of their values',
    'compileNode',
    'lower(scope, arg, undefined, fieldInto(rowInto, names[at]))',
    'J.value(names[0])',
    'made-plain',
  ),
]
