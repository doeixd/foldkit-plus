/**
 * Forked combobox views: the single and multi variants over the shared
 * transcription in `./comboboxShared.js`. Each `create` binds the upstream
 * bundle for the item type and swaps in the view, and ends a leave only
 * once it is drawn (#400); state, Messages, update, Commands, Mounts, and
 * subscriptions stay upstream. If upstream
 * gains a seam, delete both modules; on a bump, re-transcribe and re-run
 * the battery.
 */
import { Option } from 'effect'
import * as UpstreamCombobox from '@foldkit/ui/combobox'
import type {
  Bundle as UpstreamSingleBundle,
  Model as SingleModel,
  ViewInputs as UpstreamSingleInputs,
} from '@foldkit/ui/combobox'
import type { Message } from '@foldkit/ui/combobox'
import type { Html } from 'foldkit/html'
import { defineView, type View as SubmodelView } from 'foldkit/submodel'
import { drawn, makeSharedView } from './comboboxBase.js'
import type { ComboboxRenderInfo, ExtraInputs } from './comboboxShared.js'

export { defaultToView, type SharedBehavior, type SharedViewInputs } from './comboboxBase.js'

const singleShared = makeSharedView({ ariaMultiSelectable: false })

export type {
  ComboboxChipRender,
  ComboboxGroupRender,
  ComboboxHeadingRender,
  ComboboxItemRender,
  ComboboxRenderInfo,
  ExtraInputs,
} from './comboboxShared.js'

/** Upstream single view inputs plus the seam and this package's extras. */
export type SingleViewInputs<Item extends string> = UpstreamSingleInputs<Item> &
  Readonly<{ toView?: (render: ComboboxRenderInfo) => Html }> &
  ExtraInputs

const singleViewImpl = defineView<SingleModel, Message, SingleViewInputs<string>>(
  (model, { maybeSelectedValue, toView, ...baseInputs }, h) =>
    singleShared(
      model,
      {
        ...baseInputs,
        selectedValues: Option.toArray(maybeSelectedValue),
        toView,
      },
      h,
    ),
)

/** Upstream single `Bundle` with the forked `view`. */
export type SingleBundle<Item extends string = string> = Omit<
  UpstreamSingleBundle<Item>,
  'view'
> & {
  readonly view: SubmodelView<SingleModel, Message, SingleViewInputs<Item>>
}

/** Pairs the forked single view with upstream's `update` and helpers. */
export const create = <Item extends string = string>(): SingleBundle<Item> => {
  const bound = UpstreamCombobox.create<Item>()
  return {
    update: (model, message) => drawn(bound.update(model, message)),
    selectItem: (model, item, displayText) => drawn(bound.selectItem(model, item, displayText)),
    open: model => drawn(bound.open(model)),
    close: (model, restingInputValue) => drawn(bound.close(model, restingInputValue)),
    view: singleViewImpl as unknown as SubmodelView<SingleModel, Message, SingleViewInputs<Item>>,
  }
}

export * as Multi from './comboboxMulti.js'
export type { Bundle as MultiBundle, ViewInputs as MultiViewInputs } from './comboboxMulti.js'
