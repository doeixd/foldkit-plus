/** Nothing to show, once read: said as a status, never as busy. */
import type { SlotView } from 'foldkit-mixins'
import type { Html, HtmlBuilder } from 'foldkit/html'

export const view = <Message>(
  status: SlotView.SlotBuilder<Message>,
  h: HtmlBuilder<Message>,
  text: string,
): Html => h.p(status.attrs([h.Role('status')]), [text])
