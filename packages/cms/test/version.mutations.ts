/**
 * The version the editor's operations name, broken in turn:
 * `pnpm mutate packages/cms/test/version.mutations.ts`.
 */
const file = '../src/editor.ts'
const tests = ['packages/cms/test/editor.test.ts']

export default [
  {
    name: 'an operation names the version Remote holds now',
    edits: [
      {
        file,
        find: 'const { entry, version } = slice.get(root)\n          const { model, requestId, command }',
        replace:
          "const { entry } = slice.get(root)\n          const version = Option.getOrNull(Option.map(heldIn<{ readonly version: string }>(root, 'entry'), each => each.version))\n          const { model, requestId, command }",
      },
    ],
    tests,
  },
  {
    name: 'an operation that landed leaves the version named where it was',
    edits: [
      {
        file,
        find: '{ ...editor, asking: null, version }',
        replace: '{ ...editor, asking: null }',
      },
    ],
    tests,
  },
  {
    name: 'where the answer is gone, the version Remote holds is named',
    edits: [
      {
        file,
        find: '            () => editor,\n',
        replace:
          "            () => Option.getOrElse(heldIn<{ readonly version: string }>(root, 'entry'), () => editor),\n",
      },
    ],
    tests,
  },
  {
    name: 'an operation goes while another is on its way',
    edits: [
      {
        file,
        find: 'const free = () => editor().asking === null && editor().settling === null',
        replace: 'const free = () => editor().settling === null',
      },
    ],
    tests,
  },
  {
    name: 'the draft and the row are read before the version is taken',
    edits: [
      {
        file,
        find: "refreshed(root, ['entry', 'state'])",
        replace: "refreshed(root, ['draft', 'row', 'entry', 'state'])",
      },
      {
        file,
        find: "mode === 'edit' && !filled && settling !== 'parts' ? undefined : entryOf(root)",
        replace: 'entryOf(root)',
      },
    ],
    tests,
  },
  {
    name: 'a discard of something never published closes the editor before it is answered',
    edits: [
      {
        file,
        find: 'Pending: () => Option.none<Model>(),',
        replace: 'Pending: () => Option.some<Model>(closed),',
      },
    ],
    tests,
  },
]
