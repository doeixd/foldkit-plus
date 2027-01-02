/**
 * Faults put back for the drawn rows to find: a column named for a path the
 * row does not declare and two places of one name (a32e3a387), and a column that
 * may hold nothing asked whether its struct is there. And two of what a stored
 * statement binds: a number with no type, and nothing bound at all.
 * `pnpm mutate packages/metakit-drizzle/test/torture-rows.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/torture-rows.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../../metakit/src/${file}`, find, replace }],
  tests,
})

export default [
  edit(
    'a key of an open record is read from the column its joined name meets (a32e3a387)',
    'sqlPresence.ts',
    '      if (open.has(above)) {',
    '      if (open.has(above) && false) {',
  ),
  edit(
    'two places of one name are read from one column (a32e3a387)',
    'sqlPresence.ts',
    '            if (Option.isSome(given) && Result.isSuccess(clash)) {',
    '            if (Option.isSome(given) && Result.isSuccess(clash) && false) {',
  ),
  edit(
    'a field that may hold nothing says whether its struct is there',
    'sqlPresence.ts',
    "if (typeof field.name !== 'string' || !witnesses(field.type)) continue",
    "if (typeof field.name !== 'string') continue",
  ),
  edit(
    'a number a stored statement binds has no type',
    'sqlTemplateSlots.ts',
    "const needsCast = slot.kind !== 'text' && slot.kind !== 'text[]'",
    'const needsCast = false',
  ),
  {
    name: 'no term takes its literals as parameters',
    edits: [
      {
        file: './support/tortureRows.ts',
        find: 'return Option.some(slot)',
        replace: 'return Option.none()',
      },
    ],
    tests,
  },
]
