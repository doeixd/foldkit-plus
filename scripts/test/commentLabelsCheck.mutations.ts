/**
 * The check for labels in comments: `pnpm mutate scripts/test/commentLabelsCheck.mutations.ts`.
 */
const file = '../comment-labels-check.mjs'
const tests = ['scripts/test/commentLabelsCheck.test.ts']

export default [
  {
    name: 'an issue number is not a label',
    edits: [{ file, find: "  [/(?<![\\w&])#\\d{2,4}\\b/, 'an issue number'],\n", replace: '' }],
    tests,
  },
  {
    name: 'a decision row is not a label',
    edits: [{ file, find: "  [/\\brows? \\d+\\b/, 'a decision row'],\n", replace: '' }],
    tests,
  },
  {
    name: 'a plan section is not a label',
    edits: [{ file, find: "  [/§\\s?\\d/, 'a plan section'],\n", replace: '' }],
    tests,
  },
  {
    name: 'a trailing comment is not read',
    edits: [{ file, find: "const at = line.indexOf(' // ')", replace: 'const at = -1' }],
    tests,
  },
  {
    name: 'a listed file is held whatever it holds',
    edits: [
      {
        file,
        find: 'if (found.length > 0 && Object.hasOwn(debt, path))',
        replace: 'if (Object.hasOwn(debt, path))',
      },
    ],
    tests,
  },
  {
    name: 'a code line is read as a comment',
    edits: [
      { file, find: '  return at === -1 ? undefined : line.slice(at)', replace: '  return line' },
    ],
    tests,
  },
]
