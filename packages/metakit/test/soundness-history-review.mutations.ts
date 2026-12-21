/**
 * Mutation spec for the outside reader + security review fixes (H1–H10, M1–M7, L4):
 * `pnpm mutate packages/metakit/test/soundness-history-review.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-history-review.test.ts']

export default [
  {
    name: 'H1: History.schema returns raw wire schema instead of unified codec',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: `  return Schema.Unknown.pipe(
    Schema.decodeTo(Schema.Unknown, {
      decode: SchemaGetter.transformEffect((wire: unknown) =>
        decodeParsed(machine, wire).pipe(
          Effect.mapError(err => new SchemaIssue.InvalidValue({ message: err.detail })),
        ),
      ),
      encode: SchemaGetter.transformEffect((val: unknown) =>
        encodeValue(machine, val as History<M> | Decoded<M>).pipe(
          Effect.mapError(err => new SchemaIssue.InvalidValue({ message: err.detail })),
        ),
      ),
    }),
  ) as Schema.Codec<Decoded<M>, unknown>`,
        replace: `  return built.success.historySchema as Schema.Codec<Decoded<M>, unknown>`,
      },
    ],
    tests,
  },
  {
    name: 'H2: Arr.keyed rewrite returns plain Array instead of Keyed table',
    edits: [
      {
        file: '../src/historyRedact.ts',
        find: `        const built = buildRows(rows)
        return isRefusal(built)
          ? Effect.fail(new SchemaIssue.InvalidValue({ message: built.detail }))
          : Effect.succeed(built)`,
        replace: `        return Effect.succeed(rows)`,
      },
    ],
    tests,
  },
  {
    name: 'H3: Schema.Class check refuses plain default toCodec as custom',
    edits: [
      {
        file: '../src/historyRedact.ts',
        find: `      if (hasCustomClassCodec(ast)) {`,
        replace: `      if (hasCustomCodecAnnotation(ast)) {`,
      },
    ],
    tests,
  },
  {
    name: 'H3: sanitizeValue recurses into atomic BigDecimal instead of returning it',
    edits: [
      {
        file: '../src/historyEncode.ts',
        find: `  if (value === null || typeof value !== 'object' || isAtomicBuiltin(value)) return value`,
        replace: `  if (value === null || typeof value !== 'object') return value`,
      },
    ],
    tests,
  },
  {
    name: 'H4: Authored Expect.admitted encodes emitted via raw escapeWireValue instead of encodeEmittedList',
    edits: [
      {
        file: '../src/historyEncode.ts',
        find: `                    : {
                        _tag: 'Some',
                        value: yield* encodeEmittedList(armTag, emitted.value, i),
                      }`,
        replace: `                    : {
                        _tag: 'Some',
                        value: emitted.value.map(item => escapeWireValue(item) as Hashable),
                      }`,
      },
    ],
    tests,
  },
  {
    name: 'H5: rewriteAst skips custom historyNumberLink for SchemaAST.Number',
    edits: [
      {
        file: '../src/historyRedact.ts',
        find: `  if (SchemaAST.isNumber(ast)) {`,
        replace: `  if (false && SchemaAST.isNumber(ast)) {`,
      },
    ],
    tests,
  },
  {
    name: 'H6: isValidWritePlace allows delete on required fields',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `    case 'delete': {
      if (write.path.length === 0) return false
      const parent = astAtWritePath(stateAst, write.path.slice(0, -1))
      if (parent === undefined) return false
      return isDeletableFieldAst(parent, write.path[write.path.length - 1]!)
    }`,
        replace: `    case 'delete':
      return astAtWritePath(stateAst, write.path) !== undefined`,
      },
    ],
    tests,
  },
  {
    name: 'H6: isValidWritePlace allows keyed-field on plain Array',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `      return keyedRowsForField(target, write.key.field).some(
        row => childFieldAst(row, write.field) !== undefined,
      )`,
        replace: `      const row = childElementAst(target, 0)
      return row !== undefined && childFieldAst(row, write.field) !== undefined`,
      },
    ],
    tests,
  },
  {
    name: 'H7: PortableFiniteNumber permits -0',
    edits: [
      {
        file: '../src/historyWire.ts',
        find: `export const PortableFiniteNumber = Schema.Finite.check(
  Schema.makeFilter(n => (!Object.is(n, -0) ? undefined : 'negative zero (-0) is not portable')),
)`,
        replace: `export const PortableFiniteNumber = Schema.Finite`,
      },
    ],
    tests,
  },
  {
    name: 'H8: childFieldAst exposes Option internal value property',
    edits: [
      {
        file: '../src/historyEscape.ts',
        find: `  const opt = optionInner(cur)
  if (Option.isSome(opt)) return childFieldAst(opt.value, field, seen)`,
        replace: `  const opt = optionInner(cur)
  if (Option.isSome(opt)) return field === 'value' ? opt.value : undefined`,
      },
    ],
    tests,
  },
  {
    name: 'H8: childElementAst skips Union branches',
    edits: [
      {
        file: '../src/historyEscape.ts',
        find: `  if (SchemaAST.isUnion(cur)) {
    const matches: Array<SchemaAST.AST> = []
    for (const member of cur.types) {
      const found = childElementAst(member, index, new Set(seen))`,
        replace: `  if (false && SchemaAST.isUnion(cur)) {
    const matches: Array<SchemaAST.AST> = []
    for (const member of cur.types) {
      const found = childElementAst(member, index, new Set(seen))`,
      },
    ],
    tests,
  },
  {
    name: 'H9: escapeWireValue omits cycle detection',
    edits: [
      {
        file: '../src/historyEscape.ts',
        find: `  if (ancestors.has(value)) throw new Error('cyclic value cannot be wire-encoded')`,
        replace: `  if (false && ancestors.has(value)) throw new Error('cyclic value cannot be wire-encoded')`,
      },
    ],
    tests,
  },
  {
    name: 'H10: decodeCoreStateExpr omits redacted-read refusal',
    edits: [
      {
        file: '../src/historySchema.ts',
        find: `      const stateRedacted = collectRedactedPaths(SchemaAST.toType(machine.stateSchema.ast), [])
      const hit = nodeReadsRedacted(expr.node, stateRedacted)`,
        replace: `      const hit = Option.none<ReadonlyArray<string>>()`,
      },
    ],
    tests,
  },
  {
    name: 'H10: verify checkInvariants skips nodeReadsTainted check',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: `        if (nodeReadsTainted(node, tainted)) {
          skipped.tainted++
          continue
        }`,
        replace: `        if (false && nodeReadsTainted(node, tainted)) {
          skipped.tainted++
          continue
        }`,
      },
    ],
    tests,
  },
  {
    name: 'M1: withEscapes encode skips holdsOnlyDeclared check',
    edits: [
      {
        file: '../src/historySchema.ts',
        find: `          if (runWholeCheck) {`,
        replace: `          if (false && runWholeCheck) {`,
      },
    ],
    tests,
  },
  {
    name: 'M2: sanitizeValue skips converting live Redacted to REDACTED_MARKER',
    edits: [
      {
        file: '../src/historyEncode.ts',
        find: `  if (Redacted.isRedacted(value)) return REDACTED_MARKER`,
        replace: `  if (false && Redacted.isRedacted(value)) return REDACTED_MARKER`,
      },
    ],
    tests,
  },
  {
    name: 'M3: decode skips checkArmAllowed on Rejected entries',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: `              case 'Rejected':
                if (Option.isSome(e.command.arm)) {
                  yield* checkArmAllowed(e.command.arm.value, h.mode, \`entry \${i}\`)
                }`,
        replace: `              case 'Rejected':
                if (false && Option.isSome(e.command.arm)) {
                  yield* checkArmAllowed(e.command.arm.value, h.mode, \`entry \${i}\`)
                }`,
      },
    ],
    tests,
  },
  {
    name: 'M3: decodeOutcome skips step-1 refusal check on Sent entries',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: `          if (!allowStepOneRefusal && isStepOneWhyWire(outcome.why)) {`,
        replace: `          if (false && !allowStepOneRefusal && isStepOneWhyWire(outcome.why)) {`,
      },
    ],
    tests,
  },
  {
    name: 'M4: decode skips checkArmAllowed on Witness Ensures claim',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: `            Ensures: c =>
              Effect.gen(function* () {
                yield* checkArmAllowed(c.arm, h.mode, 'Witness Ensures claim')
                return c as WitnessClaim<AnyMachine>
              }),`,
        replace: `            Ensures: c => Effect.succeed<WitnessClaim<AnyMachine>>(c),`,
      },
    ],
    tests,
  },
  {
    name: 'M4: decode skips stopped-place check on Witness StateInvariant',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: `            StateInvariant: c => {
              if (!sameSegments(c.at, stopWirePlaceAtRedacted(stateAst, c.at))) {`,
        replace: `            StateInvariant: c => {
              if (false && !sameSegments(c.at, stopWirePlaceAtRedacted(stateAst, c.at))) {`,
      },
    ],
    tests,
  },
  {
    name: 'M6: armCodec swallows recordsSchemaOf errors into Option.none()',
    edits: [
      {
        file: '../src/historySchema.ts',
        find: `      try {
        recSchema = recordsSchemaOf(rawArm)
      } catch (err) {
        return failSchema(
          'unsupported-declaration',
          [\`\${tag}.emitted\`],
          err instanceof Error ? err.message : 'arm emits have no derivable schema',
        )
      }`,
        replace: `      try {
        recSchema = recordsSchemaOf(rawArm)
      } catch {
        return Result.succeed({ input: inputRes.success, supplied: suppliedRes.success, emitted: Option.none() })
      }`,
      },
    ],
    tests,
  },
  {
    name: 'L4: sameSegments falls back to key-order-sensitive JSON.stringify',
    edits: [
      {
        file: '../src/historyWire.ts',
        find: `export const sameSegments = (
  a: ReadonlyArray<SegmentWire>,
  b: ReadonlyArray<SegmentWire>,
): boolean => a.length === b.length && canonicalText(a) === canonicalText(b)`,
        replace: `export const sameSegments = (
  a: ReadonlyArray<SegmentWire>,
  b: ReadonlyArray<SegmentWire>,
): boolean => a.length === b.length && JSON.stringify(a) === JSON.stringify(b)`,
      },
    ],
    tests,
  },
]
