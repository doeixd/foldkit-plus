/**
 * Mutations proving W12 item 67's differential law and round-trip laws can
 * fail: each breaks one reader, the reference, the plan's write, or the law's
 * own shape draw, and the law must go red.
 *
 * Run: `pnpm mutate packages/metakit/test/item67-law.mutations.ts`
 */
const tests = ['packages/metakit/test/item67-law.test.ts']

export default [
  {
    name: 'extend an invariant to a value outside its declared domain',
    edits: [{ file: './support/holdLaw.ts', find: 'covers(c.schema)(c.env)', replace: 'true' }],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: 'skip the checker even on the declared form',
    edits: [{ file: './support/holdLaw.ts', find: 'covers(c.schema)(c.env)', replace: 'false' }],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: 'claim a covered predicate always holds regardless of its evaluation',
    edits: [
      {
        file: './support/holdLaw.ts',
        find: 'abstractOutcome(c.schema, predicate)',
        replace:
          "c.family === 'undeclaredOption' ? value(true) : abstractOutcome(c.schema, predicate)",
      },
    ],
    tests,
  },
  {
    name: 'accept unrelated opaque answers when logical equality refuses',
    edits: [
      {
        file: './support/holdLaw.ts',
        find: 'return Object.is(want.value, got.value)',
        replace: 'return true',
      },
    ],
    tests,
  },
  {
    name: 'the differential law distinguishes a whole list from its rows',
    edits: [
      {
        file: '../src/ops/sameAnswer.ts',
        find: 'return [filled(length, i => field(rows, i)), false]',
        replace: 'return [filled(length, i => field(rows, i)), !Array.isArray(value)]',
      },
    ],
    tests: [...tests, 'packages/metakit/test/list-membership.test.ts'],
  },
  {
    name: "residualize puts a list's refusal in place of its read, for an operator that reads one row",
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: 'isKeptGiven && index === 0',
        replace: 'false',
      },
    ],
    tests: ['packages/metakit/test/list-by-rows.test.ts'],
  },
  {
    name: 'a kept pipeline starts its fold without the outer environment',
    edits: [
      {
        file: '../src/keptPipeline.ts',
        find: 'fold: initFoldOver(fold, currentEntries, outerEnv)',
        replace: 'fold: initFoldOver(fold, currentEntries, undefined)',
      },
    ],
    tests,
  },
  {
    name: 'Visible publishes null where a kept pipeline answered',
    edits: [
      {
        file: '../src/journalVisibleKept.ts',
        find: "      if (outcome._tag === 'Value') {\n        putOwn(out, k, outcome.value)",
        replace: "      if (outcome._tag === 'Value') {\n        putOwn(out, k, null)",
      },
    ],
    tests: [...tests, 'packages/metakit/test/visible-source.test.ts'],
  },
  {
    name: 'evaluation stops refusing a NaN inside a record an equality reads',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: 'return refusedForEqualityInner(at, value, new Set(), equalityScalar, hasNoOneList)',
        replace:
          'return refusedForEqualityInner(at, value, new Set(), (at, v) => Number.isNaN(v) ? undefined : equalityScalar(at, v), hasNoOneList)',
      },
    ],
    tests,
  },
  {
    name: "the plan's write stores a logical null verbatim at an Option place",
    edits: [
      {
        file: '../src/absenceWrite.ts',
        find: "    case 'none':\n      return Option.none()",
        replace: "    case 'none':\n      return null",
      },
    ],
    tests,
  },
  {
    name: 'the law stops drawing the twin-Schema shape',
    edits: [
      {
        file: 'support/holdLawCases.ts',
        find: '      shapes: [table.twinSchemas],',
        replace: '      shapes: [],',
      },
    ],
    tests,
  },
  {
    name: "the compiled find with no projection reads its element without the element's plan (#805)",
    edits: [
      {
        file: '../src/compileRows.ts',
        find: 'overElement(scope, rows.binder, rowAsts, inner => body(inner, node => node, rowAsts))',
        replace:
          "overElement(scope, rows.binder, id === 'find' && !test ? [] : rowAsts, inner => body(inner, node => node, rowAsts))",
      },
    ],
    tests: [...tests, 'packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: 'evaluation opens an Effect Option where the Schema declares none (#852)',
    edits: [
      {
        file: '../src/loweredOption.ts',
        find: "  if (form === 'value')",
        replace: '  if (false)',
      },
    ],
    tests: [
      'packages/metakit/test/item67-law.test.ts',
      'packages/metakit/test/item67-read.test.ts',
      'packages/metakit/test/observed-domain.test.ts',
    ],
  },
  {
    name: 'the compiled reader reads an Option where the Schema declares none as it is (#852)',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: "        return J.invoke(use(scope.unit, 'declared'), [expr])",
        replace: '        return expr',
      },
    ],
    tests: [
      'packages/metakit/test/item67-law.test.ts',
      'packages/metakit/test/item67-read.test.ts',
      'packages/metakit/test/compiled-transition-option-and-read-once.test.ts',
    ],
  },
  {
    name: 'a path built from a Schema carries no forms (#852)',
    edits: [
      {
        file: '../src/path.ts',
        find: '    forms,\n  })\n  return Object.assign',
        replace: '  })\n  return Object.assign',
      },
    ],
    tests: [
      'packages/metakit/test/item67-law.test.ts',
      'packages/metakit/test/item67-read.test.ts',
    ],
  },
  {
    name: "a rerooted path takes the narrowed Schema's form, dropping the Option it is stored in",
    edits: [
      {
        file: '../src/path.ts',
        find: '    forms.at(-1),',
        replace: '    undefined,',
      },
    ],
    tests: ['packages/metakit/test/custom-discriminant.test.ts'],
  },
  {
    name: 'an artifact drops the forms a path carries',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: '                ...wireForms(path.forms),\n',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: 'a decoded path drops the forms its entry carries',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: '              forms: plan,\n',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: 'a prefixed read drops the forms its child path carries',
    edits: [
      {
        file: '../src/nodePaths.ts',
        find: '        ast: path.ast,\n        ...forms,\n',
        replace: '        ast: path.ast,\n',
      },
    ],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: 'a joined read takes the place as the inner path reads it, not as the outer stores it',
    edits: [
      {
        file: '../src/readFormsJoin.ts',
        find: "place === 'storage' ? inner[from]! : place",
        replace: 'inner[from]!',
      },
    ],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: "a rule read through an Option is prefixed without the place's forms",
    edits: [
      {
        file: '../src/exprRules.ts',
        find: 'Node.prefix(ann[REFINEMENT_ANNOTATION_KEY] as Node.Node, at, place)',
        replace:
          'Node.prefix(ann[REFINEMENT_ANNOTATION_KEY] as Node.Node, at, Node.formsAlong({ segments: at }))',
      },
    ],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: "a built-in check's rule reads its place by the inner Schema, not as the root stores it",
    edits: [
      {
        file: '../src/exprRules.ts',
        find: '...Node.placedForms(place, readForms([], Option.some(ast)).forms),',
        replace:
          '...Node.placedForms([...place.slice(0, -1), formOf(ast)], readForms([], Option.some(ast)).forms),',
      },
    ],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: "Expr.lift prefixes without its path's forms",
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: 'prefixAt(child, { node, ast: Path.astOf(path), ...joinAt(path) })',
        replace:
          "Node.prefix(child, Path.segmentsOf(path), Node.formsAlong(node).map(() => 'storage'))",
      },
    ],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: 'a lifted read drops the forms its child path carries',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: '            ...Node.placedRead(rootForms, path, 1),\n',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: 'a lift says storage for the place its caller has a Schema for',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: 'Node.formsJoined(Node.SLICE_FORMS, Node.formsAlong(outer))',
        replace: "Node.formsJoined(Node.SLICE_FORMS, Node.formsAlong(outer)).map(() => 'storage')",
      },
    ],
    tests: ['packages/metakit/test/artifact-claims.test.ts'],
  },
  {
    name: "a child's input placed under `input` says storage for the struct that holds it",
    edits: [
      {
        file: '../src/machineEachRewrite.ts',
        find: "['storage', 'exact', 'storage']",
        replace: "['storage', 'storage', 'storage']",
      },
    ],
    tests: ['packages/metakit/test/each-nested-keys.test.ts'],
  },
  {
    name: 'a kept countDistinct refuses for a value before the predicate that decides the row (#798)',
    edits: [
      {
        file: '../src/keptTheDistinct.ts',
        find: '  if (state.whereRefusals.size > 0) {\n    return keptRefused(entryAt(state.whereRefusals, 0)[2] as Node.Refusal)\n  }\n  if (state.valueRefusals.size > 0) {\n    return keptRefused(entryAt(state.valueRefusals, 0)[2] as Node.Refusal)\n  }',
        replace:
          '  if (state.valueRefusals.size > 0) {\n    return keptRefused(entryAt(state.valueRefusals, 0)[2] as Node.Refusal)\n  }\n  if (state.whereRefusals.size > 0) {\n    return keptRefused(entryAt(state.whereRefusals, 0)[2] as Node.Refusal)\n  }',
      },
    ],
    tests,
  },
]
