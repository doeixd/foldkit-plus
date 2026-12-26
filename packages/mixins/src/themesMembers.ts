/**
 * The members of `Themes`, themes installed by name:
 * `Themes.make({ iris, cobalt }, { initial: 'iris' })`; `apply` shows one,
 * `choose` shows and keeps it, and `script` shows the kept one before the
 * first paint.
 */
export {
  applyTheme as apply,
  chooseTheme as choose,
  themeScript as script,
} from './theme/runtime.js'
export { make } from './theme/themes.js'
