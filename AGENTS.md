# UI component design standards

Before creating or changing a UI component, inspect the existing screen and nearby styles. Match the product's visual language instead of shipping a generic browser-default control.

## Design and behavior

- Reuse the existing color, type, spacing, border, and interaction tokens. In the admin panel, prefer the variables in `admin/assets/admin.css` such as `--ivory`, `--paper`, `--gold`, `--sand`, `--grey`, and `--coffee`.
- Design the complete component: default, hover, focus-visible, selected, disabled, empty, and error states where applicable. Keep labels and helper text clear, and preserve keyboard and screen-reader access.
- Make long option lists deliberately scrollable, with a visible scrollbar, a sensible maximum height, and grouped/sticky headings when categories help. Native select popups cannot be styled or reliably height-limited across browsers; use a custom accessible picker when the UI requires a consistent design or scrolling.
- Check layout at desktop and narrow/mobile widths. Keep menus above surrounding content, prevent them from being clipped, and make sure they remain usable inside dialogs and scrollable panels.
- Prefer existing shared components and CSS conventions. Keep component styles scoped, avoid unnecessary inline styles, and do not introduce a second visual system.

## Verification

- Validate the actual rendered component, not only its source: open the relevant screen, exercise mouse and keyboard interaction, and check scrolling, focus, selection, and dismissal.
- Check a narrow viewport and the browser console for layout or runtime errors before considering the UI complete.
