/** The members of `RichTextBlock`. */
import { Schema } from 'effect'
import * as RichText from 'foldkit-richtext'
import { Block } from '../block.js'
import type { Content } from '../content.js'

/**
 * A Block whose one prop is `body`, a rich-text Document the Kit accepts:
 * `RichTextBlock.define('Text', { kit: ArticleKit, provides: [Content.Flow] })`.
 */
export const define = <const Name extends string>(
  name: Name,
  config: { readonly kit: RichText.Kit; readonly provides: ReadonlyArray<Content> },
) =>
  Block.define(name, {
    Props: Schema.Struct({ body: RichText.Document }),
    provides: config.provides,
    check: props =>
      RichText.validate(props.body, config.kit).map(finding => ({
        path: finding.node === undefined ? ['body'] : ['body', finding.node],
        message: finding.message,
      })),
  })
