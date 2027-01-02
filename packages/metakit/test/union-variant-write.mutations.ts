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
        find: 'problem = variantProblem(before, computedValue, write.variant)',
        replace: 'problem = Option.none()',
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
    name: 'Pairs drops the tag read that decides a variant write',
    edits: [
      {
        file: '../src/transitionWrites.ts',
        find: '    ...variantReads(transition),\n',
        replace: '',
      },
    ],
    tests: [test],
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
        find: 'raw = oneOfAsts(choices)',
        replace:
          "if (choices.some(type => type !== choices[0])) return { kind: 'undeclared' }\n    raw = oneOfAsts(choices)",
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
        find: '      if (info === undefined) {\n        throw unsupported(`a write to "${named}"',
        replace:
          '      if (info === undefined) continue\n      if (info === undefined) {\n        throw unsupported(`a write to "${named}"',
      },
    ],
    tests: [test, sweep],
  },
  {
    name: 'an ordinary emit accepts an undeclared nested key',
    edits: [
      {
        file: '../src/storesExactly.ts',
        find: "      onExcessProperty: 'error',\n",
        replace: "      onExcessProperty: 'ignore',\n",
      },
    ],
    tests: ['packages/metakit/test/declared-emits-proof.test.ts'],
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
