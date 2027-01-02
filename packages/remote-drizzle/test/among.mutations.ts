/**
 * A list bound as one parameter that finds other rows than a parameter each:
 * `pnpm mutate packages/remote-drizzle/test/among.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/among.ts', find, replace }],
  tests: ['packages/remote-drizzle/test/among.test.ts'],
})

export default [
  edit(
    'a value is bound as the program holds it',
    'column.mapToDriverValue(value) as unknown',
    'value',
  ),
  edit(
    'a null of the list is bound',
    'value !== null && value !== undefined',
    'value !== undefined',
  ),
  edit('bytes are written as JSON', 'if (!bound.every(carried))', 'if (false)'),
  edit('bytes are bound without their column', 'sql.param(value, column)', 'sql.param(value)'),
  edit('a quote or a backslash ends an element', "replaceAll(/[\"\\\\]/g, '\\\\$&')", 'toString()'),
  edit('an element is not quoted', '`"${String(value)', '`${String(value)'),
  ...[
    ['the ids read', 'among(idColumn(binding), ids)'],
    ['the targets of a link', 'among(idColumn(relation.entity), held)'],
    ['the parents of a list', 'among(side.parentKey, [...parents])'],
    ['the parents of a count', 'withFilters(among(side.parent, parentKeys), computed.where'],
    ['the parents of a witness', '                    among(side.parent, parentKeys),'],
  ].map(([what, find]) => ({
    name: `${what} are bound one by one`,
    edits: [
      {
        file: '../src/index.ts',
        find: "import { among } from './among.js'",
        replace: "import { among } from './among.js'\nimport { inArray } from 'drizzle-orm'",
      },
      { file: '../src/index.ts', find, replace: find!.replace('among(', 'inArray(') },
    ],
    tests: ['packages/remote-drizzle/test/listParameters.test.ts'],
  })),
]
