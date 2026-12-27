/**
 * How a draft's values are written and read, broken in turn:
 * `pnpm mutate packages/cms-drizzle/test/draftValues.mutations.ts`.
 */
const editor = '../../cms/src/editor.ts'
const tests = ['packages/cms-drizzle/test/draftValues.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  one(
    'a draft is saved as the form holds it',
    editor,
    "eachKey(form.partial(editor.form) as object, 'write')",
    'form.partial(editor.form) as Readonly<Record<string, unknown>>',
  ),
  one(
    'a draft is read as the form holds it',
    editor,
    'Option.orElse(read(value), () => held(value))',
    'held(value)',
  ),
  one(
    'an older draft loses the keys it kept as the form held them',
    editor,
    'Option.orElse(read(value), () => held(value))',
    'read(value)',
  ),
  one(
    'the server reads a draft as anything but JSON',
    '../src/index.ts',
    'Schema.toCodecJson(handler.Input)',
    'handler.Input',
  ),
]
