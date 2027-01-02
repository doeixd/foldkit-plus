/**
 * What the single and multi listbox views share: the transcribed view
 * (`./listboxShared.js`) bound to a behavior, and the helper that ends a
 * leave only once it is drawn (#400). Its own module, so `Multi` can be a
 * module of its own that `./listboxView.js` re-exports without a cycle.
 */
import * as UpstreamListbox from '@foldkit/ui/listbox'
import type { Model as SingleModel, Message } from '@foldkit/ui/listbox'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineView, type View as SubmodelView } from 'foldkit/submodel'
import type { ReturnWithOutMessage } from 'foldkit/update'
import {
  computeRender,
  type ListboxRenderInfo,
  type SharedBehavior,
  type SharedViewInputs,
} from './listboxShared.js'
import { leaveDrawn } from './leaveDrawn.js'
import { drawListbox } from './popupView.js'

/** Upstream's markup from the computed bundles: the default `toView`. */
export const defaultToView =
  (h: HtmlBuilder<Message>) =>
  (render: ListboxRenderInfo): Html =>
    drawListbox(render, h)

export const makeSharedView = (
  behavior: SharedBehavior,
): SubmodelView<SingleModel, Message, SharedViewInputs> => {
  const view = (
    model: SingleModel,
    viewInputs: SharedViewInputs,
    h: HtmlBuilder<Message>,
  ): Html => {
    const render = computeRender(model, viewInputs, h, behavior)
    return (viewInputs.toView ?? defaultToView(h))(render)
  }
  return defineView<SingleModel, Message, SharedViewInputs>(view)
}

// Upstream's update and helpers, each ending a leave only once it is drawn (#400).
export const drawn = <Model, Out>(result: ReturnWithOutMessage<Model, Message, Out>) =>
  leaveDrawn(UpstreamListbox.DetectMovementOrAnimationEnd, result)
