/**
 * The cart (phase 5), broken in turn:
 * `pnpm mutate examples/foldkit/domains-plus/test/cart.mutations.ts`.
 */
const tests = ['examples/foldkit/domains-plus/test/cart.test.ts']

export default [
  {
    name: 'a domain added twice is in the cart twice',
    edits: [
      {
        file: '../src/client/machine.ts',
        find: 'Array.some(model.cart, held => held.name === domain.name)',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a name posted without a price read is added at a default price',
    edits: [
      {
        // An Unconfirmed row cannot pass the cart Schema. A made-up quote can.
        file: '../src/client/machine.ts',
        find: 'return Option.match(readAvailableQuote(model, name), {',
        replace:
          "return Option.match(Option.orElse(readAvailableQuote(model, name), () => Option.some(DomainCase.Available({ name, tld: name.split('.').at(-1), price: 0, renewalPrice: 0, years: 1, isPremium: false }))), {",
      },
    ],
    tests,
  },
  {
    name: 'removing from the cart leaves focus on a button that is gone',
    edits: [
      {
        file: '../src/client/machine.ts',
        find: "emits: () => [Transition.emit('FocusCartCloseButton', {})],",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'closing the cart leaves focus where it was',
    edits: [
      {
        file: '../src/client/app.ts',
        find: 'return closed ? [...cmds, FocusCartButton()] : cmds',
        replace: 'return cmds',
      },
    ],
    tests,
  },
  {
    name: 'a taken name can be added',
    edits: [
      {
        file: '../src/client/view.ts',
        find: `          [formatRegistrationPrice(available)],
        ),
        cartToggle(added, available, slots, h),`,
        replace: `          [formatRegistrationPrice(available)],
        ),`,
      },
    ],
    tests,
  },
  {
    name: 'focus goes back while the dialog is still closing',
    edits: [
      {
        file: '../src/client/app.ts',
        find: `    CartSheetStep: ({ sheet, message }) => {
      const cmds = Command.mapMessages(
        Sheet.update(heldSheet(sheet), message).commands ?? [],
        cartSheet.wrap,
      )
      const closed = isSheetDialogMessage(message) && isCompletedCloseDialog(message.message)`,
        replace: `    CartSheetStep: ({ sheet, message }) => {
      const cmds = Command.mapMessages(
        Sheet.update(heldSheet(sheet), message).commands ?? [],
        cartSheet.wrap,
      )
      const closed = isSheetDialogMessage(message)`,
      },
    ],
    tests,
  },
]
