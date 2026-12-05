/**
 * Mutation specification for W2 r4 findings A–G:
 * - A: SQL empty-list `eq.among` propagates needle refusal via `absorb`
 * - B: guarded `Fn` call allows omitting an optional-key parameter and keeps it absent in whole `params`
 * - C: guarded `Fn` call refuses a symbolic argument for an optional parameter that does not admit null
 * - D: guarded `Fn` call enforces primitive/element types and rejects unverified non-empty struct arguments
 * - E: `expandDerived` keeps a numeric call unexpanded when its body may yield a non-finite number
 * - F: `ForeignRewriteEvidence` constructor rejects calls without the module-private token
 * - G: guarded `Fn` call evaluates an unused argument that may refuse
 */
const sqlTests = ['packages/metakit/test/w2-r4-sql.test.ts']
const guardTests = ['packages/metakit/test/w2-r4-guard.test.ts']
const expansionTests = ['packages/metakit/test/w2-r4-expansion.test.ts']
const evidenceTests = ['packages/metakit/test/w2-r4-evidence.test.ts']

export default [
  {
    name: 'A: empty-list eq.among drops needle refusal in SQL',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: "      return absorb('eq.among', [args[0]!], ctx, inner =>\n        Result.map(inner.lower(args[0]!), () => q`FALSE`),\n      )",
        replace: '      return Result.map(ctx.lower(args[0]!), () => q`FALSE`)',
      },
    ],
    tests: sqlTests,
  },
  {
    name: 'B: guarded Fn call rejects an omitted optional-key parameter',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '      if (optional) {\n        omittedParams.add(name)',
        replace: '      if (false && optional) {\n        omittedParams.add(name)',
      },
    ],
    tests: guardTests,
  },
  {
    name: 'B2: whole-params ensures includes omitted optional keys as null',
    edits: [
      {
        file: '../src/fnSubstitute.ts',
        find: '          if (omittedParams.has(name)) continue',
        replace: '          if (false && omittedParams.has(name)) continue',
      },
    ],
    tests: guardTests,
  },
  {
    name: 'C: guarded Fn call allows a symbolic argument for a non-nullable optional parameter',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '    if (optional && !plan.admitsExplicitNull) {',
        replace: '    if (false && optional && !plan.admitsExplicitNull) {',
      },
    ],
    tests: guardTests,
  },
  {
    name: 'D: parameter guard skips runtime primitive type check on Unknown path',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: "        : [Node.Call({ op: startsWithOp, args: [target, Node.Lit({ value: '' })] })]",
        replace: '        : []',
      },
    ],
    tests: guardTests,
  },
  {
    name: 'D2: parameter guard allows unverified non-empty struct argument',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: "      if (!taggedMember && fields.length > 0 && !nodeFitsType(target, 'object')) {",
        replace:
          "      if (false && !taggedMember && fields.length > 0 && !nodeFitsType(target, 'object')) {",
      },
    ],
    tests: guardTests,
  },
  {
    name: 'E: expandDerived expands numeric body that may yield non-finite value',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: "        if (derivedOp.descriptor.returns === 'number' && !isGuaranteedFinite(guardedBody)) {",
        replace:
          "        if (false && derivedOp.descriptor.returns === 'number' && !isGuaranteedFinite(guardedBody)) {",
      },
    ],
    tests: expansionTests,
  },
  {
    name: 'F: ForeignRewriteEvidence constructor accepts calls without the private token',
    edits: [
      {
        file: '../src/ops/lawsForeign.ts',
        find: '    if (token !== EVIDENCE_TOKEN) {',
        replace: '    if (false && token !== EVIDENCE_TOKEN) {',
      },
    ],
    tests: evidenceTests,
  },
  {
    name: 'G: guarded Fn call drops unused refusing argument',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: "    if (conditions.length === before && !Node.$is('Path')(argNode) && !cannotRefuse(argNode)) {",
        replace:
          "    if (false && conditions.length === before && !Node.$is('Path')(argNode) && !cannotRefuse(argNode)) {",
      },
    ],
    tests: guardTests,
  },
]
