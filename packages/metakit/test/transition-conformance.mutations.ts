const tests = ['packages/metakit/test/transition-conformance.test.ts']

// The three holes of #692, each put back; the generated sweep must find each, not only its hand-written case.
export default [
  {
    name: 'an unread check on the written field is ignored (#692)',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '  const unread = unreadOf(info)\n',
        replace: '  const unread = Option.none<Expr.UnreadCheck>()\n',
      },
    ],
    tests,
  },
  {
    name: 'a union is matched by its first member (#692)',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '  return present(source).every(member => targets.includes(member))',
        replace: '  return targets.includes(present(source)[0]!)',
      },
    ],
    tests,
  },
  {
    name: 'any number fits a finite field (#692)',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '  if (info.finite && !finite) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a value that may be NaN into a number field is no gap, so the solver proves past its type',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '    return Option.getOrElse(numberTypeGap(this, value, info), () => this.unvalued(value))',
        replace: '    return this.unvalued(value)',
      },
    ],
    tests,
  },
  {
    name: 'an If is split again inside its own split',
    edits: [
      {
        file: '../src/abstract/state.ts',
        find: '      if (splitting.has(node)) {',
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a witness leaves out a field the solver does not model',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: "    if (info.sort !== 'struct') flat[name] = value.value",
        replace:
          "    if (info.sort !== 'struct' && info.sort !== 'other') flat[name] = value.value",
      },
    ],
    tests,
  },
  {
    name: 'a witness gives an absent key as null',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: "        if (info.sort !== 'struct' && own.as !== 'omitted') flat[name] = null",
        replace: "        if (info.sort !== 'struct') flat[name] = null",
      },
    ],
    tests,
  },
]
