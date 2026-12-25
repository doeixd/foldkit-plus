import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

// One file per source module: a page then keeps only the modules it reads, as
// from source (#215). Linked into one file, `sideEffects: false` had nothing to
// drop. `scripts/test/publishedBuild.test.ts` holds it.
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
      'effect',
      'foldkit',
      'foldkit-bundle',
      'foldkit-entity',
      'foldkit-form',
      'foldkit-remote',
      'foldkit-surface',
    ],
  },
})
