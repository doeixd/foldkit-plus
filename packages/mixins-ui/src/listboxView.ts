/**
 * Forked listbox views: the single and multi variants over the shared
 * transcription in `./listboxShared.js`. Each `create` binds the upstream
 * bundle for the item/value pair and swaps in the view, and ends a leave
 * only once it is drawn (#400); state, Messages, update, Commands, Mounts,
 * and subscriptions stay upstream.
 */
import { Option } from 'effect'
import * as UpstreamListbox from '@foldkit/ui/listbox'
import type {
  Bundle as UpstreamSingleBundle,
  Model as SingleModel,
  ViewInputs as UpstreamSingleInputs,
} from '@foldkit/ui/listbox'
import type { Message } from '@foldkit/ui/listbox'
import type { Html } from 'foldkit/html'
import { defineView, type View as SubmodelView } from 'foldkit/submodel'
import { defaultToView, drawn, makeSharedView } from './listboxBase.js'
import type {
  DirectionInput,
  ListboxGroupRender,
  ListboxHeadingRender,
  ListboxItemRender,
  ListboxRenderInfo,
} from './listboxShared.js'

export type { ListboxGroupRender, ListboxHeadingRender, ListboxItemRender, ListboxRenderInfo }

export { defaultToView }

const singleShared = makeSharedView({ ariaMultiSelectable: false })

/** Upstream single view inputs plus the seam and `direction`. */
export type SingleViewInputs<
  Item = string,
  Value extends string = Item extends string ? Item : string,
> = UpstreamSingleInputs<Item, Value> &
  Readonly<{ toView?: (render: ListboxRenderInfo) => Html }> &
  DirectionInput

const singleViewImpl = defineView<SingleModel, Message, SingleViewInputs<unknown, string>>(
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
export type SingleBundle<
  Item = string,
  Value extends string = Item extends string ? Item : string,
> = Omit<UpstreamSingleBundle<Item, Value>, 'view'> & {
  readonly view: SubmodelView<SingleModel, Message, SingleViewInputs<Item, Value>>
}

/** Pairs the forked single view with upstream's `update` and helpers. */
export const create = <
  Item = string,
  Value extends string = Item extends string ? Item : string,
>(): SingleBundle<Item, Value> => {
  const bound = UpstreamListbox.create<Item, Value>()
  return {
    update: (model, message) => drawn(bound.update(model, message)),
    selectItem: (model, item) => drawn(bound.selectItem(model, item)),
    open: model => drawn(bound.open(model)),
    close: model => drawn(bound.close(model)),
    view: singleViewImpl as unknown as SubmodelView<
      SingleModel,
      Message,
      SingleViewInputs<Item, Value>
    >,
  }
}

export * as Multi from './listboxMulti.js'
export type { Bundle as MultiBundle, ViewInputs as MultiViewInputs } from './listboxMulti.js'
