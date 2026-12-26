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
    name: 'the differential law distinguishes a whole list from its rows',
    edits: [
      {
        file: '../src/ops/sameAnswer.ts',
        find: '  const a = listRows(left)',
        replace:
          '  if (Array.isArray(left) !== Array.isArray(right)) return false\n  const a = listRows(left)',
      },
    ],
    tests,
  },
  {
    name: "residualize replaces Arr.with's list operand with a literal, dropping the Schema it writes through",
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: 'isKeptGiven ? [args[0]!, ...visited.slice(1)] : visited',
        replace: 'visited',
      },
    ],
    // conformance.test.ts's `arr.with` case kills it too (a null written at a text element).
    tests: [...tests, 'packages/metakit/test/item67-read.test.ts'],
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
    tests,
  },
  {
    name: 'evaluation stops refusing a NaN inside a record an equality reads',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: 'in a set or list` })\n    }\n    return Number.isNaN(value) ? unordered(at) : undefined',
        replace: 'in a set or list` })\n    }\n    return undefined',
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
        find: '            held(\n              overElement(scope, rows.binder, rowAsts, inner =>',
        replace: '            held(\n              overElement(scope, rows.binder, [], inner =>',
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
        find: '    Node.formsAlong(path.node).at(-1),',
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
        find: "...Node.placedForms(place, { positions: [formOf(ast)], terminal: 'declared' }),",
        replace:
          "...Node.placedForms([...place.slice(0, -1), formOf(ast)], { positions: [formOf(ast)], terminal: 'declared' }),",
      },
    ],
    tests: ['packages/metakit/test/item67-read.test.ts'],
  },
  {
    name: "Expr.lift prefixes without its path's forms",
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: 'prefixAt(child, { node, ast: path.ast, anchor: anchorOf(path, node), resultOf })',
        replace: "Node.prefix(child, path.segments, Node.formsAlong(node).map(() => 'storage'))",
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
        replace: "Node.formsAlong({ segments: ['state', ...outerSegments] })",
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
