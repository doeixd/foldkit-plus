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
    tests,
  },
  {
    name: 'make drops missing required field refusal',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: `    if (Option.isNone(value)) {
      if (SchemaAST.isOptional(property.type)) continue
      throw new Error(\`[metakit] Rec.make: missing required field "\${name}"\`)
    }`,
        replace: `    if (Option.isNone(value)) {
      continue
    }`,
      },
    ],
    tests,
  },
  {
    name: 'make drops Option wrapping on Option fields',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: '    spec.push([name, Option.isSome(Path.optionInner(property.type))])',
        replace: '    spec.push([name, false])',
      },
    ],
    tests,
  },
  {
    name: 'with ignores changes and keeps original fields',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: `    name =>
      Object.hasOwn(changes, name)
        ? Option.some(toNode(changes[name] as ExprInput<never, unknown>))
        : Option.fromUndefinedOr(info.fields.get(name)),`,
        replace: '    name => Option.fromUndefinedOr(info.fields.get(name)),',
      },
    ],
    tests,
  },
  {
    name: 'with drops unknown-field refusal',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: `  const extra = Object.keys(changes).find(name => !declared.has(name))
  if (extra !== undefined) {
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
        find: `    name =>
      right.fields.has(name)
        ? Option.some(right.fields.get(name)!)
        : Option.fromUndefinedOr(left.fields.get(name)),`,
        replace: `    name =>
      left.fields.has(name)
        ? Option.some(left.fields.get(name)!)
        : Option.fromUndefinedOr(right.fields.get(name)),`,
      },
    ],
    tests,
  },
  {
    name: 'merge drops right presence condition when both operands are nullable',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: `        onSome: rightCond =>
          Option.some(
            Bool.and(wrap<unknown, boolean>(leftCond), wrap<unknown, boolean>(rightCond)).node,
          ),`,
        replace: '        onSome: () => Option.some(leftCond),',
      },
    ],
    tests,
  },
]
