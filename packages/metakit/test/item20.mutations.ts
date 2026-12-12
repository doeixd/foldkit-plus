/**
 * W12 item 20 (fact-backed specialization, receipts, judge under facts) and
 * core review H8 (`Arr.sum` unsafe-integer / mixed float overflow).
 * `pnpm mutate packages/metakit/test/item20.mutations.ts`.
 */
const tests = ['packages/metakit/test/item20.test.ts']

export default [
  {
    name: 'drops assumptions from the specialization receipt',
    edits: [
      {
        file: '../src/ops/factQuery.ts',
        find: '          recordAssumptions(trace, source.assumptions)\n          trace.applied.push(',
        replace: '          trace.applied.push(',
      },
    ],
    tests,
  },
  {
    name: 'treats an Unknown verdict from a FactSource as True',
    edits: [
      {
        file: '../src/ops/factQuery.ts',
        find: `      if (Verdict.isFalse(verdict)) {
        sink?.onFact(source, target, 'false', false, Option.fromUndefinedOr(source.evidence))
        return Option.some(false)
      }
      lastUnknown = verdict`,
        replace: `      if (Verdict.isFalse(verdict)) {
        sink?.onFact(source, target, 'false', false, Option.fromUndefinedOr(source.evidence))
        return Option.some(false)
      }
      return Option.some(true)`,
      },
    ],
    tests,
  },
  {
    name: 'ignores False verdicts from a FactSource',
    edits: [
      {
        file: '../src/ops/factQuery.ts',
        find: `      if (Verdict.isFalse(verdict)) {
        sink?.onFact(source, target, 'false', false, Option.fromUndefinedOr(source.evidence))
        return Option.some(false)
      }`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'skips Match arm resolution from a FactSource',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: `        if (activeFacts.length > 0) {
          const matched = matchWithFacts(on, match, activeFacts, sink)
          if (Option.isSome(matched)) {
            return 'arm' in matched.value
              ? visit(matched.value.arm, env, activeFacts, inBranch)
              : Node.Lit({ value: matched.value.value })
          }
        }`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'skips constant folding from a FactSource',
    edits: [
      {
        file: '../src/ops/factQuery.ts',
        find: `export const constantWithFacts = (
  candidate: Node.Node,
  sources: ReadonlyArray<FactSource>,
  sink: FactSink | undefined,
): Option.Option<unknown> => {`,
        replace: `export const constantWithFacts = (
  candidate: Node.Node,
  sources: ReadonlyArray<FactSource>,
  sink: FactSink | undefined,
): Option.Option<unknown> => {
  return Option.none()`,
      },
    ],
    tests,
  },
  {
    name: 'skips branch narrowing inside unresolved If arms',
    edits: [
      {
        file: '../src/ops/factQuery.ts',
        find: `export const narrowBranchFacts = (
  sources: ReadonlyArray<FactSource>,
  cond: Node.Node | undefined,
): readonly [ReadonlyArray<FactSource>, ReadonlyArray<FactSource>] =>
  sources.length > 0 && cond !== undefined
    ? [narrowFacts(sources, cond, true), narrowFacts(sources, cond, false)]
    : [sources, sources]`,
        replace: `export const narrowBranchFacts = (
  sources: ReadonlyArray<FactSource>,
  _cond: Node.Node | undefined,
): readonly [ReadonlyArray<FactSource>, ReadonlyArray<FactSource>] => [sources, sources]`,
      },
    ],
    tests,
  },
  {
    name: 'skips fact settlement on algebraically rewritten single-candidate calls',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: `          if ('call' in made) {
            const rewrittenCall = Node.Call({
              op: made.call,
              args: [made.operand, Node.Lit({ value: made.literal })],
            })
            return settleCallWithFacts(
              rewrittenCall,
              env === partialEnv ? current : undefined,
              activeFacts,
            )
          }`,
        replace: `          if ('call' in made) {
            return Node.Call({
              op: made.call,
              args: [made.operand, Node.Lit({ value: made.literal })],
            })
          }`,
      },
    ],
    tests,
  },
  {
    name: 'omits bound evidence when recording a verified identity claim',
    edits: [
      {
        file: '../src/ops/lawsForeign.ts',
        find: `        observer?.onClaimApplied(
          op,
          'identity',
          permitted.value.assurance,
          permitted.value.evidence,
        )`,
        replace: `        observer?.onClaimApplied(op, 'identity', permitted.value.assurance, Option.none())`,
      },
    ],
    tests,
  },
  {
    name: 'silently drops T19 no-schema note on identity rewrite',
    edits: [
      {
        file: '../src/ops/lawsForeign.ts',
        find: `        if (!withinSchema(operand, index, strict) || !returnedDirectly(operand)) {
          observer?.onClaimLeftAlone(
            'no-schema',
            \`\${opName}: claim "identity" needs a Schema on operand \${index} within its argument and result Schemas\`,
          )
          return Option.none()
        }`,
        replace: `        if (!withinSchema(operand, index, strict) || !returnedDirectly(operand)) {
          return Option.none()
        }`,
      },
    ],
    tests,
  },
  {
    name: 'ignores FactSource in Expr.judge',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: `  const initialFacts = normalizeFacts(facts)`,
        replace: `  const initialFacts = normalizeFacts(undefined)`,
      },
    ],
    tests,
  },
  {
    name: 'reports fact-proved judge True verdicts as concrete',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: `      Known: ({ value }) =>
        value === true && tracker.used
          ? Verdict.True<Node.Refusal>(tracker.evidence)
          : knownVerdict(value),`,
        replace: `      Known: ({ value }) => knownVerdict(value),`,
      },
    ],
    tests,
  },
  {
    name: 'Abstract.facts ignores Expr.refine invariants on root Schema',
    edits: [
      {
        file: '../src/abstract/factSource.ts',
        find: '    hypotheses.push(...rulesUnder(input, []).map(normalize))\n  } else {',
        replace: '  } else {',
      },
    ],
    tests,
  },
  {
    name: 'Abstract.facts ignores explicit assume invariants',
    edits: [
      {
        file: '../src/abstract/factSource.ts',
        find: '  for (const inv of options?.assume ?? []) {',
        replace: '  for (const inv of [] as ReadonlyArray<Expr.Expr<never, boolean | null>>) {',
      },
    ],
    tests,
  },
  {
    name: 'Expr.residualize drops the receipt when facts is supplied',
    edits: [
      {
        file: '../src/exprRead.ts',
        find: `  if (options?.facts !== undefined) {
    return specialize(expr, partialEnv, options)
  }`,
        replace: `  if (options?.facts !== undefined) {
    return wrap(residualizeNode(expr.node, partialEnv, options?.foreign, options?.rewritePolicy, options?.facts))
  }`,
      },
    ],
    tests,
  },
  {
    name: 'factQuery skips -0 normalization on constantWithFacts',
    edits: [
      {
        file: '../src/ops/factQuery.ts',
        find: '      const value = raw === undefined ? null : Object.is(raw, -0) ? 0 : raw',
        replace: '      const value = raw === undefined ? null : raw',
      },
    ],
    tests,
  },
  {
    name: 'factQuery skips settleRowsWithFacts',
    edits: [
      {
        file: '../src/ops/factQuery.ts',
        find: `  built !== undefined && sources.length > 0 && (foldId === 'any' || foldId === 'every')
    ? decideWithFacts(built, undefined, sources, sink)
    : Option.none()`,
        replace: '  Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'finalizeReceipt keeps unreachable leftAlone entries from dropped branches',
    edits: [
      {
        file: '../src/ops/factQuery.ts',
        find: '    if (!reachable.has(entry.term)) continue',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Arr.sum accepts unsafe integer elements past ±(2^53−1) (H8)',
    edits: [
      {
        file: '../src/ops/folds.ts',
        find: `  const unsafe = values.find(value => Math.abs(value) > Number.MAX_SAFE_INTEGER)
  if (unsafe !== undefined) {
    return new Node.Refusal({
      reason: 'unsafe-integer',
      at: at(rows),
      detail: \`the value \${unsafe} is past ±(2^53−1)\`,
    })
  }`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Arr.sum accepts mixed float sums overflowing into unsafe integers (H8)',
    edits: [
      {
        file: '../src/ops/folds.ts',
        find: `    if (Number.isInteger(sum) && !Number.isSafeInteger(sum)) {
      return new Node.Refusal({
        reason: 'unsafe-integer',
        at: at(rows),
        detail: 'the total is past ±(2^53−1)',
      })
    }`,
        replace: '',
      },
    ],
    tests,
  },
]
