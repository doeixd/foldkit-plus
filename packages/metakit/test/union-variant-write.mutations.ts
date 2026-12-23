/**
 * A write to a field of a union's variant that is not the one held (#712):
 * one mutation per fix, each reverting it.
 * `pnpm mutate packages/metakit/test/union-variant-write.mutations.ts`.
 */
const test = 'packages/metakit/test/union-variant-write.test.ts'
const sweep = 'packages/metakit/test/transition-conformance.test.ts'

export default [
  {
    name: 'Transition.run writes a field the variant held lacks',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: '    if (Option.isSome(variant)) return Result.fail(variant.value)\n',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'every variant counts as declaring the field',
    edits: [
      {
        file: '../src/variantWrite.ts',
        find: '        allowed: tags.filter((_, n) => Option.isSome(propertyOf(variants[n]!, field))),',
        replace: '        allowed: tags,',
      },
    ],
    tests: [test],
  },
  {
    name: 'a union no literal field tells apart is not refused',
    edits: [
      {
        file: '../src/variantWrite.ts',
        find: '      if (Option.isNone(tagged)) {\n        return Result.fail(',
        replace: '      if (Option.isNone(tagged)) {\n        break\n        return Result.fail(',
      },
    ],
    tests: [test],
  },
  {
    name: "a transition's footprint leaves out the tag a write goes under",
    edits: [
      {
        file: '../src/footprint.ts',
        find: '  for (const segments of variantReads(transition)) found.out({ place: segments, must: true })\n',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'Pairs takes a write of the tag and a write it decides as independent',
    edits: [
      {
        file: '../src/transitionWrites.ts',
        find: '    ...variantReads(transition),\n',
        replace: '',
      },
    ],
    tests: [test],
    survives:
      'Since #715 a tag written alone cannot change the variant, so only a write of the whole union does, and that write meets every write under the union by its path: the tag read decides no pair. The read stays in the footprint, which is what the step reads.',
  },
  {
    name: 'SQL leaves out the test of the variant',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: `    if (variant.success.length > 0 && kept.success.refused.length > 0) {
      refusals.push(
        fromWrite(
          q\`(CASE WHEN \${kept.success.refused} THEN \${sqlBool(options.dialect, true)} ELSE \${variant.success} END)\`,
        ),
      )
    } else {
      refusals.push(fromWrite(variant.success), fromWrite(kept.success.refused))
    }`,
        replace: `    refusals.push(fromWrite(kept.success.refused))`,
      },
    ],
    tests: [test],
  },
  {
    name: 'a field of a union every member declares as a literal has no Schema',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: 'if (types.length === members.length) apply(mapSet, map, [name, oneOfAsts(types)])',
        replace:
          'if (types.length === members.length && new Set(types).size === 1) apply(mapSet, map, [name, types[0]!])',
      },
    ],
    tests: [test],
  },
  {
    name: 'the prover does not assume the variant declares the field written',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '  return [...variant, ...parents]',
        replace: '  return [...parents]',
      },
    ],
    tests: [test, sweep],
  },
  {
    name: 'the prover asks nothing of a write whose Schema it does not read',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '      // No goal would say what the Schema asks of a field the solver does not read.\n      if (info === undefined) {\n        throw unsupported(`a write to "${named}"',
        replace:
          '      // No goal would say what the Schema asks of a field the solver does not read.\n      if (info === undefined) return []\n      if (info === undefined) {\n        throw unsupported(`a write to "${named}"',
      },
    ],
    tests: [test, sweep],
    survives:
      'The tests reach it (a draft its variants give two Schemas), and with the guard gone the solver is asked no goal there yet the verdict is still not True (probed); a decided False of Tier 3 stands over the solver, which is the likely reason. Before #715 a tag written alone reached it with no Tier 3 refutation; that write now proves (union-tag-write-715.test.ts). The throw also narrows `info` for the goals below it.',
  },
  {
    name: 'the checker takes a literal with a key its Schema does not declare',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: "      onExcessProperty: 'error',\n",
        replace: "      onExcessProperty: 'ignore',\n",
      },
    ],
    tests: [test],
    survives:
      "every literal a reader asks of a write is first stored by the writer's plan (`storesExactly`), which leaves out a key its place does not declare (#915), so no value reaching the excess-property check holds one while the plan is right; the check guards the plan, whose own mutations write-declared.mutations.ts kills. The literal case it once decided is asked as stored in write-literal-stored.test.ts",
  },
  {
    name: 'the solver holds a tagged union as a token',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: '  if (present.length > 1 && readVariants(present, segments, flags, shape, element)) {',
        replace: '  if (false) {',
      },
    ],
    tests: [test],
  },
  {
    name: "a variant's field holds a value whatever the tag",
    edits: [
      {
        file: '../src/prove/lowerContext.ts',
        find: '    solver.add(z3.Or(anyOf(above), flagVar(flag).eq(z3.Not(owned))))\n',
        replace: '    void owned\n',
      },
    ],
    tests: [test],
  },
]
