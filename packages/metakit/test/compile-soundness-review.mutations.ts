const tests = ['packages/metakit/test/compile-soundness-review.test.ts']

const loweredOps = '../src/loweredOps.ts'
const plainOption = '../src/plainOption.ts'
const loweredWrittenCheck = '../src/loweredWrittenCheck.ts'
const loweredBase = '../src/loweredBase.ts'
const compileMigration = '../src/compileMigration.ts'
const heldAsts = '../src/passes/heldAsts.ts'
const loweredWritten = '../src/loweredWritten.ts'

export default [
  {
    name: 'H1: kleene short-circuits before checking ill-typed operands',
    edits: [
      {
        file: loweredOps,
        find: `  const other = indexWhere(args, arg => arg !== null && typeof arg !== 'boolean')
  if (other >= 0) throw ill(id, 'a boolean', args[other])
  if (includes(args, decided)) return decided`,
        replace: `  if (includes(args, decided)) return decided
  const other = indexWhere(args, arg => arg !== null && typeof arg !== 'boolean')
  if (other >= 0) throw ill(id, 'a boolean', args[other])`,
      },
    ],
    tests,
  },
  {
    name: 'H2a: isIn checks Array.isArray before screening needle',
    edits: [
      {
        file: loweredOps,
        find: `  screenEquality('eq.in', [needle])
  if (!isArray(haystack)) throw ill('eq.in', 'an array of candidates', haystack)`,
        replace: `  if (!isArray(haystack)) throw ill('eq.in', 'an array of candidates', haystack)
  screenEquality('eq.in', [needle])`,
      },
    ],
    tests,
  },
  {
    name: 'H2b: isIn uses Array.prototype.some skipping sparse holes',
    edits: [
      {
        file: loweredOps,
        find: `  for (let i = 0; i < haystack.length; i++) {
    const item = haystack[i]
    if (same(needle, item === undefined ? null : item)) return true
  }
  return false`,
        replace: `  return haystack.some(item => same(needle, item === undefined ? null : item))`,
      },
    ],
    tests,
  },
  {
    name: 'H3: issueAt treats Some(null) as None',
    edits: [
      {
        file: loweredWrittenCheck,
        find: `          return issueAt(check.value, option.held) === undefined ? undefined : []`,
        replace: `          return option.held === null || issueAt(check.value, option.held) === undefined ? undefined : []`,
      },
    ],
    tests,
  },
  {
    name: 'H4a: read skips Set canonicalization',
    edits: [
      {
        file: loweredBase,
        find: `  value === undefined ? null : value === 0 ? 0 : isSet(value) ? canonicalSet(value) : value`,
        replace: `  value === undefined ? null : value === 0 ? 0 : value`,
      },
    ],
    tests,
  },
  {
    name: 'H4b: equalityRefusal ignores Set and KeyedTable',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: `  const items = isSetObject(value) ? setItems(value) : tableRows(value)
  if (items !== undefined) {
    for (let index = 0; index < items.length; index++) {
      const refused = equalityRefusal(at, items[index], seen, open, finite)
      if (refused !== undefined) return refused
    }
    return undefined
  }`,
        replace: `  const items = undefined
  if (items !== undefined) {
    return undefined
  }`,
      },
    ],
    tests,
  },
  {
    name: 'H5: same ignores Date and Effect Equal protocol',
    edits: [
      {
        file: loweredBase,
        find: `  const leftTime = dateTime(a)
  const rightTime = dateTime(b)
  if (leftTime !== undefined || rightTime !== undefined)
    return leftTime !== undefined && rightTime !== undefined && objectIs(leftTime, rightTime)`,
        replace: `  const leftTime = dateTime(a)
  const rightTime = dateTime(b)
  if (false && (leftTime !== undefined || rightTime !== undefined)) return false`,
      },
    ],
    tests,
  },
  {
    name: 'H6: at ignores KeyedTable indexed reads',
    edits: [
      {
        file: loweredBase,
        find: `  if (isTable(from)) {
    if (!matches(ARRAY_INDEX, key)) return null`,
        replace: `  if (false && isTable(from)) {
    if (!matches(ARRAY_INDEX, key)) return null`,
      },
    ],
    tests,
  },
  {
    name: 'H7: compileMigration returns GuardRefused instead of Guard(false) on non-boolean when',
    edits: [
      {
        file: compileMigration,
        find: `                    failure(unit, { _tag: 'Guard', answer: null }),
                    failure(unit, { _tag: 'Guard', answer: false }),`,
        replace: `                    failure(unit, { _tag: 'Guard', answer: null }),
                    failure(unit, { _tag: 'GuardRefused', refusal: null }),`,
      },
    ],
    tests,
  },
  {
    name: 'M2: compileMigration reports Input instead of State on invalid from',
    edits: [
      {
        file: compileMigration,
        find: `                    ['_tag', J.value('State')],`,
        replace: `                    ['_tag', J.value('Input')],`,
      },
    ],
    tests,
  },
  {
    name: 'H8: walkAstOptions allows Union([Option(T), Unknown/Any])',
    edits: [
      {
        file: heldAsts,
        find: `    if (hasOpt && others.some(member => SchemaAST.isUnknown(member) || SchemaAST.isAny(member))) {`,
        replace: `    if (false && hasOpt && others.some(member => SchemaAST.isUnknown(member) || SchemaAST.isAny(member))) {`,
      },
    ],
    tests,
  },
  {
    name: 'M1a: plainOption accepts extra keys on None',
    edits: [
      {
        file: plainOption,
        find: `  if (tag.value === 'None') return keys === 1 ? NONE : undefined`,
        replace: `  if (tag.value === 'None') return NONE`,
      },
    ],
    tests,
  },
  {
    name: 'M1b: admits accepts extra keys on None',
    edits: [
      {
        file: loweredWritten,
        find: `  return option?.read === 'none' ||`,
        replace: `  return (typeof value === 'object' && value !== null && (value as { _tag?: unknown })._tag === 'None') || option?.read === 'none' ||`,
      },
    ],
    tests,
  },
  {
    name: 'M1c: a step run in this process builds a plain Some',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: '  if (effect !== undefined) {\n    const out: object = create(effect.someProto)',
        replace:
          '  if (effect !== undefined && false) {\n    const out: object = create(effect.someProto)',
      },
    ],
    tests,
  },
]
