/**
 * Row 78's shapes (`shapes` in `conformanceSamples.ts`): each mutation takes
 * one shape out of one generated test's draw, and that test's zero-count
 * check must find it; the rest revert a fix a shape found.
 * `pnpm mutate packages/metakit/test/shapes.mutations.ts`
 */
const test = (name: string) => 'packages/metakit/test/' + name + '.test.ts'

export default [
  {
    name: 'the operator sweep draws no list of lists',
    edits: [
      {
        file: '../src/conformanceSamples.ts',
        find: '  ...shapes.listOfLists.values\n',
        replace: '  ...[]\n',
      },
    ],
    tests: [test('conformance')],
  },
  {
    name: "the operator sweep draws no day at the calendar's ends",
    edits: [
      {
        file: '../src/conformanceSamples.ts',
        find: '[...shapes.calendarEnds.days, ...shapes.calendarEnds.months]',
        replace: '[]',
      },
    ],
    tests: [test('conformance')],
  },
  {
    name: "reader agreement draws no day or month count at the calendar's ends",
    edits: [
      {
        file: './support/generate.ts',
        find: '    ...days.map(day => ({ ...base, day })),',
        replace: '    ...[].map(day => ({ ...base, day })),',
      },
      {
        file: './support/generate.ts',
        find: '    ...months.map(month => ({ ...base, months: month })),',
        replace: '    ...[].map(month => ({ ...base, months: month })),',
      },
    ],
    tests: [test('reader-agreement')],
  },
  {
    name: 'reader agreement reads no key holding a delimiter',
    edits: [
      {
        file: './support/generate.ts',
        find: 'return pick([$[dotted], $[escaped], $[root], $.p.q])',
        replace: 'return $.int',
      },
      {
        file: './support/generate.ts',
        find: '        mark(shapes.delimiterKey)\n',
        replace: '',
      },
    ],
    tests: [test('reader-agreement')],
  },
  {
    name: 'the guards draw no branch untaken under a null condition',
    edits: [
      {
        file: './support/generateTransitions.ts',
        find: '        mark(shapes.untakenBranch)\n        mark(shapes.pastSafeRange)\n        return Opt.getOrElse(\n          Expr.when(Ord.gt($.state.nn, 0), { then: pick(pastSafe), else: pick(pastSafe) }),\n          pick([0, 1]),\n        )',
        replace: '        return Expr.lit(pick([0, 1]))',
      },
    ],
    tests: [test('guard-conformance')],
  },
  {
    name: 'the goals hold no key holding a delimiter',
    edits: [
      {
        file: './goal-conformance.test.ts',
        find: 'return [Ord.lte($[dotted], $.p.q), shape]',
        replace: 'return [Ord.lte($.x, $.x), undefined]',
      },
    ],
    tests: [test('goal-conformance')],
  },
  {
    name: 'the machines read and write no key holding a delimiter',
    edits: [
      {
        file: './support/generateTransitions.ts',
        find: '        mark(shapes.delimiterKey)\n        return pick([$.state[dotted], $.state.p.q])',
        replace: '        return $.state.n0',
      },
      {
        file: './support/generateTransitions.ts',
        find: "  'o',\n  dotted,\n]",
        replace: "  'o',\n]",
      },
    ],
    tests: [test('machine-conformance')],
  },
  {
    name: "the invariant goals hold no day at the calendar's ends",
    edits: [
      {
        file: './prove-invariant-conformance.test.ts',
        find: '    const shape = pick(goalShapes)\n',
        replace: '    const shape = pick(goalShapes.filter(each => each !== row78.calendarEnds))\n',
      },
    ],
    tests: [test('prove-invariant-conformance')],
  },
  {
    name: 'the policies read no key holding a delimiter',
    edits: [
      {
        file: './support/generatePolicies.ts',
        find: '        mark(shapes.delimiterKey)\n        return Ord.lt(row[dotted], row.p.q)',
        replace: '        return Ord.lt(row.a, row.b)',
      },
      {
        file: './support/generatePolicies.ts',
        find: '        mark(shapes.delimiterKey)\n        return Eq.equals(row[dotted], row.p.q)',
        replace: '        return Eq.equals(row.a, row.b)',
      },
    ],
    tests: [test('policy-conformance')],
  },
  {
    name: 'the SQL sweep holds no list of lists',
    edits: [
      {
        file: './sql-parity-rows.test.ts',
        find: '      [[], []],\n      [[1, null]],\n      [\n        [1, null],\n        [2, 3],\n      ],\n      [[1], [2], [3]],\n',
        replace: '',
      },
    ],
    tests: [test('sql-parity-rows')],
  },
  {
    name: 'the CHECK rules read no column named as json_each names its own',
    edits: [{ file: './check-conformance.test.ts', find: '      () => $[named],\n', replace: '' }],
    tests: [test('check-conformance')],
  },
  {
    name: 'the readiness parameters hold no control text',
    edits: [
      {
        file: './readiness-conformance.test.ts',
        find: '  s: [...texts, ...controls],',
        replace: '  s: [...texts],',
      },
    ],
    tests: [test('readiness-conformance')],
  },
  {
    name: 'the aggregate parts hold no count past the safe range',
    edits: [
      {
        file: './drizzle-aggregate.test.ts',
        find: '        n: pick([-5, -1, 0, 1, 2, 3, 7, 10, ...pastSafe]),',
        replace: '        n: pick([-5, -1, 0, 1, 2, 3, 7, 10]),',
      },
    ],
    tests: [test('drizzle-aggregate')],
  },
  {
    name: 'the judge sweep counts no branch untaken under a null condition',
    edits: [
      {
        file: './reader-agreement.test.ts',
        find: '    drawn.drew(...held)\n    const full',
        replace:
          '    drawn.drew(...[...held].filter(shape => shape !== shapes.untakenBranch))\n    const full',
      },
    ],
    tests: [test('reader-agreement')],
  },
  {
    name: 'the functions count no list of lists',
    edits: [
      {
        file: './support/generateTransitions.ts',
        find: "      ['count(grid)', shapes.listOfLists, p => Arr.count(p.grid)],\n",
        replace: '',
      },
    ],
    tests: [test('transition-conformance')],
  },
  {
    name: 'the day transitions write no literal read back',
    edits: [
      {
        file: './support/generateDayTransitions.ts',
        find: "Expr.lit(pick([...readBack, 'ab', 'abc', 'c']))",
        replace: "Expr.lit(pick(['ab', 'abc', 'c']))",
      },
    ],
    tests: [test('transition-conformance')],
  },
  {
    name: 'the day states hold no null list',
    edits: [
      {
        file: './support/generateDayTransitions.ts',
        find: '  return drawn\n}',
        replace: '  return drawn.map(s => (s.xs === null ? { ...s, xs: [] } : s))\n}',
      },
    ],
    tests: [
      test('transition-conformance'),
      test('guard-conformance'),
      test('machine-conformance'),
      test('pairs-conformance'),
    ],
  },
  {
    name: 'the day guards count no null container',
    edits: [
      {
        file: './guard-conformance.test.ts',
        find: '    for (const g of sweep) drawn.drew(...g.guardShapes)',
        replace:
          '    for (const g of sweep) drawn.drew(...[...g.guardShapes].filter(shape => shape !== shapes.nullContainer))',
      },
    ],
    tests: [test('guard-conformance')],
  },
  {
    name: 'the pair sweeps count no branch untaken under a null condition',
    edits: [
      {
        file: './pairs-conformance.test.ts',
        find: '  for (const g of sweep) drawn.drew(...g.shapes)',
        replace:
          '  for (const g of sweep) drawn.drew(...[...g.shapes].filter(shape => shape !== row78.untakenBranch))',
      },
    ],
    tests: [test('pairs-conformance')],
  },
  {
    name: 'the CHECK rules read no day, list of lists or untaken branch',
    edits: [
      {
        file: './check-conformance.test.ts',
        find: 'random.random() < 0.4 ? twice.pipe(Expr.refine($ => shapedRuleOf(random, $))) : twice',
        replace: 'twice',
      },
    ],
    tests: [test('check-conformance')],
  },
  {
    name: 'the readiness queries count no null container',
    edits: [
      {
        file: './readiness-conformance.test.ts',
        find: '          held.add(shapes.nullContainer)\n',
        replace: '',
      },
    ],
    tests: [test('readiness-conformance')],
  },
  {
    name: 'the aggregate filters hold no control text',
    edits: [
      {
        file: './drizzle-aggregate.test.ts',
        find: "        t: pick(['', 'ab', ...controls]),",
        replace: "        t: pick(['', 'ab']),",
      },
    ],
    tests: [test('drizzle-aggregate')],
  },
  {
    name: 'the SQL shape rows hold no null list',
    edits: [
      {
        file: './sql-shapes.test.ts',
        find: '  nums: pick([null, null, [], [1], [0, 7]]),',
        replace: '  nums: pick([[], [1], [0, 7]]),',
      },
    ],
    tests: [test('sql-shapes')],
  },
  {
    name: 'the Drizzle filters over json_each columns are not counted',
    edits: [
      {
        file: './sql-parity-rows.test.ts',
        find: '    const filtered = counted(\n      boolTerms.filter(expr =>',
        replace: '    const filtered = counted(\n      [boolTerms[0]!].slice(1).filter(expr =>',
      },
    ],
    tests: [test('sql-parity-rows')],
  },
  // The review of Policy found it (787ec886f fixed it); the policy sweep now draws Option fields.
  {
    name: 'a witness holds an Option field as null or its bare value (the policy sweep)',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: 'flat[name] = read(info.segments)',
        replace:
          'flat[name] = ((v: unknown) => (Option.isOption(v) ? Option.getOrNull(v) : v))(read(info.segments))',
      },
    ],
    tests: [test('policy-conformance')],
  },
  {
    name: 'the policies read no field held as an Option',
    edits: [
      {
        file: './support/generatePolicies.ts',
        find: '    mark(shapes.optionField)\n    return pick([row.op, row.opn])',
        replace: '    return pick([row.op, row.opn])',
      },
    ],
    tests: [test('policy-conformance')],
  },
  {
    name: 'the invariant goals hold no record held as an Option',
    edits: [
      {
        file: './prove-invariant-conformance.test.ts',
        find: '    const shape = pick(goalShapes)\n',
        replace: '    const shape = pick(goalShapes.filter(each => each !== row78.optionField))\n',
      },
    ],
    tests: [test('prove-invariant-conformance')],
  },
  // Found by the day sweep (seed 20261302): `grid := append(grid, [11])` into Array(Array(Int 0..10)).
  {
    name: 'the solver asks nothing of a list field’s elements',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: 'if (present(info.ast).some(SchemaAST.isArrays) && !admitsEveryValue(info.ast)) {',
        replace: 'if (false) {',
      },
    ],
    tests: [test('transition-conformance')],
  },
  {
    name: 'the solver says an element fits an integer list without its integer check',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: 'sayable(elementAst, kind, element))\n  if (!said) throw listUndecided()\n',
        replace: 'sayable(elementAst, kind, element))\n',
      },
    ],
    tests: [test('transition-conformance')],
  },
  // The review of Pairs found it (cc0bd1e92 fixed it); the pair sweep now draws its shape.
  {
    name: 'steady trusts a literal set evaluation refuses to read back (the pair sweep)',
    edits: [
      {
        file: '../src/transitionWrites.ts',
        find: "(!touches(read, [field]) && Node.$is('Path')(body)) || Facts.cannotRefuse(body)",
        replace:
          "(!touches(read, [field]) && Node.$is('Path')(body)) || Node.$is('Lit')(body) || Facts.cannotRefuse(body)",
      },
    ],
    tests: [test('pairs-conformance')],
  },
  // Found by the machine sweep once these shapes moved its draws: a number written into
  // Union(Int, String) was proved to fit.
  {
    name: 'the solver proves any write into a union fits',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '        ...unionFits(info, write.value, shape),\n',
        replace: '',
      },
    ],
    tests: [test('prove-union-write')],
  },
  // A computed write into a union is checked against its members (the OrderedEnum proof).
  {
    name: 'the solver takes a union member without asking its goals',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: 'return [goals.length === 0 ? lit(true) : goals.reduce((all, goal) => call(andOp, all, goal))]',
        replace: 'return [lit(true)]',
      },
    ],
    tests: [test('prove-union-write')],
  },
  {
    name: 'a set of literals of one kind is asked of its members, whose kind a coalesce of null hides',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: " || (info.literals.length > 0 && info.sort !== 'other')) return []",
        replace: ') return []',
      },
    ],
    tests: [test('prove-union-write')],
  },
  // Machine #94 of seed 20261207: `mix := -input.i` into Union(Int, String) was proved.
  {
    name: 'a number that may be a fraction is said to fit an integer member',
    edits: [
      {
        file: '../src/prove/fitsKinds.ts',
        find: '(!isInteger(member) || isAlwaysInteger(value))',
        replace: 'true',
      },
    ],
    tests: [test('prove-union-write')],
  },
  {
    name: 'the transition sweep writes no null onto the optional key o',
    edits: [
      {
        file: './support/generateTransitions.ts',
        find: '      // At depth 2, nn copied where it is null, onto a key the state may hold; it draws\n      // nothing more, so the transitions after it keep their draws.\n      if (depth !== 2)',
        replace: '      if (true)',
      },
    ],
    tests: [test('transition-conformance')],
  },
  // `o := nn` into optionalKey(Int), from { o: 5 } with nn null, writes { o: null }.
  {
    name: 'null written onto an optional key fits whether the state holds the key or not',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: '  return byWrite[info.nullWrite]()',
        replace: '  return info.flags.length > 0 || byWrite[info.nullWrite]()',
      },
    ],
    tests: [test('transition-conformance')],
  },
  // Found by drawing the past-range shape: num.mulScaled(0, -(2^60), 0) is refused by evaluation.
  {
    name: 'the solver reads num.mulScaled of an operand past the safe range as answering',
    edits: [
      {
        file: '../src/prove/lowerOpsNum.ts',
        find: 'const operandUnsafe = z3.Or(unsafe(left), unsafe(right))',
        replace: 'const operandUnsafe = z3.Bool.val(false)',
      },
    ],
    tests: [test('conformance')],
  },
  {
    name: 'reader agreement reads no list known in part',
    edits: [
      {
        file: './support/generate.ts',
        find: '        mark(shapes.partialList, env.points.length > 0)\n        return Eq.is($.points, pick(pointLists))',
        replace: '        return Eq.is($.items, $.items)',
      },
      {
        file: './support/generate.ts',
        find: '              mark(shapes.partialList, env.points.length > 0)\n              return Arr.any($.points',
        replace: '              return Arr.any($.items',
      },
    ],
    tests: [test('reader-agreement')],
  },
  // Found by the outside review of row 79: `{ rows: [{}] }` was read as a whole list.
  {
    name: 'a list known in part is read as wholly known (the reader agreement sweep)',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: '  if (Array.isArray(value)) return listWhole(value, ast)',
        replace: '  if (Array.isArray(value)) return elementAsts(ast)(0) !== undefined',
      },
    ],
    tests: [test('reader-agreement')],
  },
  {
    name: 'the transition sweep draws no whole record copied into one that checks more',
    edits: [
      {
        file: './support/generateTransitions.ts',
        find: "  choice<Range>('Struct(Literals(0, 1), Int)', shapes.structCopy.target),\n",
        replace: '',
      },
    ],
    tests: [test('transition-conformance')],
  },
  {
    name: "Prove.fn's shape sweep returns no record whole as one that checks more",
    edits: [
      {
        file: './support/generateTransitions.ts',
        find: "      ['w.lo, of w returned as Struct(Literals(0, 1), Int)', shapes.structCopy, p => p.w.lo],\n",
        replace: '',
      },
    ],
    tests: [test('transition-conformance')],
  },
  // Found by the outside review of row 79: `r := s` was proved where `r`'s fields check what `s`'s do not.
  {
    name: "the solver asks nothing of a whole record copy's fields (the transition and function sweeps)",
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "  if (root.sort !== 'struct' || !Node.$is('Path')(value)) return []",
        replace: '  return []',
      },
    ],
    tests: [test('transition-conformance')],
  },
  {
    name: 'reader agreement reads no related rows known in part',
    edits: [
      {
        file: './support/generate.ts',
        find: '        mark(shapes.partialRelated)\n        return Relation.count($.owner, follows())',
        replace: '        return Arr.count($.items)',
      },
      {
        file: './support/generate.ts',
        find: '              mark(shapes.partialRelated)\n',
        replace: '',
      },
    ],
    tests: [test('reader-agreement')],
  },
  // #755: the prover took a 'one' or 'optional' relation to hold at most one row.
  {
    name: "reader agreement draws only the 'many' relation",
    edits: [
      {
        file: './support/generate.ts',
        find: '    const relation = Follows[turn++ % Follows.length]!',
        replace: "    const relation = Follows.find(each => each.cardinality === 'many')!",
      },
    ],
    tests: [test('reader-agreement')],
  },
  // Found by the outside review of row 79: `{ "<follows": { whole: true } }` folded to a refusal.
  {
    name: 'a related-rows record known in part is read as held (the reader agreement sweep)',
    edits: [
      {
        file: '../src/ops/rows.ts',
        find: "      if (inPart && isRecord(slot) && (slot['rows'] === undefined || slot['whole'] === undefined))",
        replace: '      if (false)',
      },
    ],
    tests: [test('reader-agreement')],
  },
  {
    name: 'a row counts as whole whatever related rows it holds (the reader agreement sweep)',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: '  if (!relatedWhole(value)) return false\n',
        replace: '',
      },
    ],
    tests: [test('reader-agreement')],
  },
  {
    name: 'the transition sweep writes no field some variants lack',
    edits: [
      {
        file: './support/generateVariantTransitions.ts',
        find: "const fieldTargets: ReadonlyArray<Target> = ['draft', 'draft', 'round', 'tag', 'seen', 'n']",
        replace: "const fieldTargets: ReadonlyArray<Target> = ['tag', 'seen', 'n']",
      },
    ],
    tests: [test('transition-conformance')],
  },
  {
    name: 'the transition sweep writes no tag alone',
    edits: [
      {
        file: './support/generateVariantTransitions.ts',
        find: "const fieldTargets: ReadonlyArray<Target> = ['draft', 'draft', 'round', 'tag', 'seen', 'n']",
        replace:
          "const fieldTargets: ReadonlyArray<Target> = ['draft', 'draft', 'round', 'seen', 'n']",
      },
    ],
    tests: [test('transition-conformance')],
  },
  {
    name: 'a tag written alone that changes the variant goes through (the transition sweep)',
    edits: [
      {
        file: '../src/writeStepChecks.ts',
        find: 'if (Option.isSome(held) && !Object.is(held.value, value)) {',
        replace: 'if (false) {',
      },
    ],
    tests: [test('transition-conformance')],
  },
  {
    name: 'a write to a field the variant held lacks goes through (the transition sweep)',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: '    if (Option.isSome(variant)) return Result.fail(variant.value)\n',
        replace: '',
      },
    ],
    tests: [test('transition-conformance')],
  },
  {
    name: 'the SQL shape sweep counts no struct read whole',
    edits: [
      {
        file: './sql-shapes.test.ts',
        find: 'if (structTerms.includes(expr) && !selects(expr))',
        replace: 'if (false)',
      },
    ],
    tests: [test('sql-shapes')],
  },
  {
    name: 'the SQL shape sweep draws no integer column at the safe edge',
    edits: [
      {
        file: './sql-shapes.test.ts',
        find: 'pickEdge([null, 0, 7, -3, ...shapes.negatedFactor.values])',
        replace: 'pickEdge([null, 0, 7, -3])',
      },
    ],
    tests: [test('sql-shapes')],
  },
]
