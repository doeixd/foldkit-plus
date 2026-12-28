/**
 * Mutation spec for the 2026-12-21 outside reader + security review fixes and
 * confirming review fixes (F1–F6):
 * `pnpm mutate packages/metakit/test/soundness-artifact-decoder-review.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-artifact-decoder-review.test.ts']
const claims = '../src/artifactClaims.ts'
const decode = '../src/artifactDecode.ts'
const kinds = '../src/artifactKinds.ts'
const schemaAt = '../src/schemaAt.ts'
const result = '../src/artifactResult.ts'
const resultChecks = '../src/artifactResultChecks.ts'
const schema = '../src/artifactSchema.ts'
const wire = '../src/artifactWire.ts'
const bundleDecode = '../src/bundleDecode.ts'
const bundleSchema = '../src/bundleSchema.ts'

export default [
  {
    name: 'a projected field of a constructed record always needs a nullable result',
    edits: [
      {
        file: '../src/ops/mayGive.ts',
        find: 'if (Option.isSome(field)) return mayBeNull(field.value)',
        replace: 'if (Option.isSome(field)) return true',
      },
    ],
    tests: [...tests, 'packages/metakit/test/cross-fixture-structured.test.ts'],
  },
  {
    name: 'a supplied field of a constructed record always gives a value',
    edits: [
      {
        file: '../src/ops/mayGive.ts',
        find: 'if (Option.isSome(field)) return mayBeNull(field.value)',
        replace: 'if (Option.isSome(field)) return false',
      },
    ],
    tests,
  },
  {
    name: 'an omitted field of a constructed record always gives a value',
    edits: [
      {
        file: '../src/ops/mayGive.ts',
        find: 'return mayBeNull(record) || placeOfAst(placeOf(call)).mayBeNull',
        replace: 'return mayBeNull(record)',
      },
    ],
    tests,
  },
  {
    name: 'the receiver ignores absence introduced by an operator',
    edits: [
      {
        file: result,
        find: 'if (!admitsNull && mayBeNull(term)) return false',
        replace: 'if (!admitsNull && Node.$is("Path")(term) && mayBeNull(term)) return false',
      },
    ],
    tests,
  },
  {
    name: 'H1: recordCallFits refuses null for a key that may be left out',
    edits: [
      {
        file: resultChecks,
        find: "          (target.absentWrite === 'omit' ||\n            (isOption",
        replace: '          ((isOption',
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
    name: 'H5: require a wide declaration inside a selected case',
    edits: [
      {
        file: decode,
        find: 'Option.isSome(narrowedRaw(narrowed, binder, segments, true)) &&',
        replace: 'false &&',
      },
    ],
    tests,
  },
  {
    name: 'H5: let an untyped path borrow a case declaration',
    edits: [
      {
        file: decode,
        find: 'read === null ? [] : scope.narrowed',
        replace: 'scope.narrowed',
      },
    ],
    tests,
  },
  {
    name: 'H5: accept the tag of an excess field as proof of a case',
    edits: [
      {
        file: decode,
        find: 'readReach(narrowed, binder, segments, prefix => declaredAt(prefix, distance, bound))',
        replace: "'required'",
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
        file: '../src/caseNarrowing.ts',
        find: '      return resolveRawSegments(member, segments.slice(prefix.length))',
        replace:
          '      return Option.map(resolveRawSegments(member, segments.slice(prefix.length)), readerAst)',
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
        find: '                (Option.isSome(raw) || distance !== undefined) &&',
        replace: '                Option.isSome(raw) &&',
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
        find: 'return preserveLength ? onlyLengthChecks(asked) : asked.length === 0',
        replace: 'return true',
      },
    ],
    tests,
  },
  {
    name: 'H10: decodeBundle skips callsProblem check',
    edits: [
      {
        file: '../src/bundleCheck.ts',
        find: '  callsProblem(entry) ??\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H11: takeWire lets a throwing getter through',
    edits: [
      {
        file: '../src/wireTake.ts',
        find: '  } catch {\n    // What threw',
        replace:
          "  } catch (error) {\n    if (refusal.kind === 'unreadable') throw error\n    // What threw",
      },
    ],
    tests,
  },
  {
    name: 'H11: decodeExpr decodes what it was given, not the copy',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: 'decodeWire(openTaken(taken), {',
        replace: 'decodeWire(raw, {',
      },
    ],
    tests,
  },
  {
    name: 'M1: takeWire takes an instance of a class',
    edits: [
      {
        file: '../src/wireTake.ts',
        find: "      if (!isPlainObject(value)) refuse({ kind: 'non-plain' })\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'M1: PortableLiteral skips plain record guard',
    edits: [
      {
        file: schema,
        find: '    if (!isPlainObject(value)) return Option.none()',
        replace: '',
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
    name: 'M3: schemaAt unwrapNullable skips unwrapSuspend',
    edits: [
      {
        file: schemaAt,
        find: 'const opened = unwrapSuspend(declared)',
        replace: 'const opened = declared',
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
    name: 'L4: takeArtifact drops the floor of 80 on text',
    edits: [
      {
        file: '../src/artifactWire.ts',
        find: 'maxString: Math.max(limits.maxStringLength, 80),',
        replace: 'maxString: limits.maxStringLength,',
      },
    ],
    tests,
  },
  // Confirming review (F1–F5 + PlainPortableRecord precision) mutations
  {
    name: 'F1: takeWire does not check the length of a list',
    edits: [
      {
        file: '../src/wireTake.ts',
        find: "      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {",
        replace: "      if (typeof size !== 'number') {",
      },
    ],
    tests,
  },
  {
    name: 'F1: takeWire reads a list before it bounds its length',
    edits: [
      {
        file: '../src/wireTake.ts',
        find: "      bound('maxValues', values + size)\n",
        replace: '',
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
        find: '    if (mayHold(source).noValue && !targetAdmitsNull(into, allowNull)) {\n      return false\n    }\n    if (membersDroppingChecks(sourceReader).length === 0) {\n      return targetAdmitsNull(into, allowNull)\n    }',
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
        file: schemaAt,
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
        find: '        (SchemaAST.isUnknown(member) || SchemaAST.isAny(member)) &&\n        (member.checks ?? []).length === 0,',
        replace: '        SchemaAST.isUnknown(member) || SchemaAST.isAny(member),',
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
    name: 'F5: portable record skips recursive portable literal validation',
    edits: [
      {
        file: schema,
        find: '      const item = readLiteral(desc.value, seen)\n      if (Option.isNone(item)) return Option.none()\n      entries.push([key, item.value])',
        replace: '      entries.push([key, desc.value])',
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
        find: '    if (mayHold(source).noValue && !targetAdmitsNull(into, allowNull)) {\n      return false\n    }',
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
    name: 'R2.3: membersOf drops checks attached to Suspend wrappers',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: '  const own = ast.checks\n',
        replace: '  const own = SchemaAST.isSuspend(ast) ? undefined : ast.checks\n',
      },
    ],
    tests,
  },
  {
    name: 'R2.4: portable record reads accessors',
    edits: [
      {
        file: schema,
        find: 'const desc = Object.getOwnPropertyDescriptor(value, key)',
        replace: 'const desc = { enumerable: true, value: Reflect.get(value, key) }',
      },
    ],
    tests,
  },
  {
    name: 'R2.4: portable array reads accessors',
    edits: [
      {
        file: schema,
        find: 'const desc = Object.getOwnPropertyDescriptor(value, i)',
        replace: 'const desc = { value: Reflect.get(value, i) }',
      },
    ],
    tests,
  },
  {
    name: 'R2.4: portable array drops extra keys',
    edits: [
      {
        file: schema,
        find: '    if (Reflect.ownKeys(value).length !== size + 1) return Option.none()',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'R2.4: portable array retains mutable positions',
    edits: [
      {
        file: schema,
        find: 'return copied(items)',
        replace: 'return copied(value)',
      },
    ],
    tests,
  },
  {
    name: 'R2.4: portable record rereads shared fields',
    edits: [
      {
        file: schema,
        find: 'seen.set(value, entry)',
        replace: 'seen.delete(value)',
      },
    ],
    tests,
  },
  {
    name: 'R2.4: portable array accepts subclasses',
    edits: [
      {
        file: schema,
        find: 'if (Object.getPrototypeOf(value) !== Array.prototype) return Option.none()',
        replace: '',
      },
    ],
    tests,
  },
]
