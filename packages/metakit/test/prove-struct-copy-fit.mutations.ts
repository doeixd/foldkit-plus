/**
 * Each mutation reverts one part of the fix for a struct copied whole
 * (`prove-struct-copy-fit.test.ts`), and a case there must find it.
 * `pnpm mutate packages/metakit/test/prove-struct-copy-fit.mutations.ts`
 */
const tests = ['packages/metakit/test/prove-struct-copy-fit.test.ts']

export default [
  {
    name: "the solver asks nothing of a struct copy's fields",
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "  if (root.sort !== 'struct' || !Node.$is('Path')(value)) return []",
        replace: '  return []',
      },
    ],
    tests,
  },
  {
    name: "Prove.fn asks nothing of a returned struct's fields",
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '          ...copyFits(target, info, value, shape),\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: "a leaf of another Schema asks nothing of the source's leaf",
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "    if (info.sort === 'struct' || narrower(source, info)) continue",
        replace: '    continue',
      },
    ],
    tests,
  },
  {
    name: 'a narrower text leaf is asked of as any other',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "  source.ast === target.ast ||\n  (source.sort === 'text' &&",
        replace: '  source.ast === target.ast ||\n  (false &&',
      },
    ],
    tests,
  },
  {
    name: 'the solver takes any way of holding no value',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '    if (!takesAbsence(info.absent, source.absent)) {\n      const parent',
        replace: '    if (false) {\n      const parent',
      },
    ],
    tests,
  },
  {
    name: 'an Option is copied into a field that stores none',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "      (source.sort === 'struct') !== (info.sort === 'struct') ||\n      source.absent.none !== info.absent.none",
        replace: "      (source.sort === 'struct') !== (info.sort === 'struct')",
      },
    ],
    tests,
  },
  {
    name: 'Tier 3 takes any way of holding no value',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '    if (source !== undefined && !takesAbsence(info.absent, source.absent)) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Tier 3 takes a step that writes inside an Option',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '      if (parent?.absent.none === true) return [Node.Lit({ value: false })]\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: "the solver's model may leave a written field's parent null",
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '    refute(slices, [tr.when.node, ...parentsPresent, ...variants], goals,',
        replace: '    refute(slices, [tr.when.node, ...variants], goals,',
      },
    ],
    tests,
  },
]
