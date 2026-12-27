/**
 * What a page holds that takes `step` alone from `@doeixd/metakit/transition`: the readers of a
 * term, and none of what reads a place by its Schema (#978). A definition made on the page or
 * decoded with its Schema brings that reader itself (`test/place-readers.test.ts`).
 */
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { expect, it } from 'vitest'
import { workerMutation } from '../../../scripts/mutation-plugin.mjs'

const packageDir = fileURLToPath(new URL('../', import.meta.url))

/** The modules with code in a page of `program`, by their file names. */
const modulesOf = async (program: string): Promise<ReadonlyArray<string>> => {
  const { metafile } = await build({
    stdin: { contents: program, loader: 'ts', resolveDir: packageDir },
    conditions: ['foldkit-plus:source'],
    bundle: true,
    minify: true,
    treeShaking: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    metafile: true,
    logLevel: 'silent',
    plugins: [workerMutation()],
  })
  return Object.values(metafile.outputs)
    .flatMap(({ inputs }) => Object.entries(inputs))
    .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
    .map(([file]) => file.split('/').at(-1)!)
}

/** Effect's Schema modules and ours that read a Schema. */
const readsSchemas =
  /^Schema|^(schema|placeReaders|placeGuide|placeParts|readText|listElement)\w*\./

it('holds no reader of a Schema where it only steps', { timeout: 60_000 }, async () => {
  const modules = await modulesOf("export { step } from '@doeixd/metakit/transition'")
  expect(modules).toContain('placeReading.ts')
  expect(modules.filter(file => readsSchemas.test(file))).toEqual([])
})

it('holds them where it makes a transition', { timeout: 60_000 }, async () => {
  const modules = await modulesOf("export { make } from '@doeixd/metakit/transition'")
  expect(modules).toContain('placeReaders.ts')
  expect(modules).toContain('SchemaAST.js')
})
