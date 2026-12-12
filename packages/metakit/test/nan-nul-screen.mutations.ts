const tests = ['packages/metakit/test/nan-nul-screen.test.ts']

export default [
  {
    name: 'nullSafe screens only NUL and not NaN',
    edits: [
      {
        file: '../src/ops/eq.ts',
        find: "    Node.refusedForEquality('eq.is', args) ??\n    sameValue(args[0], args[1]),",
        replace:
          "    (Node.holdsNul(args) ? Node.unportable('eq.is') : sameValue(args[0], args[1])),",
      },
    ],
    tests,
  },
  {
    name: 'eq.in drops the equality refusal screen',
    edits: [
      {
        file: '../src/ops/eq.ts',
        find: "    const badNeedle = Node.refusedForEquality('eq.in', needle)\n    if (badNeedle !== undefined) return badNeedle\n    if (!Array.isArray(haystack)) return Node.illTyped('eq.in', 'an array of candidates', haystack)\n    const badHaystack = Node.refusedForEquality('eq.in', haystack)\n    if (badHaystack !== undefined) return badHaystack\n",
        replace:
          "    if (!Array.isArray(haystack)) return Node.illTyped('eq.in', 'an array of candidates', haystack)\n",
      },
    ],
    tests,
  },
  {
    name: 'matchArm drops the NUL subject screen',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: "  if (matchHoldsNul(target)) return { value: Node.unportable('match') }\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'checkCases drops the NUL case label check',
    edits: [
      {
        file: '../src/exprMatch.ts',
        find: '  if (nul !== undefined) return nul\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'OrderedEnum.make drops the NUL value check',
    edits: [
      {
        file: '../src/domain/orderedEnum.ts',
        find: `    if (v.includes('\\u0000')) {
      throw new Error(
        \`[metakit] OrderedEnum.make: value \${JSON.stringify(v)} holds a NUL character, which Postgres cannot store\`,
      )
    }\n`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'holdsNoNulText accepts any Schema.Number as portable for reflexive equality',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: '        isFiniteNumber(member) ||\n        SchemaAST.isBoolean(member) ||',
        replace: '        SchemaAST.isNumber(member) ||\n        SchemaAST.isBoolean(member) ||',
      },
    ],
    tests,
  },
  {
    name: 'Abstract resolveMatchArm drops the NUL subject screen',
    edits: [
      {
        file: '../src/abstract/matches.ts',
        find: '  if (Node.holdsNul([value])) return Option.none()\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Prove lower Match drops the NUL subject refusal',
    edits: [
      {
        file: '../src/prove/lowerNode.ts',
        find: '        const nul = z3.And(z3.Not(target.refused), z3.Not(target.isNull), nulOf(on))',
        replace: '        const nul = never',
      },
    ],
    tests,
  },
]
