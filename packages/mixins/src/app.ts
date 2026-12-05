/**
 * `foldkit-mixins/app`: an application's style setup, fixed once. Every
 * application on the standard layers writes the same preamble: its theme's
 * tokens, their references, the `app` layer passed to each style, and a page
 * stylesheet of the layer order, the reset, the tokens and the body defaults.
 * `AppStyle.make` is that preamble as a value.
 */
import * as AppStyleMembers from './appMembers.js'
import type { AppStyle as AppStyleShape } from './appMembers.js'
import type { ThemeTokens } from './theme/core.js'

export type AppStyle<Own extends ThemeTokens> = AppStyleShape<Own>
export { AppStyleMembers as AppStyle }
// `AppStyle` is an alias, so the interface `make` returns is exported under its own name too: a
// declaration file that names an inferred `AppStyle` needs a path to that symbol.
export type {
  AppStyle as AppStyleShape,
  AppStyleOptions,
  AppStyleOptionsFor,
  AppStyleThemesOptions,
} from './appMembers.js'
