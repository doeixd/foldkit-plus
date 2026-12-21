/**
 * Mutation spec for the 2026-12-21 outside reader + security review fixes:
 * `pnpm mutate packages/metakit/test/soundness-artifact-decoder-review.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-artifact-decoder-review.test.ts']
const claims = '../src/artifactClaims.ts'
const decode = '../src/artifactDecode.ts'
const kinds = '../src/artifactKinds.ts'
const result = '../src/artifactResult.ts'
const schema = '../src/artifactSchema.ts'
const wire = '../src/artifactWire.ts'
const bundleDecode = '../src/bundleDecode.ts'
const bundleSchema = '../src/bundleSchema.ts'
const codec = '../src/writeHoldsCodec.ts'

export default [
  {
    name: 'H1: recordFits skips holdCompatible validation',
    edits: [
      {
        file: result,
        find: 'if (hold === undefined || !holdCompatible(hold, type)) return false',
        replace: 'if (false) return false',
      },
    ],
    tests,
  },
  {
    name: 'H1: restoreRecMakeSpec allows omit hold without omitNull',
    edits: [
      {
        file: decode,
        find: "          if (\n            HoldPlan.$is('Absence')(hydrated.value) &&\n            hydrated.value.write === 'omit' &&\n            !entry[2]\n          ) {",
        replace: '          if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'H2: recordFits allows option: false on Option field',
    edits: [
      {
        file: result,
        find: 'if (option !== targetAbsence.isOption) return false',
        replace: 'if (false) return false',
      },
    ],
    tests,
  },
  {
    name: 'H2: recordFits ignores struct-level member.checks',
    edits: [
      {
        file: result,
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
        find: '  if (\n    expected !== undefined &&\n    descriptorKey(describeHoldPlan(expected)) === descriptorKey(validated.value)\n  ) {\n    return Option.some(expected)\n  }',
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
    name: 'H9: uncheckedListMembers ignores array checks',
    edits: [
      {
        file: result,
        find: 'if ((at.checks ?? []).length > 0) return []',
        replace: 'if (false) return []',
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
        find: '      try {\n        field = (at as Readonly<Record<string, unknown>>)[key]\n      } catch {\n        return unreadable()\n      }',
        replace: '      field = (at as Readonly<Record<string, unknown>>)[key]',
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
]
