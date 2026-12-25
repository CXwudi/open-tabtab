# Open TabTab Privacy Policy

Last updated: December 24, 2026

Open TabTab is an open-source, local-first Chrome extension for organizing tabs, native Chrome Tab Groups, and Markdown notes. We run no backend servers, collect no analytics or telemetry, show no ads, and never sell user data. Data leaves your browser only when you opt in to GitHub Gist sync or when your browser loads displayed tab favicons and external Markdown image URLs from their source hosts.

## Local Storage

Workspace data and preferences stay in `chrome.storage.local`, with one transient retry counter (`open_tabtab:pending_sync_retries`) in `chrome.storage.session`:

- `open_tabtab:workspace`: Spaces, Collections, saved tab titles, URLs, sanitized favicon URLs (inline `data:` URIs over 2 KB are dropped), and Markdown notes.
- `open_tabtab:settings`: local UI preferences (theme, card density, active Space, collapsed Collections, and tab behavior).
- `open_tabtab:sync`: optional GitHub Personal Access Token (PAT), linked secret Gist ID, auto-sync preference, and last sync status. Your PAT stays in `chrome.storage.local` and is never included in JSON backups or Gist payloads. Use a minimal-scope token limited to Gists.

## Permissions

- `tabs`: shows open tabs in the Session sidebar, saves tabs to Collections, opens saved tabs, focuses an existing Open TabTab tab, and optionally closes stashed tabs.
- `tabGroups`: reads, collapses, recolors, and saves live Chrome Tab Groups, and restores Collections as colored Chrome Tab Groups.
- `storage`: saves your workspace, preferences, and optional sync settings locally.
- `unlimitedStorage`: avoids hitting the default 10 MB `chrome.storage.local` quota on large workspaces.
- `alarms`: runs a bounded background fallback alarm so pending GitHub Gist auto-sync finishes if the New Tab page closes early.

## External Network Requests

Open TabTab never contacts any developer-operated server. External requests happen only in two cases:

- Optional GitHub Gist Sync: when you configure a PAT and sync, Open TabTab calls `https://api.github.com/gists` over HTTPS to read or update a secret Gist (`open-tabtab-sync.json`) in your GitHub account. When inline file content is omitted or truncated, it downloads the file over HTTPS from the `raw_url` returned by GitHub without sending your `Authorization` header. Secret Gists are unlisted rather than access-controlled (anyone with the Gist URL can view them) and are governed by GitHub's privacy policy.
- Favicons and Markdown Images: even without sync enabled, viewing live tabs, saved tab cards, or Markdown previews with external image URLs loads those assets directly from their source hosts (favicons use `referrerPolicy="no-referrer"`).

## Retention and Deletion

- Export or import your workspace anytime as JSON in Sync & Backup.
- Clear your saved PAT and disable Auto-sync anytime in Sync & Backup.
- Uninstall Open TabTab to remove all local extension storage.
- Clearing local data or uninstalling does not delete any `open-tabtab-sync.json` Gist in your GitHub account. Delete it directly on GitHub if desired.

## Limited Use Compliance

Open TabTab's use of information received from Chrome APIs complies with the Chrome Web Store User Data Policy, including Limited Use requirements. Data is used solely to provide the tab, tab group, and note features in the extension.

## Contact

Policy updates are published in this repository. For questions or requests, open an issue at [github.com/CXwudi/open-tabtab/issues](https://github.com/CXwudi/open-tabtab/issues).
