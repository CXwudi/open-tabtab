# Open TabTab

An open-source, local-first Chrome extension (Manifest V3) that replaces your New Tab page with a fast 3-pane workspace for organizing browser tabs, native Chrome Tab Groups, and Markdown notes across Spaces and Collections.

## Features

- **Spaces & Collections** — Group workstreams into dedicated Spaces with custom icons, inline renaming, drag-and-drop reordering, and collapsible or pinned Collections.
- **Native Chrome Tab Groups Round-Trip** — View live open tabs and Chrome Tab Groups in the right Session sidebar, stash individual tabs or entire tab groups into Collections (preserving names and Chrome's 9 native group colors), and restore any Collection back as a colored Chrome Tab Group.
- **Uniform Markdown Notes** — Add warm, uniform-height Markdown note cards right alongside saved tabs in any Collection. Click any note to read or edit with GitHub Flavored Markdown (checklists, tables, code blocks, links) and automatic save-on-close.
- **Global Quick Search (`Cmd/Ctrl + J`)** — Instantly search across every Space, Collection, saved tab title/URL, and Markdown note body with keyboard navigation (`↑` / `↓` / `↵`) and direct cross-space jump.
- **Portable JSON Backups & GitHub Gist Sync** — Export or import your entire workspace as a validated JSON file (`Merge spaces` or `Replace all`), or sync across browsers using your own secret GitHub Gist (`open-tabtab-sync.json`) with optional automatic background sync.
- **Themes & Density** — Switch live between Light, Dark, and System themes, and toggle between Normal two-line cards and Compact single-line rows.
- **Local-First & Zero Telemetry** — Workspace data and settings live in `chrome.storage.local` with zero analytics or telemetry. _(When displayed, saved tab favicons and external Markdown image URLs load directly from their source hosts; optional GitHub Gist sync communicates directly with `api.github.com`.)_

## Keyboard Shortcuts & Click Modifiers

| Shortcut / Modifier           | Action                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------- |
| `Cmd/Ctrl + J`                | Open Quick Search palette across all Spaces (when the Open TabTab page is focused)    |
| `Cmd/Ctrl + Shift + P`        | Suggested browser command: focus an existing Open TabTab tab or open one              |
| `Cmd/Ctrl + Shift + O`        | Suggested browser command: open Open TabTab in a new tab                              |
| `Alt + ↑` / `Alt + ↓`         | Switch between Spaces (also `Cmd/Ctrl + Shift + ↑ / ↓`)                               |
| `Cmd/Ctrl + Click`            | Open a saved tab or Collection in the background                                      |
| `Alt + Click`                 | Open a saved tab or Collection in the background and remove saved tabs (when enabled) |
| `Alt` while saving / dragging | Keep live browser tabs open even when auto-close on save is enabled                   |
| `Cmd/Ctrl + Enter` or `Esc`   | Save and close the Markdown Note modal                                                |

> Chrome treats extension commands (`Cmd/Ctrl + Shift + P` and `Cmd/Ctrl + Shift + O`) as suggested defaults and may skip a binding if it conflicts with a built-in browser shortcut (such as Bookmarks Manager). Customize or assign them anytime at `chrome://extensions/shortcuts`.

## Getting Started

Open TabTab uses [mise](https://mise.jdx.dev/) to manage its toolchain (`node`, `pnpm`, `oxlint`, `oxfmt`) and task runner.

```bash
# 1. Install pinned toolchain versions
mise install

# 2. Install dependencies and generate WXT types
mise run install

# 3. Start development mode (live reload in Chrome)
mise run dev

# 4. Run full checks (formatting, type-aware lint, typecheck, unit tests, production build)
mise run ci

# 5. Build production Chrome MV3 bundle only -> .output/chrome-mv3
mise run build

# 6. Package a store-ready zip archive -> .output/
mise run zip
```

### Load Unpacked in Chrome, Chromium, Brave, or Edge

1. Run `mise run build` to generate `.output/chrome-mv3`.
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the `.output/chrome-mv3` directory.
5. Open a new tab to launch Open TabTab.

## GitHub Gist Sync Setup

Open TabTab can optionally sync your workspace across browsers via your own GitHub account using a **secret Gist** named `open-tabtab-sync.json` _(per GitHub's Gist model, secret Gists are unlisted rather than access-controlled — anyone with the Gist URL can view its contents)_:

1. Create a GitHub Personal Access Token:
   - **Classic token**: grant only the `gist` scope.
   - **Fine-grained token**: grant **Gists** (`Read and write`) account permission.
2. In Open TabTab, open **Sync** from the bottom-left sidebar and paste your token under **GitHub Gist**, then click **Save**.
   - Your token is stored in local browser storage (`chrome.storage.local`), sent only to `api.github.com` in `Authorization` headers, and never included in JSON backups or Gist payloads.
3. Click **Sync now** (or enable **Auto-sync** to sync automatically on dashboard open and 5 seconds after edits).
4. **Fresh-install safety**: On a brand-new browser profile with an untouched starter workspace, auto-sync automatically pulls your existing remote secret Gist instead of overwriting it. Manual **Push to Gist** and **Pull from Gist** actions also prompt for confirmation before overwriting newer data.

## Tech Stack

- **Extension Framework**: [WXT](https://wxt.dev/) (Manifest V3)
- **UI & Styling**: React 19, TypeScript, Tailwind CSS v4, [Base UI](https://base-ui.com/), Lucide Icons
- **Interactions & Content**: `@dnd-kit`, `react-markdown` + `remark-gfm`, Zod
- **Tooling & Testing**: Vitest, Oxlint, Oxfmt, mise

## License

Released under the [MIT License](./LICENSE).
