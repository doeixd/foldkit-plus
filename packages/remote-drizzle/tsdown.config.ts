import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

// One file per source module, relative imports left as written: a page then
// keeps only the modules it reads, as from source (#215). Linked into one file,
// `sideEffects: false` had nothing to drop. `scripts/test/publishedBuild.test.ts`
// holds it.
export default defineConfig({
  entry: ['src/**/*.ts'],
  fixedExtension: false,
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  plugins: [effectByPath()],
  deps: {
    neverBundle: [
      /^\.\.?\//,
      /^@doeixd\/metakit(\/.*)?$/,
      'effect',
      /^foldkit-entity(\/.*)?$/,
      'foldkit-remote',
      'foldkit-remote-server',
      'foldkit-surface',
      'drizzle-orm',
    ],
  },
})
