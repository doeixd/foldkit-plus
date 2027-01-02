/** The check of released notes: `pnpm mutate scripts/test/changelogCheck.mutations.ts`. */
const mutation = (
  name: string,
  find: string,
  replace: string,
  file = '../changelog-check.mjs',
) => ({ name, edits: [{ file, find, replace }], tests: ['scripts/test/changelogCheck.test.ts'] })

export default [
  mutation('a changed section passes', 'if (section === tagged) {', 'if (section !== undefined) {'),
  mutation(
    'a section that is gone passes',
    'return [`the section of ${version}, which is released, is gone`]',
    'return []',
  ),
  mutation(
    'a listed section may say anything',
    'listed?.digest === digest',
    'listed !== undefined',
  ),
  mutation('a listed correction is refused', 'listed?.digest === digest', 'listed === digest'),
  mutation(
    'a correction that is none stays listed',
    'return listed === undefined\n',
    'return listed !== null\n',
  ),
  mutation(
    'a second section of one name is not read',
    "`${sections.get(name) ?? ''}${lines.join('\\n')}`",
    "(sections.get(name) ?? lines.join('\\n'))",
  ),
  mutation('line endings count', ".replaceAll('\\r\\n', '\\n')", ''),
  mutation(
    'a tag that is no version is read',
    '.filter(tag => /^v\\d+\\.\\d+\\.\\d+$/.test(tag))',
    ".filter(tag => tag !== '')",
  ),
  mutation(
    'a tag without a changelog is read as the next one',
    'if (size === undefined) continue',
    'if (size === undefined) break',
  ),
  mutation('a refusal exits 0', '{ status: 1, said: problems }', '{ status: 0, said: problems }'),
  mutation('no tag fails', "{ status: 0, said: ['nothing", "{ status: 1, said: ['nothing"),
  mutation(
    'no tag is said to be all well',
    'if (released.size === 0) {',
    'if (released.size < 0) {',
  ),
  mutation(
    'the gate does not ask it',
    "touched.includes('CHANGELOG.md') ||",
    "touched.includes('CHANGELOG') ||",
    '../rules.mjs',
  ),
]
