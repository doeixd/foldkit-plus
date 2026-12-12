/** A read that failed: said as an alert, so it interrupts. */
import type { SlotView } from 'foldkit-mixins'
import type { Html, HtmlBuilder } from 'foldkit/html'

export const view = <Message>(
  status: SlotView.SlotBuilder<Message>,
  h: HtmlBuilder<Message>,
  text: string,
): Html => h.p(status.attrs([h.Role('alert')]), [text])
