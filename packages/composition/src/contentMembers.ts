/**
 * The members of `Content`: `define` makes a capability of the application's
 * own, and the others are the ones every catalog shares.
 */
import type { Content } from './content.js'

/** A capability of the application's own: `Content.define('Pricing')`. */
export const define = <const Name extends string>(name: Name): Content<Name> => {
  if (name.length === 0) throw new Error('Content.define: a capability needs a name')
  return Object.freeze({ _tag: 'Content', name })
}

/** A section of a page: what a page's root holds. */
export const Section = /* @__PURE__ */ define('Section')
/** Block-level content in the flow of a section: headings, text, images. */
export const Flow = /* @__PURE__ */ define('Flow')
/** Content inside a line of text. */
export const Inline = /* @__PURE__ */ define('Inline')
/** Something a visitor acts on: a button, a link, a form. */
export const Interactive = /* @__PURE__ */ define('Interactive')
/** An image, a video, an embed. */
export const Media = /* @__PURE__ */ define('Media')
/** Content read from the application's data: a product grid, a list of posts. */
export const Data = /* @__PURE__ */ define('Data')
