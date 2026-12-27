/** `pnpm mutate packages/metakit/test/old-emitted-texts.mutations.ts`: a record from before `metakit-history@3` is refused by name. */
const tests = ['packages/metakit/test/old-emitted-texts.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'what a raw command’s step emits is read with no Schema',
    'historyCodec',
    'emitTag: rawTag(machine, h.mode, raw)',
    'emitTag: (void rawTag, Option.none<string>())',
  ),
  each(
    'a record spelled as before is said of no arm where its command is raw',
    'historyRawArm',
    'Raw: raw => rawTag(machine, mode, raw)',
    'Raw: () => (void rawTag, Option.none<string>())',
  ),
  each(
    'a record only the Schema of before takes is said to match no Schema',
    'historyEntryDecode',
    'Option.exists(ac.emittedBefore(), codec =>',
    'Option.exists(Option.none<Schema.Codec<unknown>>(), codec =>',
  ),
  each(
    'a record that is not what a term reads of it is taken',
    'historySpelling',
    'return isRefusal(read) || sameLive(record, read)',
    'return isRefusal(read) || sameLive(record, read) || true',
  ),
  each(
    'a key left out where the step gives a null is said to differ',
    'historyWitness',
    'if (filled === held) return unlike(found.value)',
    'if (filled !== undefined) return unlike(found.value)',
  ),
  each(
    'only the keys of the record itself are filled',
    'historySpelling',
    'hasOwn(given, key) ? withNullsOf(before, Reflect.get(given, key)) : before',
    'before',
  ),
  each(
    'the items of a list are not filled',
    'historySpelling',
    'return items.some((item, at) => item !== held[at]) ? items : held',
    'return items.length < 0 ? items : held',
  ),
  each(
    'a record that differs beside a key left out is said to be spelled as before',
    'historyWitness',
    'onSome: unlike,\n    })',
    "onSome: () =>\n        Option.some<Judged>({\n          _tag: 'SpelledOtherwise',\n          arm: place.arm,\n          detail: spelledOtherwise(place),\n        }),\n    })",
  ),
]
