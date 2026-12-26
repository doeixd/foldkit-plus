const tests = ['packages/metakit/test/receiver-branches.test.ts']
export default [
  {
    name: 'only the fields declared by some arm participate in agreement',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: "} else if (typeof context !== 'string') {\n      const common = context.record(",
        replace: '} else if (false) {\n      const common = context.record(',
      },
    ],
    tests,
  },
  {
    name: 'conflicting list plans silently lose the hold',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: "else if (typeof context !== 'string' && arrayMemberCount > 1)",
        replace: 'else if (false)',
      },
    ],
    tests,
  },
  {
    name: 'a structural branch reinterprets an opaque alternative',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: "if (typeof context !== 'string' && opaque)",
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'Void delegates the conversion of its records to another arm',
    edits: [
      {
        file: '../src/receiverPolicy.ts',
        find: 'SchemaAST.isVoid(member) ||',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'an empty struct lets a list plan convert its elements',
    edits: [
      {
        file: '../src/receiverPolicy.ts',
        find: 'member.propertySignatures.length === 0 &&',
        replace: 'false &&',
      },
    ],
    tests,
  },
  {
    name: 'the receiver unfolds every alias anew',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'const prior = held.get(value)',
        replace: 'const prior = undefined',
      },
    ],
    tests,
  },
  {
    name: 'the receiver ignores the holder when the input is shared',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'let held = phase.held.get(plan)\n  if (held === undefined) {\n    held = facts()\n    phase.held.set(plan, held)',
        replace:
          'let held = phase.held.get(phase.links)\n  if (held === undefined) {\n    held = facts()\n    phase.held.set(phase.links, held)',
      },
    ],
    tests,
  },
  {
    name: 'multiple invocations share a result cache',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: 'root => value => applyHoldPlan(value, root, NothingStood, undefined, { links, held: facts() })',
        replace:
          'root => { const held = facts(); return value => applyHoldPlan(value, root, NothingStood, undefined, { links, held }) }',
      },
    ],
    tests,
  },
  {
    name: 'agreed untagged records lose the common plan',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: 'if (Option.isSome(common)) parts.push(common.value)',
        replace: 'if (Option.isSome(common)) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'tagged receivers no longer hold fields',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: 'parts.push(variants.value)',
        replace: 'return Option.none()',
      },
    ],
    tests,
  },
]
