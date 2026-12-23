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
        Effect.fromResult(takeHistory(wire)).pipe(
          Effect.flatMap(copy => decodeTaken(machine, copy)),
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
        file: '../src/historyEntryEncode.ts',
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
        find: `    case 'keyed-remove':
    case 'keyed-insert':
    case 'keyed-field':
    case 'keyed-field-delete':
      return matchingKeyedBranches(stateAst, write).length > 0`,
        replace: `    case 'keyed-remove':
    case 'keyed-insert':
    case 'keyed-field-delete':
      return matchingKeyedBranches(stateAst, write).length > 0
    case 'keyed-field': {
      const target = astAtWritePath(stateAst, write.path)
      const row = target !== undefined ? childElementAst(target, 0) : undefined
      return row !== undefined && childFieldAst(row, write.field) !== undefined
    }`,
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
        file: '../src/historyCodec.ts',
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
    name: 'M1: withEscapes encode skips checkOfType whole check',
    edits: [
      {
        file: '../src/historyValueCodec.ts',
        find: `          const checked = checkOfType(checkAst, val)
          if (Result.isFailure(checked)) {`,
        replace: `          const checked = Result.succeed(val)
          if (false && Result.isFailure(checked)) {`,
      },
    ],
    tests,
  },
  {
    name: 'M2: sanitizeValue skips converting live Redacted to REDACTED_MARKER',
    edits: [
      {
        file: '../src/historyEntryEncode.ts',
        find: `  if (isEffectRedacted(value)) return REDACTED_MARKER`,
        replace: `  if (false && isEffectRedacted(value)) return REDACTED_MARKER`,
      },
    ],
    tests,
  },
  {
    name: 'M3: decode skips checkArmAllowed on Rejected entries',
    edits: [
      {
        file: '../src/historyEntryDecode.ts',
        find: `          case 'Rejected':
            if (Option.isSome(e.command.arm)) {
              yield* checkArmAllowed(e.command.arm.value, mode, \`entry \${entryIndex}\`)
            }`,
        replace: `          case 'Rejected':
            if (false && Option.isSome(e.command.arm)) {
              yield* checkArmAllowed(e.command.arm.value, mode, \`entry \${entryIndex}\`)
            }`,
      },
    ],
    tests,
  },
  {
    name: 'M3: decodeOutcome skips step-1 refusal check on Sent entries',
    edits: [
      {
        file: '../src/historyEntryDecode.ts',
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
  {
    name: 'Confirm-H1: encodeValue skips snapshotEncodeInput and reads original history',
    edits: [
      {
        file: '../src/historyEncode.ts',
        find: `    const snap = yield* Effect.fromResult(snapshotEncodeInput<M>(history))`,
        replace: `    const snap = history as Decoded<M>`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-H2: restoreClassStrict returns unfrozen Schema.Class instance',
    edits: [
      {
        file: '../src/historySnapshot.ts',
        find: `  return Object.freeze(Schema.decodeUnknownSync(schema)(inner))`,
        replace: `  return Schema.decodeUnknownSync(schema)(inner)`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-M3: snapshotOutcomeFrozen skips emittedAst for admitted emitted items',
    edits: [
      {
        file: '../src/historyReplay.ts',
        find: `      rawEmitted.map(item => deepFreezeClone(item, new Map(), emittedAst)),`,
        replace: `      rawEmitted.map(item => deepFreezeClone(item, new Map())),`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-L2: restoreClassStrict silently falls back to plain inner on error',
    edits: [
      {
        file: '../src/historySnapshot.ts',
        find: `  return Object.freeze(Schema.decodeUnknownSync(schema)(inner))`,
        replace: `  try { return Object.freeze(Schema.decodeUnknownSync(schema)(inner)) } catch { return inner }`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-H3a: isValidWritePlace skips keyMatchesBranch on keyed writes',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `    if (!keyMatchesBranch(b, write.key.value)) return false`,
        replace: `    if (false && !keyMatchesBranch(b, write.key.value)) return false`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-H3b: decodeKeyedInsertWrite skips rowKeyMatchesBranch identity check',
    edits: [
      {
        file: '../src/historyValueCodec.ts',
        find: `    if (rowKeyMatchesBranch(branch, pair.success.decoded, w.key.value)) {`,
        replace: `    if (true) {`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-H3c: isValidWritePlace allows keyed-field on key fields',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `    if (write.kind === 'keyed-field') {
      return !b.keyFields.has(write.field) && childFieldAst(b.rowAst, write.field) !== undefined
    }`,
        replace: `    if (write.kind === 'keyed-field') {
      return childFieldAst(b.rowAst, write.field) !== undefined
    }`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-H4: mergeUnionMatches discards all union branches after matches[0]',
    edits: [
      {
        file: '../src/historyEscape.ts',
        find: `export const mergeUnionMatches = (
  matches: ReadonlyArray<SchemaAST.AST>,
): SchemaAST.AST | undefined => {
  if (matches.length === 0) return undefined
  if (matches.length === 1) return matches[0]
  return new SchemaAST.Union(matches)
}`,
        replace: `export const mergeUnionMatches = (
  matches: ReadonlyArray<SchemaAST.AST>,
): SchemaAST.AST | undefined => {
  if (matches.length === 0) return undefined
  return matches[0]
}`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-H5a: rewriteAst refuses legacy v1 non-finite strings on pure Schema.Number',
    edits: [
      {
        file: '../src/historyRedact.ts',
        find: `    const link = inStringUnion ? historyNumberLink : legacyHistoryNumberLink`,
        replace: `    const link = historyNumberLink`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-H5b: rewriteAst coerces strings to numbers inside Union([Number, String])',
    edits: [
      {
        file: '../src/historyRedact.ts',
        find: `    const link = inStringUnion ? historyNumberLink : legacyHistoryNumberLink`,
        replace: `    const link = legacyHistoryNumberLink`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-M1: wholeCheckAstFor skips annotating raw ReadonlySet leaf',
    edits: [
      {
        file: '../src/historyRedactedMarkers.ts',
        find: `    representationOf(ast) === 'effect/schema/ReadonlySet' &&`,
        replace: `    false && representationOf(ast) === 'effect/schema/ReadonlySet' &&`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-M2: sanitizeValue allows non-plain objects in Raw payloads',
    edits: [
      {
        file: '../src/historyEntryEncode.ts',
        find: `    if (options.rejectNonPlain) {
      throw new Error('non-plain object cannot be wire-encoded')
    }`,
        replace: `    if (false && options.rejectNonPlain) {
      throw new Error('non-plain object cannot be wire-encoded')
    }`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-H10a: encodeExprCore omits redacted-read refusal',
    edits: [
      {
        file: '../src/historySchema.ts',
        find: `  const hit = nodeReadsRedacted(node, redactedPaths)
  if (Option.isSome(hit)) {`,
        replace: `  const hit = nodeReadsRedacted(node, redactedPaths)
  if (false && Option.isSome(hit)) {`,
      },
    ],
    tests,
  },
  {
    name: 'Confirm-H10b: verify Expect.admitted skips nodeReadsPostTainted check',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: `                if (nodeReadsPostTainted(pNode, tainted)) {
                  skipped.tainted++
                  continue
                }`,
        replace: `                if (false && nodeReadsPostTainted(pNode, tainted)) {
                  skipped.tainted++
                  continue
                }`,
      },
    ],
    tests,
  },
  {
    name: 'Round2-H1a: encodeExprCore skips snapshotCoreExpr',
    edits: [
      {
        file: '../src/historySchema.ts',
        find: `    snapped = snapshotCoreExpr(expr) as Expr<never, unknown>`,
        replace: `    snapped = expr as Expr<never, unknown>`,
      },
    ],
    tests,
  },
  {
    name: 'Round2-H1b: snapshotSentFields skips snapshotPayloadOnce on input',
    edits: [
      {
        file: '../src/historyRedactedMarkers.ts',
        find: `    input: snapshotPayloadOnce(raw.input),`,
        replace: `    input: raw.input,`,
      },
    ],
    tests,
  },
  {
    name: 'Round2-H2: verify omits defensive cloneHistory on Verified certificates with mutable built-ins',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: `              hasMutable ? sealed => snapshotHistory(sealed, machine) : undefined,`,
        replace: `              undefined,`,
      },
    ],
    tests,
  },
  {
    name: 'Round2-H3: writeValueAst ignores key-branch correlation on keyed-field',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `    for (const b of matchingKeyedBranches(stateAst, w)) {`,
        replace: `    const t = astAtWritePath(stateAst, w.path)
    for (const b of t !== undefined ? keyedBranchesForField(t, w.key.field) : []) {`,
      },
    ],
    tests,
  },
  {
    name: 'Round2-H4a: snapshotHistory silently normalizes non-array invariants to []',
    edits: [
      {
        file: '../src/historyReplay.ts',
        find: `      const invRaw = copyArrayOnce(h.invariants, 'invariants')`,
        replace: `      const invRaw = Array.isArray(h.invariants) ? h.invariants : []`,
      },
    ],
    tests,
  },
  {
    name: 'Round2-H4b: snapshotHistory silently normalizes non-array entries to []',
    edits: [
      {
        file: '../src/historyReplay.ts',
        find: `      const entRaw = copyArrayOnce(h.entries, 'entries')`,
        replace: `      const entRaw = Array.isArray(h.entries) ? h.entries : []`,
      },
    ],
    tests,
  },
  {
    name: 'Round2-M1a: sanitizeValue skips non-plain array subclass check',
    edits: [
      {
        file: '../src/historyEntryEncode.ts',
        find: `      if (options.rejectNonPlain && Object.getPrototypeOf(value) !== Array.prototype) {`,
        replace: `      if (false && options.rejectNonPlain && Object.getPrototypeOf(value) !== Array.prototype) {`,
      },
    ],
    tests,
  },
  {
    name: 'Round2-M1b: escapeWireValue skips non-plain array subclass check',
    edits: [
      {
        file: '../src/historyEscape.ts',
        find: `      if (!allowNonPlain && Object.getPrototypeOf(value) !== Array.prototype) {`,
        replace: `      if (false && !allowNonPlain && Object.getPrototypeOf(value) !== Array.prototype) {`,
      },
    ],
    tests,
  },
  {
    name: 'Round2-M2a: deepFreezeClone silently falls back to original HeldList when rowAst is undefined',
    edits: [
      {
        file: '../src/historyReplay.ts',
        find: `    if (cur !== undefined && rowAst === undefined) {
      throw new Error('[metakit/history] keyed list does not match declared schema')
    }`,
        replace: `    if (cur !== undefined && rowAst === undefined) {
      return value
    }`,
      },
    ],
    tests,
  },
  {
    name: 'Round2-M2b: deepFreezeClone silently falls back to original HeldList on rebuild refusal',
    edits: [
      {
        file: '../src/historyReplay.ts',
        find: `    if (isRefusal(rebuilt)) {
      throw new Error('[metakit/history] keyed list restoration refused')
    }`,
        replace: `    if (isRefusal(rebuilt)) {
      return value
    }`,
      },
    ],
    tests,
  },
]
