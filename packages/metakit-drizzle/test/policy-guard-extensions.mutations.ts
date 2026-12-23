/**
 * Mutation specification for `test/policy-guard-extensions.test.ts`.
 * Each mutation disables one security or correctness guard of the Row 255 policy extensions.
 */
const tests = ['packages/metakit-drizzle/test/policy-guard-extensions.test.ts']

export default [
  {
    name: 'policyMake: skip conjoining onNext(always) on next-reading rules (H1 tenant escape)',
    edits: [
      {
        file: '../../metakit/src/policyMake.ts',
        find: '        : readsNext(rawNode)\n          ? [...alwaysNodes, ...onNextAlwaysNodes, rawNode]\n          : [...alwaysNodes, rawNode]',
        replace: '        : [...alwaysNodes, rawNode]',
      },
    ],
    tests,
  },
  {
    name: 'policyMake: leave Node.Opaque unbound in onNext (H4 stale-row bypass)',
    edits: [
      {
        file: '../../metakit/src/policyMake.ts',
        find: "        run: handedAsHeld((env, foreign, evaluate) => {\n          const hasNext = env !== null && typeof env === 'object' && Object.hasOwn(env, 'next')\n          const nextRow = hasNext ? (env as Record<string, unknown>).next : undefined\n          return run(rebindRow(env, hasNext, nextRow), foreign, evaluate)\n        }),",
        replace:
          '        run: handedAsHeld((env, foreign, evaluate) => run(env, foreign, evaluate)),',
      },
    ],
    tests,
  },
  {
    name: 'policyMake: allow unknown/next Opaque in substituteNext (H4)',
    edits: [
      {
        file: '../../metakit/src/policyMake.ts',
        find: '        throw new Error(\n          `[metakit/policy] Policy.substituteNext: cannot substitute "next" into opaque "${o.name}"`,\n        )',
        replace: '        return o',
      },
    ],
    tests,
  },
  {
    name: 'policyMake: allow unscoped RowsOver.Related folds inside Policy.make (Row 205)',
    edits: [
      {
        file: '../../metakit/src/policyMake.ts',
        find: '          if (scope === undefined) {\n            throw new Error(\n              `[metakit/policy] Policy.make: rule "${ruleName}" folds related rows "${relation.name}" without Policy.readable or Policy.allRows`,\n            )\n          }',
        replace: '          if (scope === undefined) return',
      },
    ],
    tests,
  },
  {
    name: 'policyMake: drop AllRows disclosure collection in collectScopes (H3)',
    edits: [
      {
        file: '../../metakit/src/policyMake.ts',
        find: '          AllRows: ({ relation, disclosure }) => {\n            out.push({ rule: ruleName, relation, disclosure })\n          },',
        replace: '          AllRows: () => {},',
      },
    ],
    tests,
  },
  {
    name: 'policyCompose: silently overwrite colliding always rule with different expression',
    edits: [
      {
        file: '../../metakit/src/policyCompose.ts',
        find: '      if (Node.key(rawAlways[k]!) !== Node.key(expr.node)) {\n        throw new Error(\n          `[metakit/policy] Policy.compose: colliding always rule "${k}" with different expressions`,\n        )\n      }',
        replace: '      rawAlways[k] = expr.node',
      },
    ],
    tests,
  },
  {
    name: 'policyCompose: silently overwrite colliding rule in Policy.compose',
    edits: [
      {
        file: '../../metakit/src/policyCompose.ts',
        find: '    if (Object.hasOwn(rawA, k)) {\n      throw new Error(`[metakit/policy] Policy.compose: colliding rule "${k}"`)\n    }',
        replace:
          '    if (false && Object.hasOwn(rawA, k)) {\n      throw new Error(`[metakit/policy] Policy.compose: colliding rule "${k}"`)\n    }',
      },
    ],
    tests,
  },
  {
    name: 'policyCompose: allow dropping always rule via keep in Policy.restrict',
    edits: [
      {
        file: '../../metakit/src/policyCompose.ts',
        find: '      if (Object.hasOwn(alwaysLookup, ref.name) && alwaysLookup[ref.name] === ref) {\n        throw new Error(\n          `[metakit/policy] Policy.restrict: cannot drop always-applying rule "${ref.name}"`,\n        )\n      }',
        replace:
          '      if (false && Object.hasOwn(alwaysLookup, ref.name) && alwaysLookup[ref.name] === ref) {\n        throw new Error(\n          `[metakit/policy] Policy.restrict: cannot drop always-applying rule "${ref.name}"`,\n        )\n      }',
      },
    ],
    tests,
  },
  {
    name: 'policyScope: allow double-wrapping a ScopedRelation',
    edits: [
      {
        file: '../../metakit/src/policyScope.ts',
        find: '    ScopedRelation: () => {\n      throw new Error(\n        `[metakit/policy] ${who}: relation is already scoped; do not wrap a scoped relation twice`,\n      )\n    },',
        replace:
          '    ScopedRelation: s => (s.source._tag === "Relation" ? s.source.name : s.source.relation.name),',
      },
    ],
    tests,
  },
  {
    name: 'policyScope: allow next/input-reading rule in Policy.readable',
    edits: [
      {
        file: '../../metakit/src/policyScope.ts',
        find: '  if (readsNext(checked.node) || readsSlice(checked.node, \'input\')) {\n    throw new Error(\n      `[metakit/policy] Policy.readable: rule "${checked.name}" reads "next" or "input" (or uses an opaque without declared reads), which a related-row read rule cannot read`,\n    )\n  }',
        replace:
          "  if (false && (readsNext(checked.node) || readsSlice(checked.node, 'input'))) {}",
      },
    ],
    tests,
  },
  {
    name: 'policyRun: collapse Denied(null) into Denied(false) in Policy.decide',
    edits: [
      {
        file: '../../metakit/src/policyRun.ts',
        find: "        : { _tag: 'Denied', because: value === null ? 'null' : 'false' },",
        replace: "        : { _tag: 'Denied', because: 'false' },",
      },
    ],
    tests,
  },
  {
    name: 'relationScope: drop Opt.coalesce(reboundReadRule, false) in scopedWhere (every null leak)',
    edits: [
      {
        file: '../../metakit/src/relationScope.ts',
        find: '      const visible = Node.Call({\n        op: coalesceOp,\n        args: [rebindReadRule(readRule, binder), Node.Lit({ value: false })],\n      })',
        replace: '      const visible = rebindReadRule(readRule, binder)',
      },
    ],
    tests,
  },
]
