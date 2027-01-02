import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

// One file per source module, relative imports left as written: a page then
// keeps only the modules it reads, as from source (#215), and `Form`, `Input`
// and `Declared` stay ESM namespaces, so a page keeps only the members it reads
// (rule 29). Linked, `sideEffects: false` had nothing to drop, and a namespace
// became an object of getters keeping every member.
// `scripts/test/publishedBuild.test.ts` holds it.
export default defineConfig({
  entry: ['src/**/*.ts'],
  unbundle: true,
  fixedExtension: false,
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  plugins: [effectByPath()],
  deps: {
    neverBundle: [
      /^\.\.?\//,
      'effect',
      /^@doeixd\/metakit(\/.*)?$/,
      /^foldkit(\/.*)?$/,
      'foldkit-bundle',
      'foldkit-entity',
      'foldkit-metadata',
    ],
  },
})
