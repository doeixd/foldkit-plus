/**
 * Security mutation spec for MetaKit History (H1-H7, M1-M5, L1-L3):
 * `pnpm mutate packages/metakit/test/history-security.mutations.ts`.
 */
const tests = ['packages/metakit/test/history-security.test.ts']

export default [
  {
    name: 'H1: isBrandedHistory falls back to prototype chain',
    edits: [
      {
        file: '../src/historyTypes.ts',
        find: `export const isBrandedHistory = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && brandedHistories.has(value)`,
        replace: `export const isBrandedHistory = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && (brandedHistories.has(value) || brandedHistories.has(Object.getPrototypeOf(value)))`,
      },
    ],
    tests,
  },
  {
    name: 'H2: replayPrefix omits runtime _tag guard for Witness/Authored',
    edits: [
      {
        file: '../src/historyReplay.ts',
        find: `  if (history._tag !== 'Recorded' && history._tag !== 'Generated') {
    return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
  }
  if (history._tag === 'Recorded' && Option.isSome(history.previous)) {`,
        replace: `  if (false && history._tag !== 'Recorded' && history._tag !== 'Generated') {
    return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
  }
  if (history._tag === 'Recorded' && Option.isSome(history.previous)) {`,
      },
    ],
    tests,
  },
  {
    name: 'H3: rec.make secret-flow check skips field values',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `          for (let k = 0; k < specArg.value.length; k++) {
            const fieldName = specArg.value[k]![0]
            const valNode = node.args[k + 1]!
            const sub = checkWrite([...target, fieldName], valNode)
            if (Result.isFailure(sub)) return sub
          }`,
        replace: `          for (let k = 0; k < specArg.value.length; k += 2) {
            const fieldName = specArg.value[k]![0]
            const valNode = node.args[k + 1]!
            const sub = checkWrite([...target, fieldName], valNode)
            if (Result.isFailure(sub)) return sub
          }`,
      },
    ],
    tests,
  },
  {
    name: 'H4: validateAst keeps global seen set across sibling fields',
    edits: [
      {
        file: '../src/historyRedact.ts',
        find: `  try {
    return validateAstInner(ast, place, allowRedactedHere, visiting)
  } finally {
    visiting.delete(ast)
  }`,
        replace: `  return validateAstInner(ast, place, allowRedactedHere, visiting)`,
      },
    ],
    tests,
  },
  {
    name: 'H4: collectRedactedPaths keeps global seen set across sibling fields',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `    if (SchemaAST.isArrays(ast)) {
      for (let i = 0; i < ast.elements.length; i++) {
        collectRedactedPaths(ast.elements[i]!, [...prefix, String(i)], out, visiting)
      }
      for (const rest of ast.rest) {
        collectRedactedPaths(rest, [...prefix, '*'], out, visiting)
      }
      return out
    }
    return out
  } finally {
    visiting.delete(ast)
  }`,
        replace: `    if (SchemaAST.isArrays(ast)) {
      for (let i = 0; i < ast.elements.length; i++) {
        collectRedactedPaths(ast.elements[i]!, [...prefix, String(i)], out, visiting)
      }
      for (const rest of ast.rest) {
        collectRedactedPaths(rest, [...prefix, '*'], out, visiting)
      }
      return out
    }
    return out
  } finally {
    // leaked visiting entry
  }`,
      },
    ],
    tests,
  },
  {
    name: 'H5: SymbolField does not step into struct symbol properties',
    edits: [
      {
        file: '../src/historyWire.ts',
        find: `      if (next.some(isRedactedBranch) || next.length === 0) return Result.succeed(out)`,
        replace: `      if (false && next.some(isRedactedBranch)) return Result.succeed(out)`,
      },
    ],
    tests,
  },
  {
    name: 'H6: fromHost skips stateRedacted check before arms loop',
    edits: [
      {
        file: '../src/historyRunner.ts',
        find: `      if (stateRedacted.length > 0) {
        return yield* refusal(
          host.name,
          HOST_PASS,
          'machine state contains a redacted schema place',
          {
            at: ['state'],
          },
        )
      }`,
        replace: `      if (false && stateRedacted.length > 0) {
        return yield* refusal(
          host.name,
          HOST_PASS,
          'machine state contains a redacted schema place',
          {
            at: ['state'],
          },
        )
      }`,
      },
    ],
    tests,
  },
  {
    name: 'H6: fromHost skips strict emitted decode',
    edits: [
      {
        file: '../src/historyRunner.ts',
        find: `                  if (ac !== undefined && Option.isSome(ac.emittedDecode)) {
                    try {
                      emitted.push(
                        ac.emittedDecode.value.decode(unesc.success, {
                          onExcessProperty: 'error',
                        }) as EmitOfMachine<M>,
                      )
                    } catch {
                      return yield* new RunFailed({ reason: 'invalid-answer', at: [] })
                    }
                  } else {`,
        replace: `                  if (false && ac !== undefined && Option.isSome(ac.emittedDecode)) {
                    emitted.push(unesc.success as EmitOfMachine<M>)
                  } else {`,
      },
    ],
    tests,
  },
  {
    name: 'H7: setOwnSafe assigns __proto__ directly',
    edits: [
      {
        file: '../src/historyEscape.ts',
        find: `  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  } else {`,
        replace: `  if (false && key === '__proto__') {
    target[key] = value
  } else {`,
      },
    ],
    tests,
  },
  {
    name: 'M1: escapeWireValue preserves metakit/Redacted at non-redacted positions',
    edits: [
      {
        file: '../src/historyEscape.ts',
        find: `  if (
    curAst !== undefined &&
    isExactRedactedMarker(value) &&
    (isRedactedAst(curAst) || Option.isSome(isNullOrRedacted(curAst)))
  ) {
    return value
  }`,
        replace: `  if (isExactRedactedMarker(value)) {
    return value
  }`,
      },
    ],
    tests,
  },
  {
    name: 'M2: verify skips charging budget on Rejected entries',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: `    for (let i = 0; i < h.entries.length; i++) {
      if (stepsUsed >= budget.steps) {
        return yield* finishRun({ _tag: 'Exceeded', budget: 'steps', entry: i })
      }
      stepsUsed++

      const entry = h.entries[i]!`,
        replace: `    for (let i = 0; i < h.entries.length; i++) {
      const entry = h.entries[i]!`,
      },
    ],
    tests,
  },
  {
    name: 'M3: hash trusts unbranded { history, hash } object',
    edits: [
      {
        file: '../src/historyEncode.ts',
        find: `  const verifiedHash = getVerifiedHash(history)
  if (Option.isSome(verifiedHash)) return Effect.succeed(verifiedHash.value)`,
        replace: `  if ('history' in history) return Effect.succeed(history.hash)`,
      },
    ],
    tests,
  },
  {
    name: 'M5: optionalKey(Redacted) marker is not omitted on decode',
    edits: [
      {
        file: '../src/historyEscape.ts',
        find: `    if (
      curAst !== undefined &&
      isOptionalRedactedProp(curAst, k) &&
      isExactRedactedMarker(value[k])
    ) {
      continue
    }`,
        replace: `    if (false && curAst !== undefined && isOptionalRedactedProp(curAst, k) && isExactRedactedMarker(value[k])) {
      continue
    }`,
      },
    ],
    tests,
  },
  {
    name: 'L1: decode allows non-exact Authored expectation on redacted command',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: `              if (arm !== undefined && commandHasRedacted(arm, command)) {
                return yield* new HistoryDecodeError({
                  phase: 'schema',
                  detail: \`entry \${i}: non-exact expectation cannot hold a redacted command\`,
                })
              }`,
        replace: `              if (false && arm !== undefined && commandHasRedacted(arm, command)) {
                return yield* new HistoryDecodeError({
                  phase: 'schema',
                  detail: \`entry \${i}: non-exact expectation cannot hold a redacted command\`,
                })
              }`,
      },
    ],
    tests,
  },
  {
    name: 'Pass2-H1: isRedactedStateTarget accepts if only some union variant redacts',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `  return branches.length > 0 && branches.every(isRedactedLeafAst)`,
        replace: `  return branches.length > 0 && branches.some(isRedactedLeafAst)`,
      },
    ],
    tests,
  },
  {
    name: 'Pass2-H2: commandHasRedacted ignores omitted optionalKey(Redacted)',
    edits: [
      {
        file: '../src/historyWitness.ts',
        find: `        if (absenceOf(prop.type).forms.omitted && isRedactedAst(prop.type)) {
          return true
        }`,
        replace: `        if (false && absenceOf(prop.type).forms.omitted && isRedactedAst(prop.type)) {
          return true
        }`,
      },
    ],
    tests,
  },
  {
    name: 'Pass2-H3: findRedactedPlacesInStart skips Array containers',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `    if (SchemaAST.isArrays(cur) && Array.isArray(value)) {`,
        replace: `    if (false && SchemaAST.isArrays(cur) && Array.isArray(value)) {`,
      },
    ],
    tests,
  },
  {
    name: 'Pass2-H4: verify skips 0-entry Witness rejection and arm match check',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: `      if (h.entries.length === 0 || lastAnswer === undefined) {`,
        replace: `      if (false && (h.entries.length === 0 || lastAnswer === undefined)) {`,
      },
    ],
    tests,
  },
  {
    name: 'Pass2-H5: checkIdentity skips required foreign ops not in pins.foreign',
    edits: [
      {
        file: '../src/historyWitness.ts',
        find: `    for (const tag of allArmTags) {
      const arm = machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>
      for (const part of transitionParts({ ...arm, ensures: Option.none() })) {
        collectForeignOps(part.node, requiredForeign)
      }
    }`,
        replace: `    for (const _tag of allArmTags) {
      // dropped required foreign ops collection
    }`,
      },
    ],
    tests,
  },
  {
    name: 'Pass2-H6: brandHistory does not freeze branded histories',
    edits: [
      {
        file: '../src/historyTypes.ts',
        find: `export const brandHistory = <T extends object>(value: T): T & { readonly [Made]: true } => {
  freezeShallowDeep(value)
  brandedHistories.add(value)
  return value as T & { readonly [Made]: true }
}`,
        replace: `export const brandHistory = <T extends object>(value: T): T & { readonly [Made]: true } => {
  brandedHistories.add(value)
  return value as T & { readonly [Made]: true }
}`,
      },
    ],
    tests,
  },
  {
    name: 'Pass2-M1: verify skips start-state taint check on Raw commands',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: `        case 'Raw': {
          if (tainted.size > 0) {`,
        replace: `        case 'Raw': {
          if (false && tainted.size > 0) {`,
      },
    ],
    tests,
  },
  {
    name: 'Pass2-M2: decodeOutcome allows non-empty emitted on zero-emit arm',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: `          if (arm !== undefined && arm.emits.length === 0 && outcome.emitted.length > 0) {`,
        replace: `          if (false && arm !== undefined && arm.emits.length === 0 && outcome.emitted.length > 0) {`,
      },
    ],
    tests,
  },
  {
    name: 'Pass2-M3: containsLiveRedacted ignores Map entries',
    edits: [
      {
        file: '../src/historyRunner.ts',
        find: `  if (value instanceof Map) {`,
        replace: `  if (false && value instanceof Map) {`,
      },
    ],
    tests,
  },
  {
    name: 'Pass2-M4: unescapeWireValue skips optionalKey(Redacted) inside metakit/Escape',
    edits: [
      {
        file: '../src/historyEscape.ts',
        find: `        if (
          curAst !== undefined &&
          isOptionalRedactedProp(curAst, k) &&
          isExactRedactedMarker(inner[k])
        ) {
          continue
        }`,
        replace: `        if (false && curAst !== undefined && isOptionalRedactedProp(curAst, k) && isExactRedactedMarker(inner[k])) {
          continue
        }`,
      },
    ],
    tests,
  },
  {
    name: 'Pass3-H1: snapshotHistory shallow-copies entries instead of deepFreezeClone',
    edits: [
      {
        file: '../src/historyReplay.ts',
        find: `  const entries = deepFreezeClone(raw.entries) as ReadonlyArray<unknown>`,
        replace: `  const entries = [...raw.entries] as ReadonlyArray<unknown>`,
      },
    ],
    tests,
  },
  {
    name: 'Pass3-H2: valueHasRedactedForAst skips Option<Struct> unwrapping',
    edits: [
      {
        file: '../src/historyWitness.ts',
        find: `    const opt = optionInner(cur)
    if (Option.isSome(opt)) {
      const held = readHeld(value)
      return held !== null && valueHasRedactedForAst(opt.value, held, visiting)
    }`,
        replace: `    const opt = optionInner(cur)
    if (false && Option.isSome(opt)) {
      const held = readHeld(value)
      return held !== null && valueHasRedactedForAst(opt.value, held, visiting)
    }`,
      },
    ],
    tests,
  },
  {
    name: 'Pass3-H2: valueHasRedactedForAst skips ReadonlyMap values',
    edits: [
      {
        file: '../src/historyWitness.ts',
        find: `    const map = mapOf(cur)
    if (Option.isSome(map) && value instanceof Map) {`,
        replace: `    const map = mapOf(cur)
    if (false && Option.isSome(map) && value instanceof Map) {`,
      },
    ],
    tests,
  },
  {
    name: 'Pass3-H3: containsLiveRedacted ignores getter descriptors',
    edits: [
      {
        file: '../src/historyRunner.ts',
        find: `    if ('get' in desc || 'set' in desc) return true`,
        replace: `    if (false && ('get' in desc || 'set' in desc)) return true`,
      },
    ],
    tests,
  },
  {
    name: 'Pass3-M1: isOptionalRedactedProp uses .some instead of .every over unions',
    edits: [
      {
        file: '../src/historyEscape.ts',
        find: `    return matching.length > 0 && matching.every(member => isOptionalRedactedProp(member, field))`,
        replace: `    return matching.length > 0 && matching.some(member => isOptionalRedactedProp(member, field))`,
      },
    ],
    tests,
  },
  {
    name: 'Pass3-L1: History.witness skips claim.arm === tag check for Ensures',
    edits: [
      {
        file: '../src/historyWitness.ts',
        find: `        Ensures: ({ arm: claimArm }) => {
          if (claimArm !== tag || Option.isNone(tr.ensures)) return false`,
        replace: `        Ensures: () => {
          if (Option.isNone(tr.ensures)) return false`,
      },
    ],
    tests,
  },
]
