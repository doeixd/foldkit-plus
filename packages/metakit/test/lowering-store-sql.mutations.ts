/**
 * Phase 5 (W12 Item 54, Row 257) mutations for instance-free `SqlStored`
 * templates, slot admission, `bindSlots`, and `resolveKept` verification.
 * `pnpm mutate packages/metakit/test/lowering-store-sql.mutations.ts` checks
 * that a test fails for every one.
 */
const tests = ['packages/metakit/test/lowering-store-sql.test.ts']
const compileFile = '../src/sqlStoredCompile.ts'
const slotsFile = '../src/sqlTemplateSlots.ts'

export default [
  {
    name: 'SqlStored.toUpdate uses contract hash instead of executable hash',
    edits: [
      {
        file: compileFile,
        find: '        const { executable } = yield* transitionHashes(transition)\n        const key = Option.getOrThrow(\n          yield* evidenceKey({\n            fingerprint: executable as Digest,',
        replace:
          '        const { contract } = yield* transitionHashes(transition)\n        const key = Option.getOrThrow(\n          yield* evidenceKey({\n            fingerprint: contract as Digest,',
      },
    ],
    tests,
  },
  {
    name: 'SqlStored.toUpdate leaks input instance data into EvidenceKey',
    edits: [
      {
        file: compileFile,
        find: "              statement: 'update-template',\n              table,\n              hasWhereId: Option.isSome(whereIdField),\n              whereIdField: Option.getOrElse(whereIdField, () => ''),",
        replace:
          "              statement: 'update-template',\n              table,\n              hasWhereId: Option.isSome(whereIdField),\n              whereIdField: Option.getOrElse(whereIdField, () => ''),\n              inputJson: JSON.stringify(admitted.input),",
      },
    ],
    tests,
  },
  {
    name: 'SqlStored.toUpdate leaks whereId.value into EvidenceKey',
    edits: [
      {
        file: compileFile,
        find: '        const whereIdField = Option.map(whereId, ({ field }) => field)',
        replace:
          '        const whereIdField = Option.map(whereId, ({ field, value }) => `${field}=${String(value)}`)',
      },
    ],
    tests,
  },
  {
    name: 'SqlStored.toWhere drops rowPrefix from EvidenceKey assumptions',
    edits: [
      {
        file: compileFile,
        find: '            rowPrefix: Option.getOrNull(\n              Option.map(Option.fromUndefinedOr(rowPrefix), Path.segmentsOf),\n            ),',
        replace: '            rowPrefix: null,',
      },
    ],
    tests,
  },
  {
    name: 'SqlStored.toWhere drops relations from EvidenceKey assumptions',
    edits: [
      {
        file: compileFile,
        find: '            relations: relationKeys,',
        replace: '            relations: null,',
      },
    ],
    tests,
  },
  {
    name: 'SqlStored.toUpdate drops trust option (bypassing verify-mode tamper detection)',
    edits: [
      {
        file: compileFile,
        find: '          schema: templateSchemaOf<D>(),\n          ...(trust !== undefined ? { trust } : {}),\n          compute: Effect.fromResult(\n            // cast: `pipeline` lowers `StepTemplateRequest`',
        replace:
          '          schema: templateSchemaOf<D>(),\n          compute: Effect.fromResult(\n            // cast: `pipeline` lowers `StepTemplateRequest`',
      },
    ],
    tests,
  },
  {
    name: 'slotKindOfAst allows nullable / optional / Option slots',
    edits: [
      {
        file: slotsFile,
        find: '  if (declaresAbsence) {\n    return unsupported(\n      `${label}: nullable, optional, or Option slot cannot be parameterized in SQL`,\n    )\n  }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'scalarKindOfMember treats ambiguous Schema.Number without Int as float',
    edits: [
      {
        file: slotsFile,
        find: "  if (SchemaAST.isNumber(member)) {\n    return isInteger(member)\n      ? Result.succeed('int')\n      : Result.fail(\n          `${label}: Schema.Number without Schema.Int is ambiguous between integer and floating-point SQL representations`,\n        )\n  }",
        replace:
          "  if (SchemaAST.isNumber(member)) {\n    return Result.succeed(isInteger(member) ? 'int' : 'float')\n  }",
      },
    ],
    tests,
  },
  {
    name: 'checkNoValueSpecialization allows value-specialized Match on input/env path',
    edits: [
      {
        file: slotsFile,
        find: "      if (Option.isNone(guardOf(matchNode)) && containsParamPath(matchNode.on, isParam)) {\n        return unsupported(\n          'value-specialized Match on parameterized input/env path cannot be lowered to a static SQL template; use Sql.toUpdate or Sql.toWhere instead',\n          matchNode,\n        )\n      }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'bindSlots skips -0 -> 0 normalization',
    edits: [
      {
        file: slotsFile,
        find: '  const normalized = normalizeRead(value)',
        replace: '  const normalized = value',
      },
    ],
    tests,
  },
  {
    name: 'bindSlots skips unheld() validation on bound values',
    edits: [
      {
        file: slotsFile,
        find: '  const why = unheld(normalized)\n  if (Option.isSome(why)) return unsupported(`${label}: ${why.value}`)',
        replace: '',
      },
    ],
    tests,
  },
]
