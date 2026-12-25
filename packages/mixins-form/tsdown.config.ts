import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

export default defineConfig({
  entry: ['src/index.ts', 'src/ui.ts', 'src/recipes.ts', 'src/declared.ts'],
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
      'foldkit-form',
      'foldkit-mixins',
      'foldkit-mixins-ui',
    ],
  },
})
