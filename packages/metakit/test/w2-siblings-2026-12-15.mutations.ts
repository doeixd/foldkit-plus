/**
 * Mutation specification for W2 fix F reopening (H1) and sibling fixes (H2–H5, L1–L2).
 */
const siblingTests = ['packages/metakit/test/w2-siblings-2026-12-15.test.ts']

export default [
  {
    name: 'H1: ForeignRewriteEvidence exposes its record under an own symbol property again',
    edits: [
      {
        file: '../src/ops/lawsForeign.ts',
        find: 'const inspectEvidence = (value: unknown): EvidenceRecord | undefined =>\n  value instanceof ForeignRewriteEvidence ? evidenceRecords.get(value) : undefined',
        replace:
          "const LEAKED = Symbol('metakit/ForeignRewriteEvidence.record')\nconst inspectEvidence = (value: unknown): EvidenceRecord | undefined =>\n  value instanceof ForeignRewriteEvidence && Object.hasOwn(value, LEAKED)\n    ? (Reflect.get(value, LEAKED) as EvidenceRecord)\n    : undefined",
      },
      {
        file: '../src/ops/lawsForeign.ts',
        find: '    Object.freeze(this)\n    evidenceRecords.set(this, record)',
        replace:
          '    Object.defineProperty(this, LEAKED, { value: record })\n    Object.freeze(this)',
      },
    ],
    tests: siblingTests,
  },
  {
    name: 'H2a: unionConditions treats undefined-only unions as admitting explicit null',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: '  const explicitNull = admitsExplicitNull(ast)',
        replace: '  const explicitNull = true',
      },
    ],
    tests: siblingTests,
  },
  {
    name: 'H2b: shapeConditions accepts Schema.Option without guarding',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: "  if (Option.isSome(optionInner(ast))) return unsupported('Option shape')",
        replace: '  if (Option.isSome(optionInner(ast))) return () => []',
      },
    ],
    tests: siblingTests,
  },
  {
    name: 'H2c: shapeConditions treats Schema.Undefined as explicit null',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: '  if (SchemaAST.isNull(ast)) return target => [Node.Call({ op: isNullOp, args: [target] })]',
        replace:
          '  if (SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast)) return target => [Node.Call({ op: isNullOp, args: [target] })]',
      },
    ],
    tests: siblingTests,
  },
  {
    name: 'H3: astFitsType trusts empty Schema.Struct({}) as an object AST',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: '      return members.every(\n        m =>\n          SchemaAST.isObjects(m) &&\n          (m.propertySignatures.length > 0 || m.indexSignatures.length > 0),\n      )',
        replace: '      return members.every(SchemaAST.isObjects)',
      },
    ],
    tests: siblingTests,
  },
  {
    name: 'H4a: expandDerived gates admission only on returns === number',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: '        if (!isGuaranteedAdmitted(guardedBody)) {',
        replace:
          "        if (derivedOp.descriptor.returns === 'number' && !isGuaranteedAdmitted(guardedBody)) {",
      },
    ],
    tests: siblingTests,
  },
  {
    // isAdmittedValue reads the held-value screen's walk (W12 item 69 phase 0), so the
    // plain-object step it skips is that walk's.
    name: 'H4b: isAdmittedValue skips checking fields inside plain object literals',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (isPlainObject(value)) {\n    for (const key of Object.keys(value)) {\n      const refused = refusedForEqualityInner(at, value[key], seen, finite)',
        replace:
          '  if (isPlainObject(value)) {\n    for (const key of [] as Array<string>) {\n      const refused = refusedForEqualityInner(at, value[key], seen, finite)',
      },
    ],
    tests: siblingTests,
  },
  {
    name: 'H5: isAdmittedAst treats plain Schema.String as NUL-free',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: '        isText(member) ||',
        replace: '        SchemaAST.isString(member) ||',
      },
    ],
    tests: siblingTests,
  },
  {
    name: 'L1a: buildCall checks Type optionality instead of encoded optionality for omission',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '      if (encodedOptional) {',
        replace: '      if (optional) {',
      },
    ],
    tests: siblingTests,
  },
  {
    name: 'L1b: buildCall ignores decoding defaults when an optional parameter is omitted',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '        if (decodeOmitted !== undefined) {',
        replace: '        if (false && decodeOmitted !== undefined) {',
      },
    ],
    tests: siblingTests,
  },
  {
    name: 'L2: tagged-union guard skips rec.get object check over Unknown paths',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: "    const tag = nodeFitsType(target, 'object')\n      ? terms.project(selfAt(['_tag']), target)\n      : Node.Call({ op: getOp, args: [target, Node.Lit({ value: '_tag' })] })",
        replace: "    const tag = terms.project(selfAt(['_tag']), target)",
      },
    ],
    tests: siblingTests,
  },
]
