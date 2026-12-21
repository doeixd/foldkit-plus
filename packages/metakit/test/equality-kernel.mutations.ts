/**
 * Mutations proving the equality kernel's differential law and W12 item 67
 * phase 2's read tests can fail: each breaks the kernel, its mirror, or the
 * read through the declared plan, and a test must go red.
 *
 * Run: `pnpm mutate packages/metakit/test/equality-kernel.mutations.ts`
 */
const kernel = ['packages/metakit/test/equality-kernel.test.ts']
const read = ['packages/metakit/test/item67-read.test.ts']

export default [
  {
    name: 'the mirror compares an Option as a record, not by what it holds',
    edits: [
      {
        file: '../src/loweredBase.ts',
        find: '  const optionA = optionOf(a)\n  const optionB = optionOf(b)\n  if (optionA !== undefined || optionB !== undefined) {',
        replace: '  const optionA = optionOf(a)\n  const optionB = optionOf(b)\n  if (false) {',
      },
    ],
    tests: kernel,
  },
  {
    name: 'the kernel compares text inside an Option without making it well formed',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: "  const optionA = optionHeld(a)\n  const optionB = optionHeld(b)\n  if (optionA !== undefined || optionB !== undefined) {\n    if (optionA?.read === 'some' && optionB?.read === 'some')\n      return same(optionA.held, optionB.held)",
        replace:
          "  const optionA = optionHeld(a)\n  const optionB = optionHeld(b)\n  if (optionA !== undefined || optionB !== undefined) {\n    if (optionA?.read === 'some' && optionB?.read === 'some')\n      return optionA.held === optionB.held",
      },
    ],
    tests: kernel,
  },
  {
    name: 'the mirror screens no value outside the ones equality compares',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: "      : new Refusal('unsupported', at, OUTSIDE_EQUALITY)",
        replace: '      : undefined',
      },
    ],
    tests: kernel,
  },
  {
    name: 'the kernel screens no value outside the ones equality compares',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '    : outsideEquality(at)',
        replace: '    : undefined',
      },
    ],
    tests: [...kernel, ...read],
  },
  {
    name: 'a fold body reads its scope at the root, not the environment it was given',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'const base = path.bound === undefined ? safeRootOf(env) : Node.element(env, path.bound)',
        replace: 'const base = path.bound === undefined ? env : Node.element(env, path.bound)',
      },
    ],
    tests: read,
  },
  {
    name: 'a fold scope keeps no root, so a list environment is lost',
    edits: [
      {
        file: '../src/nodeTree.ts',
        find: '  [ROOT]: rootOf(env),\n  [binder.slot]: element,',
        replace: '  [binder.slot]: element,',
      },
    ],
    tests: read,
  },
  {
    name: 'a list held in part under a Some is read whole',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: "  return listFlag && !(leaf as import('../pathStore.js').HeldList).whole\n    ? partialList()\n    : readValue(leaf)",
        replace: '  return readValue(leaf)',
      },
    ],
    tests: read,
  },
  {
    name: 'the checker folds reflexivity over a record whose undeclared keys it cannot see',
    edits: [
      {
        file: '../src/abstract/values.ts',
        find: '      (SchemaAST.isLiteral(member) && !Number.isNaN(member.literal)) ||',
        replace:
          '      (SchemaAST.isLiteral(member) && !Number.isNaN(member.literal)) ||\n      SchemaAST.isObjects(member) ||',
      },
      {
        file: '../src/abstract/values.ts',
        find: '      (SchemaAST.isLiteral(member) && !Node.holdsNul([member.literal])) ||',
        replace:
          '      (SchemaAST.isLiteral(member) && !Node.holdsNul([member.literal])) ||\n      SchemaAST.isObjects(member) ||',
      },
    ],
    tests: read,
  },
]
