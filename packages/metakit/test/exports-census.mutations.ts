/**
 * Mutation spec for the exports census (W12 item 68 phase 1).
 * `pnpm mutate packages/metakit/test/exports-census.mutations.ts`.
 * The census reads `src` as text, so a planted offence is injected into the
 * test's own fixture contents: a module the test never loads cannot be mutated.
 */
const tests = ['packages/metakit/test/exports-census.test.ts']
const anchor = 'for (const file of srcFiles) infos.set(file, infoOf(file, contents.get(file)!))'

export default [
  {
    name: 'an unreferenced export is caught',
    edits: [
      {
        file: './exports-census.test.ts',
        find: anchor,
        replace: `${anchor}\nconst plantedName = '__census' + 'Planted'\ncontents.set('portable.ts', contents.get('portable.ts') + '\\nexport const ' + plantedName + ' = () => true')\ninfos.set('portable.ts', infoOf('portable.ts', contents.get('portable.ts')!))`,
      },
    ],
    tests,
  },
  {
    name: 'a deliberate entry that is no longer a candidate is caught',
    edits: [
      {
        file: './exports-census.test.ts',
        find: 'const deliberate: Readonly<Record<string, string>> = {}',
        replace:
          "const deliberate: Readonly<Record<string, string>> = { 'portable.ts :: __never': 'kept for a consumer this census cannot see, which is a lie' }",
      },
    ],
    tests,
  },
  {
    name: 'two passes bearing one id are caught',
    edits: [
      {
        file: './exports-census.test.ts',
        find: anchor,
        replace: `${anchor}\ncontents.set('portable.ts', contents.get('portable.ts') + "\\nconst planted = 'metakit.js.lowerExpr'")`,
      },
    ],
    tests,
  },
]
