/** The members of `Inert`: queries over a view drawn with the inert builder. */
export {
  all,
  byLabel,
  byRole,
  bySlot,
  byTag,
  children,
  classes,
  css,
  draw,
  fixedInline,
  missingTokens,
  pressed,
  style,
  text,
  unslotted,
  value,
} from './testingCore.js'
/** The sheet `styles({ prune })` ships: here, not on `Theme`, so a browser bundle reading `Theme` holds none of it. */
export { prune } from './theme/prune.js'
