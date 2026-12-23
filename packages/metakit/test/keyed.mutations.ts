// The keyed list (W12 item 42): the pin, the row it reads, and the duplicate-key refusal.
const folds = '../src/ops/folds.ts'
const pin = '../src/keyedPin.ts'
const keyed = '../src/keyedList.ts'
const table = '../src/keyedTable.ts'
const holds = '../src/writeHolds.ts'
const observe = '../src/transitionObserve.ts'

const reads = 'packages/metakit/test/keyed-reads.test.ts'
const agreement = 'packages/metakit/test/keyed-agreement.test.ts'
const value = 'packages/metakit/test/keyed.test.ts'
const writes = 'packages/metakit/test/arr-keyed.test.ts'

export default [
  {
    name: 'the pin dropped: a keyed fold reads every row',
    edits: [
      {
        file: folds,
        find: 'if (Option.isNone(pinned)) return Option.none()',
        replace: 'return Option.none()',
      },
    ],
    tests: [reads],
  },
  {
    name: 'a pin with the key on the right is not seen',
    edits: [
      {
        file: pin,
        find: 'if (flipped !== undefined && Option.isNone(Node.unbound(left)))',
        replace: 'if (false)',
      },
    ],
    tests: [reads],
  },
  {
    name: 'a conjunct that may refuse on another row still pins',
    edits: [
      {
        file: pin,
        find: 'return conjuncts.every(other => other === conjunct || safeConjunct(other))',
        replace: 'return conjuncts.every(other => other === conjunct || true)',
      },
    ],
    tests: [agreement],
  },
  {
    name: 'the pinned fold reads the wrong row',
    edits: [
      {
        file: folds,
        find: 'const one = Option.toArray(list.get(key))',
        replace: 'const one = Option.toArray(list.at(0))',
      },
    ],
    tests: [agreement],
  },
  {
    name: 'every over a pinned test forgets the other rows fail it',
    edits: [
      {
        file: folds,
        find: 'Option.some(list.size > one.length ? false : result)',
        replace: 'Option.some(result)',
      },
    ],
    tests: [agreement],
  },
  {
    name: 'a removal by key drops the row even where it is kept',
    edits: [
      {
        file: folds,
        find: 'Option.some(result === one ? list : list.remove(key))',
        replace: 'Option.some(list.remove(key))',
      },
    ],
    tests: [agreement],
  },
  {
    name: 'a fold over a held list that changes nothing does not return it',
    edits: [
      {
        file: folds,
        find: 'return result === elements ? source : source.rebuild(result)',
        replace: 'return source.rebuild(result)',
      },
    ],
    tests: [agreement, writes],
  },
  {
    name: 'a replacement that takes another row key is not refused',
    edits: [
      {
        file: keyed,
        find: 'if (next !== key && ordOf(this, next) !== undefined) return duplicate(this.keyField, next)',
        replace: '',
      },
    ],
    tests: [value, agreement, writes],
  },
  {
    name: 'an insertion of a held key is not refused',
    edits: [
      {
        file: keyed,
        find: 'if (ordOf(this, key) !== undefined) return duplicate(this.keyField, key)',
        replace: '',
      },
    ],
    tests: [value, agreement, writes],
  },
  {
    name: 'a list built with two rows of one key is not refused',
    edits: [
      {
        file: '../src/keyRow.ts',
        find: 'if (found.has(key)) return duplicateKey(field, key)',
        replace: '',
      },
    ],
    tests: [value, writes],
  },
  {
    name: 'renumbering a window leaves the old order keys',
    edits: [{ file: '../src/keyedTree.ts', find: 'next[i] = ords[i - from]!', replace: '' }],
    tests: [value],
  },
  {
    name: 'a key of -0 is held apart from 0',
    edits: [
      {
        file: '../src/portable.ts',
        find: 'return value === value ? value + 0 : refusals.nan()',
        replace: 'return value === value ? value : refusals.nan()',
      },
    ],
    tests: [value],
  },
  {
    name: 'an array written where a keyed list is stays an array',
    edits: [
      {
        file: holds,
        find: '  const built = keyed(held)',
        replace: '  const built: unknown = held',
      },
    ],
    tests: [writes],
  },
  {
    name: 'a keyed patch is observed as the whole list',
    edits: [
      {
        file: observe,
        find: 'if (isHeldList(previous) && isHeldList(next)) {',
        replace: 'if (false) {',
      },
    ],
    tests: [writes],
  },

  {
    name: 'the walk draws keys so far apart that no write meets a held one',
    edits: [
      {
        file: './keyed.test.ts',
        find: '({ id: `k${draw(400)}`, n: draw(1000) })',
        replace: '({ id: `k${draw(4e9)}`, n: draw(1000) })',
      },
    ],
    tests: [value],
  },
  {
    name: 'the walk never takes the last kind of write',
    edits: [
      {
        file: './keyed.test.ts',
        find: 'steps[draw(steps.length)]!',
        replace: 'steps[draw(steps.length - 1)]!',
      },
    ],
    tests: [value],
  },
]
