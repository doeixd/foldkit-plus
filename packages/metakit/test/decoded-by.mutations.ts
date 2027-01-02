// A class's or a codec's own transformation, run with no parser.
const tests = ['packages/metakit/test/decoded-by.test.ts']
const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/decodedBy.ts', find, replace }],
  tests,
})

export default [
  mutation(
    'a constructor that throws is not caught',
    '  } catch {\n    return undefined\n',
    '  } catch (thrown) {\n    throw thrown\n',
  ),
  mutation('a refusal is given as the value', 'effect.value : undefined', 'effect.value : effect'),
  mutation('an Option is given for what it holds', 'Option.getOrUndefined(option)', 'option'),
]
