/**
 * Mutations for `Rec` (`packages/metakit/src/ops/rec.ts`): every semantic
 * branch of `make`, `with`, `pick`, `omit`, and `merge` must be killed by
 * `rec.test.ts`.
 */
const tests = ['packages/metakit/test/rec.test.ts']

export default [
  {
    name: 'make skips auto-filling _tag literal',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: `      : name === '_tag'
        ? Option.map(literalOf(property.type), literal => Node.Lit({ value: literal }))
        : Option.none()`,
        replace: '      : Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'make drops extra-field refusal',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: `  const extra = Object.keys(given).find(name => !declared.has(name))
  if (extra !== undefined) {
    throw new Error(\`[metakit] Rec.make: "\${extra}" is not a field of this struct\`)
  }`,
        replace: '',
      },
    ],
    tests: [...tests, 'packages/metakit/test/rec-symbol-fields.test.ts'],
  },
  {
    name: 'make drops missing required field refusal',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: 'if (Option.isNone(value) && !optional) {',
        replace: 'if (Option.isNone(value) && name === undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'with ignores changes and keeps original fields',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: 'Object.hasOwn(changes, name)',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'with drops unknown-field refusal',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: `if (extra !== undefined) {
      throw new Error(\`[metakit] Rec.with: "\${extra}" is not a field of this record\`)
    }`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'buildRecNode drops nullable If wrapper',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: `  return Option.match(presentCond, {
    onNone: () => recNode,
    onSome: cond => Node.If({ cond, then: recNode, otherwise: nullLit }),
  })`,
        replace: '  return recNode',
      },
    ],
    tests,
  },
  {
    name: 'pick skips Struct.pick mapFields',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: '    (struct, names) => struct.mapFields(Struct.pick(names as ReadonlyArray<never>)),',
        replace: '    struct => struct,',
      },
    ],
    tests,
  },
  {
    name: 'omit uses Struct.pick instead of Struct.omit',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: '    (struct, names) => struct.mapFields(Struct.omit(names as ReadonlyArray<never>)),',
        replace:
          '    (struct, names) => struct.mapFields(Struct.pick(names as ReadonlyArray<never>)),',
      },
    ],
    tests,
  },
  {
    name: 'merge lets left win over right on overlapping keys',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: 'fromRight.has(name) ? right : left',
        replace: 'declaredNames(left.ast).has(name) ? left : right',
      },
    ],
    tests,
  },
  {
    name: 'merge drops right presence condition when both operands are nullable',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: `onSome: rightCond =>
            Option.some(
              nodeOf(
                Bool.and(
                  wrapNode<unknown, boolean>(leftCond),
                  wrapNode<unknown, boolean>(rightCond),
                ),
              ),
            ),`,
        replace: 'onSome: () => Option.some(leftCond),',
      },
    ],
    tests,
  },
]
