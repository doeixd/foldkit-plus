/**
 * Mutation spec for the 2026-12-21 outside reader + security review fixes and
 * confirming review fixes (F1–F6):
 * `pnpm mutate packages/metakit/test/soundness-artifact-decoder-review.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-artifact-decoder-review.test.ts']
const claims = '../src/artifactClaims.ts'
const decode = '../src/artifactDecode.ts'
const kinds = '../src/artifactKinds.ts'
const result = '../src/artifactResult.ts'
const resultChecks = '../src/artifactResultChecks.ts'
const schema = '../src/artifactSchema.ts'
const wire = '../src/artifactWire.ts'
const bundleDecode = '../src/bundleDecode.ts'
const bundleSchema = '../src/bundleSchema.ts'
const codec = '../src/writeHoldsCodec.ts'

export default [
  {
    name: 'H1: recordCallFits skips holdCompatible validation',
    edits: [
      {
        file: resultChecks,
        find: 'if (hold === undefined || !holdCompatible(hold, type)) return false',
        replace: 'if (false) return false',
      },
    ],
    tests,
  },
  {
    name: 'H1: matchFieldPlans allows omit hold without omitNull',
    edits: [
      {
        file: decode,
        find: "          if (entry[1] !== abs.isOption || Boolean(entry[2]) !== (abs.absentWrite === 'omit')) {",
        replace: '          if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'H2: recordCallFits allows option: false on Option field',
    edits: [
      {
        file: resultChecks,
        find: 'if (option !== targetAbsence.isOption) return false',
        replace: 'if (false) return false',
      },
    ],
    tests,
  },
  {
    name: 'H2: recordCallFits ignores struct-level member.checks',
    edits: [
      {
        file: resultChecks,
        find: 'if (!SchemaAST.isObjects(member) || (member.checks ?? []).length > 0) return false',
        replace: 'if (!SchemaAST.isObjects(member)) return false',
      },
    ],
    tests,
  },
  {
    name: 'H3: hydrateHoldPlan drops expected live plan match (loses OptionBeside)',
    edits: [
      {
        file: codec,
        find: '  if (expected !== undefined) {\n    const wantKey = descriptorKey(describeHoldPlan(expected))\n    return Option.isSome(wantKey) && wantKey.value === gotKey.value\n      ? Option.some(expected)\n      : Option.none()\n  }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H4: collectKeyedConstructors silently overwrites colliding structuredRef',
    edits: [
      {
        file: codec,
        find: '      if (prev !== undefined && Boolean(structured) && prev.structuredRef !== structuredRef) {\n        out.set(key, { keyed: prev.keyed, structuredRef: undefined, ambiguous: true })\n      }',
        replace: '      if (false) {}',
      },
    ],
    tests,
  },
  {
    name: 'H5: choosePathClaim checks forms against all candidates instead of matchedRead',
    edits: [
      {
        file: claims,
        find: '    for (const candidate of matchedRead) {',
        replace: '    for (const candidate of candidates) {',
      },
    ],
    tests,
  },
  {
    name: 'H6: narrowedRaw applies readerAst before formOf',
    edits: [
      {
        file: claims,
        find: '      return resolveRawSegments(member, segments.slice(prefix.length))',
        replace: '      return resolveAstSegments(member, segments.slice(prefix.length))',
      },
    ],
    tests,
  },
  {
    name: 'H7: rebuildRows skips elementAstOf for If / Match / non-keepsList',
    edits: [
      {
        file: decode,
        find: '                elementAst = elementAstOf(source, receiverRead)',
        replace: '                elementAst = Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'H7: decodeExpr allows bound read: null without allowUntypedReads when elementAst is None',
    edits: [
      {
        file: decode,
        find: '                (Option.isSome(wide) || distance !== undefined) &&',
        replace: '                Option.isSome(wide) &&',
      },
    ],
    tests,
  },
  {
    name: 'H8: inferNodeKind evaluates op.returns === operand before array ops',
    edits: [
      {
        file: kinds,
        find: "        if (\n          op.id === 'arr.with' ||\n          op.id === 'arr.append' ||\n          op.id === 'arr.include' ||\n          op.id === 'arr.exclude' ||\n          op.id === 'arr.move' ||\n          op.id === 'set.union' ||\n          op.id === 'set.intersect' ||\n          op.id === 'set.difference'\n        ) {\n          return 'array'\n        }\n        if (op.returns === 'operand') {",
        replace:
          "        if (op.id === 'arr.with') return 'array'\n        if (op.returns === 'operand') {",
      },
    ],
    tests,
  },
  {
    name: 'H9: every check on a list is taken as a length bound',
    edits: [
      {
        file: '../src/passes/shapeSchema.ts',
        find: "  Option.exists(readTextCheck(check), TextCheck.$is('Length'))\n\n/** Every check",
        replace: '  true\n\n/** Every check',
      },
    ],
    tests,
  },
  {
    name: 'H9: listMembers ignores array checks',
    edits: [
      {
        file: resultChecks,
        find: '  const checksOk = preserveLength ? onlyLengthChecks(checks) : checks.length === 0',
        replace: '  const checksOk = true',
      },
    ],
    tests,
  },
  {
    name: 'H10: decodeBundle skips callsProblem check',
    edits: [
      {
        file: bundleDecode,
        find: '      const wrong = callsProblem(entry)\n      if (wrong !== undefined) {',
        replace: '      const wrong = undefined\n      if (wrong !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'H11: boundJson does not isolate throwing property getters',
    edits: [
      {
        file: wire,
        find: '        try {\n          field = (at as Readonly<Record<string, unknown>>)[key]\n        } catch {\n          return unreadable()\n        }',
        replace: '        field = (at as Readonly<Record<string, unknown>>)[key]',
      },
    ],
    tests,
  },
  {
    name: 'H11: decodeExpr passes caller raw instead of boundJson snapshot to decodeWire',
    edits: [
      {
        file: decode,
        find: "const { nodes } = yield* decodeWire(snapshot, { onExcessProperty: 'error' }).pipe(",
        replace: "const { nodes } = yield* decodeWire(raw, { onExcessProperty: 'error' }).pipe(",
      },
    ],
    tests,
  },
  {
    name: 'M1: boundJson accepts non-plain class instances',
    edits: [
      {
        file: wire,
        find: '    if (!plain) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'M1: PortableLiteral skips PlainPortableRecord guard',
    edits: [
      {
        file: schema,
        find: '    PlainPortableRecord,',
        replace: '    Schema.Record(Schema.String, PortableLiteral),',
      },
    ],
    tests,
  },
  {
    name: 'M2: decodeBundle skips narrowed checkMatchLabels',
    edits: [
      {
        file: bundleDecode,
        find: '    yield* checkMatchLabels(bundle.nodes, rootsOf(bundle), live, root)',
        replace: '',
        all: true,
      },
    ],
    tests,
  },
  {
    name: 'M3: artifactKinds unwrapNullable skips unwrapSuspend',
    edits: [
      {
        file: kinds,
        find: '  const ast = readerAst(unwrapSuspend(declared))',
        replace: '  const ast = readerAst(declared)',
      },
    ],
    tests,
  },
  {
    name: 'M4: artifactDecode derives PathNode.set from wide raw instead of matched.raw',
    edits: [
      {
        file: decode,
        find: '            const set = Option.isSome(matched.raw) ? readOf(matched.raw.value).set : undefined',
        replace: '            const set = Option.isSome(raw) ? readOf(raw.value).set : undefined',
      },
    ],
    tests,
  },
  {
    name: 'M5: validateDescriptor allows excess keys on HoldPlanDescriptor',
    edits: [
      {
        file: codec,
        find: '  if (!isHoldPlanTag(tag) || !hasOnlyAllowedKeys(raw, tag)) return Option.none()',
        replace: '  if (!isHoldPlanTag(tag)) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'M6: rebuildRows skips elementAst validation on Rows.set field names',
    edits: [
      {
        file: decode,
        find: '              if (Option.isNone(resolveRawSegments(elementAst.value, [field]))) {',
        replace: '              if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'M6: valueFits allows excess keys on closed Lit structs',
    edits: [
      {
        file: result,
        find: '      ast.indexSignatures.length === 0 &&\n      Object.keys(value).some(key => !declaredNames.has(key))',
        replace: '      false',
      },
    ],
    tests,
  },
  {
    name: 'L1: bundleSchema allows empty requires: [] array',
    edits: [
      {
        file: bundleSchema,
        find: 'requires: Schema.optionalKey(Schema.Array(WriteRequirement).check(Schema.isMinLength(1))),',
        replace: 'requires: Schema.optionalKey(Schema.Array(WriteRequirement)),',
      },
    ],
    tests,
  },
  {
    name: 'L4: decodeBundle drops boundJson maxStringLength 80 floor',
    edits: [
      {
        file: bundleDecode,
        find: '      { ...profile.limits, maxStringLength: Math.max(profile.limits.maxStringLength, 80) },',
        replace: '      profile.limits,',
      },
    ],
    tests,
  },
  // Confirming review (F1–F5 + PlainPortableRecord precision) mutations
  {
    name: 'F1: boundJson skips array length safe-integer validation',
    edits: [
      {
        file: wire,
        find: "      if (typeof rawLength !== 'number' || !Number.isSafeInteger(rawLength) || rawLength < 0) {",
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'F1: boundJson skips array length resource bound before traversal',
    edits: [
      {
        file: wire,
        find: '      if (rawLength > maxJsonValues - visited) {',
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'F2: fitsResult unconditionally allows Lit(null) regardless of allowNull',
    edits: [
      {
        file: result,
        find: '      Lit: ({ value }) => (value === null && allowNull) || valueFits(value, target) === true,',
        replace: '      Lit: ({ value }) => value === null || valueFits(value, target) === true,',
      },
    ],
    tests,
  },
  {
    name: 'F2: astFits allows nullable or Null-only source Schema for non-nullable target',
    edits: [
      {
        file: result,
        find: '    if (absenceOf(source).mayBeAbsent && !targetAdmitsNull(into, allowNull)) {\n      return false\n    }\n    if (present(sourceReader).length === 0) {\n      return targetAdmitsNull(into, allowNull)\n    }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'F3: callPreservesElement trusts arr.append without checking inserted value',
    edits: [
      {
        file: result,
        find: "    if (opId === 'arr.append')\n      return args.length === 2 && second !== undefined && fieldFits(second, el, false)",
        replace: "    if (opId === 'arr.append') return true",
      },
    ],
    tests,
  },
  {
    name: 'F3: patchPreservesElement trusts Rows.patch without checking replacement expressions',
    edits: [
      {
        file: resultChecks,
        find: '  return set.every(([field, expr]) => {',
        replace: '  return true || set.every(([field, expr]) => {',
      },
    ],
    tests,
  },
  {
    name: 'F3: arrayElementAst ignores fixed tuple elements on TupleWithRest',
    edits: [
      {
        file: kinds,
        find: '  if (\n    !SchemaAST.isArrays(unwrapped) ||\n    unwrapped.elements.length > 0 ||\n    unwrapped.rest.length !== 1\n  )\n    return Option.none()',
        replace:
          '  if (!SchemaAST.isArrays(unwrapped) || unwrapped.rest.length === 0) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'F4: acceptsAny ignores checks on Unknown/Any',
    edits: [
      {
        file: resultChecks,
        find: 'export const acceptsAny = (ast: SchemaAST.AST): boolean => {\n  const { ast: at, allChecks } = unwrapWithChecks(ast)\n  if (allChecks.length > 0) return false',
        replace:
          'export const acceptsAny = (ast: SchemaAST.AST): boolean => {\n  const { ast: at } = unwrapWithChecks(ast)',
      },
    ],
    tests,
  },
  {
    name: 'F4: valueFits ignores checks on Union',
    edits: [
      {
        file: result,
        find: '    if (!hasChecks) return true\n    return Schema.is(Schema.make(declared))(value) ? true : undefined',
        replace: '    return true',
      },
    ],
    tests,
  },
  {
    name: 'F4: openSuspend drops checks when reconstructing Union',
    edits: [
      {
        file: kinds,
        find: '  return changed\n    ? new SchemaAST.Union(\n        types,\n        at.options,\n        at.annotations,\n        at.checks,\n        at.encoding,\n        at.context,\n        at.encodingChecks,\n      )\n    : at',
        replace: '  return changed ? new SchemaAST.Union(types) : at',
      },
    ],
    tests,
  },
  {
    name: 'F5: restoreRecMakeSpec falls back to independent hydration without matching receiver plan',
    edits: [
      {
        file: decode,
        find: '          const expectedPlan = expectedPlans?.get(entry[0])\n          if (expectedPlan === undefined) {\n            return Effect.fail(\n              schemaError(\n                \'Call.args[0]\',\n                `rec.make field "${entry[0]}" carries a hold descriptor with no matching receiver Schema`,\n              ),\n            )\n          }',
        replace: '          const expectedPlan = expectedPlans?.get(entry[0])',
      },
    ],
    tests,
  },
  {
    name: 'F5: hydrateHoldPlan falls back to hydrateValidated when expected disagrees',
    edits: [
      {
        file: codec,
        find: '  if (expected !== undefined) {\n    const wantKey = descriptorKey(describeHoldPlan(expected))\n    return Option.isSome(wantKey) && wantKey.value === gotKey.value\n      ? Option.some(expected)\n      : Option.none()\n  }',
        replace:
          '  if (expected !== undefined) {\n    const wantKey = descriptorKey(describeHoldPlan(expected))\n    if (Option.isSome(wantKey) && wantKey.value === gotKey.value) return Option.some(expected)\n  }',
      },
    ],
    tests,
  },
  {
    name: 'F5: PlainPortableRecord skips recursive portable literal validation',
    edits: [
      {
        file: schema,
        find: "    const seen = new Set<object>([u])\n    for (const key of Object.keys(u)) {\n      const desc = Object.getOwnPropertyDescriptor(u, key)\n      if (desc === undefined || !('value' in desc)) return false\n      if (!isPortableLiteralValue(desc.value, seen)) return false\n    }",
        replace: '',
      },
    ],
    tests,
  },
  // Confirming review Round 2 (R2.1–R2.4) mutations
  {
    name: 'R2.1: astFits skips mixed source absence compatibility check',
    edits: [
      {
        file: result,
        find: '    if (absenceOf(source).mayBeAbsent && !targetAdmitsNull(into, allowNull)) {\n      return false\n    }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'R2.2: arr.at ignores operation-produced absence',
    edits: [
      {
        file: result,
        find: '            return admitsNull && first !== undefined && elementFits(first)',
        replace: '            return first !== undefined && elementFits(first)',
      },
    ],
    tests,
  },
  {
    name: 'R2.2: Rows.find ignores operation-produced absence',
    edits: [
      {
        file: result,
        find: '            return admitsNull && rowElementFits()',
        replace: '            return rowElementFits()',
      },
    ],
    tests,
  },
  {
    name: 'R2.2: Rows.the ignores operation-produced absence',
    edits: [
      {
        file: result,
        find: '            return (\n              admitsNull &&\n              (Option.isSome(rows.value)\n                ? fits(rows.value.value, target, allowNull)\n                : rowElementFits())\n            )',
        replace:
          '            return Option.isSome(rows.value) ? fits(rows.value.value, target, allowNull) : rowElementFits()',
      },
    ],
    tests,
  },
  {
    name: 'R2.3: unwrapWithChecks drops checks attached to Suspend wrappers',
    edits: [
      {
        file: resultChecks,
        find: '    if (current.checks !== undefined) wrapperChecks.push(...current.checks)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'R2.4: PlainPortableRecord accepts getter-backed properties instead of rejecting accessors',
    edits: [
      {
        file: schema,
        find: "      const desc = Object.getOwnPropertyDescriptor(u, key)\n      if (desc === undefined || !('value' in desc)) return false\n      if (!isPortableLiteralValue(desc.value, seen)) return false",
        replace: '      if (!isPortableLiteralValue(Reflect.get(u, key), seen)) return false',
        all: true,
      },
    ],
    tests,
  },
]
