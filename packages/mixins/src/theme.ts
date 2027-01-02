/**
 * `foldkit-mixins/theme`: the root export's `Theme` plus the page-level
 * pieces. `root` and `scoped` turn tokens into unlayered `:root` and
 * selector rules for `Style.stylesheet`; `make` is a theme of typed knob
 * values, and `standard` every shipped token with a theme's knobs;
 * `schemeScript` and `chooseScheme` keep a reader's light or dark choice, and
 * `knobScript` and `chooseKnobs` the knob values of a theme they made.
 */
import * as Knob from './theme/knob.js'

export * as Knobs from './knobsMembers.js'
export * as Theme from './themeMembers.js'
export * as Themes from './themesMembers.js'

export { compose, define, lightDark, ref, variables, VAR_PREFIX } from './theme/core.js'
export type { Refs, Theme as ThemeValue, ThemeTokens } from './theme/core.js'
export {
  containerFluidProgress,
  containerFluidRatio,
  fluidRatio,
  fluidType,
} from './theme/fluid.js'
export type { FluidTypeOptions, Viewport } from './theme/fluid.js'
export { root, scoped } from './theme/root.js'
export type { Overrides, RootOptions } from './theme/root.js'
export {
  breakpointWidths,
  concentric,
  inContainer,
  ladder,
  nested,
  nests,
  role,
  tokens,
} from './theme/tokens.js'
export type { FluidRole, Role, Rung, Tokens } from './theme/tokens.js'
/** The icons the shipped components draw themselves, which a pack must hold. */
export type { IconName as ChromeIcon } from './theme/iconMasks.js'
export { Knob }
export type {
  KnobAt,
  KnobSet,
  KnobTheme,
  PathOf,
  Standard,
  Values,
  ValueOf,
} from './theme/knobs.js'
export type { Choice, Control, Knob as KnobOf, Schemed, Variables } from './theme/knob.js'

// `Themes.apply` shows one theme, `Themes.choose` shows and keeps it, and `Themes.script` shows the
// kept one before the first paint. `themeChanges` streams the name another tab chose, for a Subscription.
export { themeChanges, THEME_KEY } from './theme/runtime.js'
export type { ThemeNames } from './theme/runtime.js'
export type { StandardTokens, Themes as ThemesOf } from './theme/themes.js'
export { raise, raisedSurface } from './theme/raise.js'
export type { Palette } from './theme/oklch.js'
export {
  chooseScheme,
  COLOR_SCHEME_HINT_HEADERS,
  currentScheme,
  SCHEME_KEY,
  schemeChanges,
  schemeOfHint,
  schemeScript,
} from './theme/scheme.js'
export type { Scheme } from './theme/scheme.js'
export { chooseKnobs, KNOBS_FORMAT, KNOBS_KEY, knobScript } from './theme/knobsKept.js'
export type { KnobsChoice, KnobsPlace } from './theme/knobsKept.js'
