/** `pnpm mutate packages/metakit-drizzle/test/integer-steps.mutations.ts`. */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../../metakit/src/${file}.ts`, find, replace }],
  tests: ['packages/metakit-drizzle/test/integer-steps.test.ts'],
})

export default [
  change(
    "a division on SQLite adds up in the column's own type",
    'sqlIntegerDivision',
    'q`CAST(${raw} AS INTEGER)`',
    'raw',
  ),
  change(
    "a scaled product on SQLite is rounded in the column's own type",
    'sqlMulScaled',
    "' AS INTEGER)'",
    "' AS NUMERIC)'",
  ),
]
