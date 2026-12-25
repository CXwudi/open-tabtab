# Chrome Web Store Listing Kit

Copy-ready metadata, listing text, assets, and Privacy Practices answers for the Chrome Web Store Developer Dashboard.

## Store Listing

- Name: `Open TabTab`
- Short description (from `manifest.json`, 83 / 132 chars): `Organize tabs, Chrome Tab Groups, and Markdown notes across Spaces and Collections.`
- Category: `Workflow & Planning` (Productivity)
- Language: `English`
- Homepage URL: `https://github.com/CXwudi/open-tabtab`
- Support URL: `https://github.com/CXwudi/open-tabtab/issues`
- Privacy Policy URL: `https://github.com/CXwudi/open-tabtab/blob/main/PRIVACY.md` (push `PRIVACY.md` to `main` before submitting)

### Detailed Description

Open TabTab is an open-source, local-first Chrome extension that replaces your New Tab page with a 3-pane workspace for tabs, native Chrome Tab Groups, and Markdown notes.

Features:

- Spaces and Collections: organize projects into Spaces with custom icons, pinned Collections, and drag-and-drop ordering.
- Chrome Tab Groups round-trip: view live tabs and Tab Groups in the Session sidebar, save tabs or whole groups with names and all 9 native colors, and reopen any Collection as a colored Tab Group.
- Markdown notes: place uniform-height note cards beside saved tabs, with a Write and Preview modal supporting GitHub Flavored Markdown and auto-save on close.
- Quick Search (`Cmd/Ctrl + J` on the Open TabTab page): search across all Spaces, Collections, tab titles, URLs, and note content with keyboard navigation.
- Themes and click modifiers: Light, Dark, or System themes, Normal or Compact cards, optional auto-close on save (hold `Alt` to keep open), and background or `Alt + Click` opening.
- Local-first backups and optional Gist sync: your workspace stays in your browser by default with zero telemetry. Export or import validated JSON backups, or optionally sync via your own secret GitHub Gist.

Source code: <https://github.com/CXwudi/open-tabtab>

## Store Assets

| Asset            | File                                   | Dimensions                     | Format           |
| ---------------- | -------------------------------------- | ------------------------------ | ---------------- |
| Store icon       | `public/icon/128.png`                  | 128x128 (96x96 art + 16px pad) | PNG (RGBA)       |
| Small promo tile | `store/promo-small-440x280.png`        | 440x280                        | PNG (24-bit RGB) |
| Screenshot 1     | `store/screenshot-1-workspace.png`     | 1280x800                       | PNG (24-bit RGB) |
| Screenshot 2     | `store/screenshot-2-markdown-note.png` | 1280x800                       | PNG (24-bit RGB) |
| Screenshot 3     | `store/screenshot-3-quick-search.png`  | 1280x800                       | PNG (24-bit RGB) |
| Screenshot 4     | `store/screenshot-4-dark-mode.png`     | 1280x800                       | PNG (24-bit RGB) |
| Screenshot 5     | `store/screenshot-5-sync-backup.png`   | 1280x800                       | PNG (24-bit RGB) |

## Privacy Practices

### Single Purpose

Replaces the New Tab page with a local-first workspace to organize browser tabs, native Chrome Tab Groups, and Markdown notes across Spaces and Collections.

### Permission Justifications

- `tabs`: displays open current-window tabs in the Session sidebar, saves tabs to Collections, opens saved tabs, focuses an existing dashboard tab, and optionally closes stashed tabs.
- `tabGroups`: reads, collapses, recolors, and saves live Chrome Tab Groups, and restores Collections as colored Chrome Tab Groups.
- `storage`: persists Spaces, Collections, notes, preferences, and optional Gist sync settings in `chrome.storage.local` (plus transient sync retry count in `chrome.storage.session`).
- `unlimitedStorage`: prevents large tab and note workspaces from hitting the default 10 MB `chrome.storage.local` quota.
- `alarms`: runs a bounded background fallback alarm so pending GitHub Gist auto-sync finishes if the New Tab page closes early.

### Remote Code

Select `No, I am not using remote code`. All JavaScript and CSS are bundled in the extension ZIP.

### Data Usage Disclosures

- Disclose handling of:
  - Web history / website URLs (saved tab URLs, titles, and favicons)
  - Website content / user-authored content (Markdown notes and collection names)
  - Authentication information (optional GitHub PAT stored in `chrome.storage.local` and sent only to `api.github.com` when Gist sync is used)
- Check all three Limited Use certifications.
