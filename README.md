# Open TabTab

An open-source, local-first Chrome extension (Manifest V3) that replaces your New Tab page with a 3-pane workspace for browser tabs, native Chrome Tab Groups, and Markdown notes.

## Features

- Spaces and Collections: organize projects into Spaces with custom icons, pinned Collections, and drag-and-drop ordering.
- Chrome Tab Groups round-trip: view live open tabs and Tab Groups in the right Session sidebar, save tabs or whole groups (preserving names and all 9 native colors), and reopen any Collection as a colored Tab Group.
- Markdown notes: store uniform-height note cards alongside saved tabs, with a Write/Preview GitHub Flavored Markdown modal and auto-save on close.
- Quick Search (`Cmd/Ctrl + J`): search across all Spaces, Collections, tab titles, URLs, and notes with keyboard navigation (`↑` / `↓` / `↵`).
- Portable backups and GitHub Gist sync: export or import validated JSON backups (`Merge spaces` or `Replace all`), or optionally sync across browsers with a secret GitHub Gist (`open-tabtab-sync.json`).
- Themes and density: switch between Light, Dark, and System themes, and Normal or Compact cards.
- Local-first with zero telemetry: workspace data lives in `chrome.storage.local` with no analytics or backend servers.

## Shortcuts and Modifiers

| Shortcut / Modifier           | Action                                                  |
| ----------------------------- | ------------------------------------------------------- |
| `Cmd/Ctrl + J`                | Open Quick Search (when Open TabTab is focused)         |
| `Cmd/Ctrl + Shift + P`        | Focus an existing Open TabTab tab or open one           |
| `Cmd/Ctrl + Shift + O`        | Open Open TabTab in a new tab                           |
| `Alt + ↑` / `Alt + ↓`         | Switch Spaces (also `Cmd/Ctrl + Shift + ↑ / ↓`)         |
| `Cmd/Ctrl + Click`            | Open a saved tab or Collection in the background        |
| `Alt + Click`                 | Open in background and remove saved tabs (when enabled) |
| `Alt` while saving / dragging | Keep live browser tabs open even when auto-close is on  |
| `Cmd/Ctrl + Enter` or `Esc`   | Save and close the Markdown Note modal                  |

Browser command shortcuts (`Cmd/Ctrl + Shift + P` and `O`) are suggested defaults and can be customized at `chrome://extensions/shortcuts`.

## Getting Started

Open TabTab uses [mise](https://mise.jdx.dev/) for its toolchain and tasks:

```bash
mise install      # Install pinned toolchain (node, pnpm, oxlint, oxfmt)
mise run install  # Install dependencies and generate WXT types
mise run dev      # Start dev server with live reload
mise run ci       # Format check, lint, typecheck, unit tests, and build
mise run build    # Build production MV3 bundle -> .output/chrome-mv3
mise run zip      # Package Chrome Web Store ZIP -> .output/
```

### Load Unpacked

1. Run `mise run build`.
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`) and enable Developer mode.
3. Click Load unpacked, select `.output/chrome-mv3`, and open a new tab.

## GitHub Gist Sync

Sync is optional and uses a secret Gist (`open-tabtab-sync.json`) in your own GitHub account. Secret Gists are unlisted rather than access-controlled, so anyone with the URL can view them.

1. Create a GitHub Personal Access Token with only the `gist` scope (classic) or Gists read/write permission (fine-grained).
2. Open Sync from the bottom-left sidebar, paste your token under GitHub Gist, and click Save.
3. Click Sync now or enable Auto-sync (runs on dashboard open and 5 seconds after edits).

Fresh profiles with an untouched workspace automatically pull your existing remote Gist instead of overwriting it, and manual push/pull actions confirm before overwriting newer data.

## Tech Stack

[WXT](https://wxt.dev/) (Manifest V3), React 19, TypeScript, Tailwind CSS v4, [Base UI](https://base-ui.com/), Lucide Icons, `@dnd-kit`, `react-markdown`, `remark-gfm`, Zod, Vitest, Oxlint, Oxfmt, and mise.

## Privacy and License

See [PRIVACY.md](./PRIVACY.md) for data storage, permissions, and network request details. Released under the [MIT License](./LICENSE).
