/**
 * What a read that converts with no Schema gives of a value another migration stored.
 * `pnpm mutate packages/metakit/test/composition-parts.mutations.ts`
 */
export default [
  {
    name: 'the page guide of a part another Schema declares refuses an Option it does not name',
    edits: [
      {
        file: '../src/placeGuideRead.ts',
        find: "opens: of === 'stillHeld',",
        replace: 'opens: false,',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a converted read passes on as it is held a part no Schema describes',
    edits: [
      {
        file: '../src/replaceReads.ts',
        find: 'return converts ? convertedAgain(given, read, computed) : given\n        },',
        replace: 'return given\n        },',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'an Option that may be whole or opened is picked, not refused',
    edits: [
      {
        file: '../src/placeGuideRead.ts',
        find: 'const undecided = maySayNothing(held)',
        replace: 'const undecided = false',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a write to a place read alike stores what the Option was opened to',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: 'if (mine === undefined) {',
        replace: 'if (mine === undefined) { return Option.none()',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a known value is read as it is held where a term gives it opened',
    edits: [
      {
        file: '../src/replaceReads.ts',
        find: 'readKnown(literalGives(value), read, at, computed)',
        replace: 'readKnown(value, read, at, computed)',
      },
    ],
    tests: ['packages/metakit/test/composition-sweep.test.ts'],
  },
  {
    name: 'a read by a Schema that says nothing is taken for the one that declares an Option',
    edits: [
      {
        file: '../src/readTwice.ts',
        find: "if (saysNothing(inOption(first)) && formOf(second) === 'option') return NEITHER",
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a read that converted is read by a Schema that passes parts on',
    edits: [
      {
        file: '../src/replaceReads.ts',
        find: 'if (!converts || !Option.exists(read.ast, hasUndescribed)) return bySecond()',
        replace: 'return bySecond()',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a guide is asked of its first entry alone what it does not describe',
    edits: [
      {
        file: '../src/placeGuideData.ts',
        find: "guide.some(entry => refsOf(entry).includes('any'))",
        replace: "refsOf(guide[at]!).includes('any')",
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a page compares a literal that holds an Option by its plain shape',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: "if (op.id !== 'null.isNull' && args.some(givesOptionLiteral))",
        replace: 'if (false)',
      },
    ],
    tests: ['packages/metakit/test/undeclared-option.test.ts'],
  },
  {
    name: 'a page folds a literal that holds an Option by its plain shape',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: 'if (!passesOn && Option.exists(rows.value, givesOptionLiteral))',
        replace: 'if (false)',
      },
    ],
    tests: ['packages/metakit/test/undeclared-option.test.ts'],
  },
  {
    name: 'a page writes the Option of a literal as a plain record',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: "const option = (held: J.Js) => J.invoke(use(scope.unit, 'toOption'), [held])",
        replace:
          "const option = (held: J.Js) => J.record([['_tag', J.value('Some')], ['value', held]])",
      },
    ],
    tests: ['packages/metakit/test/undeclared-option.test.ts'],
  },
  {
    name: 'a value read again is made of what the first read gave',
    edits: [
      {
        file: '../src/ops/enteredAs.ts',
        find: 'if (isReading(second) && same(second.whole(), entered)) return second',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/migration-carried-values.test.ts'],
  },
  {
    name: 'a member of a union that lacks a key it may leave out does not take the value',
    edits: [
      {
        file: '../src/valueAdmits.ts',
        find: '(stillHeld && admits(field.check, null))',
        replace: 'false',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a member of a union that holds a set does not take the value',
    edits: [
      {
        file: '../src/valueAdmits.ts',
        find: '? admitsList(check, listOf(setItems(value)), shape)',
        replace: '? false',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a set still held is asked for the list it is read as',
    edits: [
      {
        file: '../src/placeGuideRead.ts',
        find: "return of === 'stillHeld'",
        replace: "return of === 'again'",
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a page reads again what a read gave',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: 'isStored ? heldAst(scope, value) : Option.none()',
        replace: 'Option.none()',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a page reads again the row a read found',
    edits: [
      {
        file: '../src/compileHeldAgain.ts',
        find: "value.fold.id === 'find' &&",
        replace: 'false &&',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a page reads a value and its fallback again by one Schema',
    edits: [
      {
        file: '../src/compileHeldAgain.ts',
        find: "value.op.id === 'null.coalesce'",
        replace: 'false',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a value is stored as it is held at a place that holds nothing otherwise',
    edits: [
      {
        file: '../src/heldAlike.ts',
        find: 'some(own, holdsNothing) === some(into, holdsNothing) &&',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/undeclared-places.test.ts'],
  },
  {
    name: 'a value read is stored as it is held whatever its place is',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: 'this.#from === undefined || this.#from.#holdsAlike(place)',
        replace: 'true',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a page stores a value as it is held whatever its place is',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: 'partsMoveAsHeld(inOption(held.value), to)',
        replace: 'true',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a member that cannot take a value says how it is stored',
    edits: [
      {
        file: '../src/heldAlike.ts',
        find: 'own(name) === undefined && !mayHold(type).noValue',
        replace: 'false',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a value no Schema describes is not passed on as it is held',
    edits: [
      {
        file: '../src/heldAlike.ts',
        find: "if (parts.kind === 'none' && parts.any) return true",
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a Some of nothing is lost where the two places hold otherwise',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: 'Option.exists(held.#narrowed(), readsSomeAsNothing)',
        replace: 'false',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a page loses a Some of nothing where the two places hold otherwise',
    edits: [
      {
        file: '../src/loweredPlaced.ts',
        find: 'if (readsSomeAsNothing(held))',
        replace: 'if (false)',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a part of a value read by two places is read by the first alone',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: 'if (!isReading(part) || (from ?? this.#held) === undefined) return part',
        replace: 'if (true) return part',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'what is held is forgotten where a parameter says nothing of it',
    edits: [
      {
        file: '../src/ops/enteredAs.ts',
        find: 'isReading(made) && isReading(second) ? made.beside(second) : made',
        replace: 'made',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'a page forgets what is held where a parameter says nothing of it',
    edits: [
      {
        file: '../src/compileHeldAgain.ts',
        find: 'if (Option.isSome(again)) return heldAst(scope, again.value[0])',
        replace: 'if (Option.isSome(again)) return Option.none()',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
  {
    name: 'the rows kept of a list forget what the list held',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: 'return kept && held.over(kept)',
        replace: 'return held',
      },
    ],
    tests: ['packages/metakit/test/composition-parts.test.ts'],
  },
]
