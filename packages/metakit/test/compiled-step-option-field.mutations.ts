const tests = ['packages/metakit/test/compiled-step-option-field.test.ts']

export default [
  {
    name: 'a single Effect Option makes the whole literal stored',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: "logicalParts(scope, into, hoist(scope.unit, 'k', code), from)",
        replace: "hoist(scope.unit, 'k', code)",
      },
    ],
    tests,
  },
  {
    name: 'a single logical record makes the whole literal logical',
    edits: [
      {
        file: '../src/compileHeld.ts',
        find: 'return { code, from: { guide, at } }',
        replace: 'return { code, from: { guide, at: null } }',
      },
    ],
    tests,
  },
  {
    name: 'a composed record moves all its children as held',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: 'logicalParts(scope, into, again, moves ? from : undefined)',
        replace: 'again',
      },
    ],
    tests,
  },
  {
    name: 'a stored Option hides logical children of its payload',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: 'payloadParts(stored.held, plan.inner, insideOption(phase))',
        replace: 'stored.held',
      },
    ],
    tests,
  },
  {
    name: 'a whole copied row treats every child as logical',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: 'if (opensOption(phase)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a whole copied row treats every child as held',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: 'return optionPayload(raw)',
        replace: 'return raw',
      },
    ],
    tests,
  },
  {
    name: 'a find wraps the payload its callback already prepared',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: "if (rows.fold.id === 'find') return result",
        replace: "if (rows.fold.id === 'find') return payloadAt(scope, into, result)",
      },
    ],
    tests,
  },
  {
    name: 'a found Option row hands its opened payload to storage as a wrapper',
    edits: [
      {
        file: '../src/compileGiven.ts',
        find: 'payloadAt(scope, into, value),',
        replace: 'value,',
      },
    ],
    tests,
  },
  {
    name: 'a composed call wraps its argument before reading it again',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: 'lower(scope, value, undefined, Option.map(from, inOption))',
        replace: 'lower(scope, value, undefined, from)',
      },
    ],
    tests,
  },
  {
    name: 'an Option-shaped record escapes projection at a closed destination',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: 'isTable(value) || isEffectOption(value, effect)',
        replace: 'isTable(value) || readOpt(value, effect) !== undefined',
      },
    ],
    tests: ['packages/metakit/test/place-answers.test.ts'],
  },
  {
    name: 'a logical Some or None is the outer storage wrapper',
    edits: [
      {
        file: '../src/loweredBase.ts',
        find: 'plainOption(value) === undefined ? value : toOption(value)',
        replace: 'value',
      },
    ],
    tests,
  },
  {
    name: 'a compiled path leaves the Option wrapper on a read',
    edits: [
      {
        file: '../src/loweredOption.ts',
        find: 'return option === undefined ? value : heldIn(option)',
        replace: 'return value',
      },
    ],
    tests,
  },
  {
    name: 'a compiled write stores a present zero as None',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: 'if (value === null) return none()',
        replace: 'if (value === null || value === 0) return none()',
      },
    ],
    tests,
  },
  {
    name: 'the bundle treats Options as nullable integer slots',
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: 'if (forms.none) return refuse(describeAst(ast))',
        replace:
          "if (forms.none) return Result.succeed({ path: segments, kind: 'int', nullable: true })",
      },
    ],
    tests,
  },
]
