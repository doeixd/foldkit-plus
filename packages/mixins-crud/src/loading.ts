/**
 * What a read says before it has an answer, wherever rows or a value are not
 * the thing to draw. `Loading`, `Empty` and `Failure` each draw one paragraph
 * on the application's own status slot: the words are the caller's, the `role`
 * and `aria-busy` are not negotiable. `ListView` and `DetailView` draw these
 * for their own states.
 */
import { Utilities } from 'foldkit-mixins/utilities'
import type { SlotView } from 'foldkit-mixins'
import type { Html, HtmlBuilder } from 'foldkit/html'

/** Busy while the first answer is awaited, so loading is told from empty. */
export const view = <Message>(
  status: SlotView.SlotBuilder<Message>,
  h: HtmlBuilder<Message>,
  text: string,
): Html => h.p(status.attrs([h.Role('status'), h.AriaBusy(true)]), [text])

/**
 * @deprecated Use `Utilities.busyReveal` from `foldkit-mixins/utilities`, the
 * same Style: busy text said only once the wait is noticeable.
 */
export const shown = Utilities.busyReveal
