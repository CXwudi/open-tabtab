import { describe, expect, it } from "vitest";
import {
  MAX_DATA_FAVICON_BYTES,
  createId,
  formatBackupDate,
  sanitizeFavIconUrl,
  stripMarkdown,
} from "@/lib/utils";
import {
  CHROME_GROUP_COLORS,
  DEFAULT_SYNC_SETTINGS,
  DEFAULT_USER_SETTINGS,
  type OpenTabTabExportV1,
  STORAGE_KEYS,
  chromeGroupColorSchema,
  collectionItemSchema,
  createDefaultWorkspace,
  ensureUniqueWorkspaceIds,
  openTabTabExportV1Schema,
  sanitizeWorkspaceFavicons,
  savedTabItemSchema,
  syncSettingsSchema,
  userSettingsSchema,
} from "@/types/schema";

describe("Core utilities", () => {
  it("generates unique non-empty IDs with createId()", () => {
    const ids = new Set(Array.from({ length: 50 }, () => createId()));
    expect(ids.size).toBe(50);
    for (const id of ids) {
      expect(id.length).toBeGreaterThan(0);
    }
  });

  it("sanitizes favicon URLs and drops oversized or unsafe values", () => {
    expect(sanitizeFavIconUrl("  https://example.com/favicon.ico  ")).toBe(
      "https://example.com/favicon.ico",
    );
    expect(sanitizeFavIconUrl("http://localhost:3000/icon.png")).toBe(
      "http://localhost:3000/icon.png",
    );
    expect(sanitizeFavIconUrl("chrome-extension://abcdefghijklmnop/icon.png")).toBe(
      "chrome-extension://abcdefghijklmnop/icon.png",
    );

    const prefix = "data:image/png;base64,";
    const exactLimitUri = prefix + "A".repeat(MAX_DATA_FAVICON_BYTES - prefix.length);
    expect(sanitizeFavIconUrl(exactLimitUri)).toBe(exactLimitUri);

    const overLimitUri = prefix + "A".repeat(MAX_DATA_FAVICON_BYTES - prefix.length + 1);
    expect(sanitizeFavIconUrl(overLimitUri)).toBeUndefined();

    // Multi-byte UTF-8 characters must be measured in UTF-8 bytes, not UTF-16 code units.
    const svgPrefix = "data:image/svg+xml,";
    const multiByteChar = "\u2603"; // 3 bytes in UTF-8
    const multiByteOverLimit = svgPrefix + multiByteChar.repeat(700);
    expect(multiByteOverLimit.length).toBeLessThan(MAX_DATA_FAVICON_BYTES);
    expect(sanitizeFavIconUrl(multiByteOverLimit)).toBeUndefined();

    expect(sanitizeFavIconUrl("data:text/html,<script>alert(1)</script>")).toBeUndefined();
    expect(sanitizeFavIconUrl("data:image/png")).toBeUndefined();
    expect(sanitizeFavIconUrl("data:image/png;base64,")).toBeUndefined();
    expect(sanitizeFavIconUrl("javascript:alert(1)")).toBeUndefined();
    expect(sanitizeFavIconUrl("vbscript:msgbox(1)")).toBeUndefined();
    expect(sanitizeFavIconUrl("file:///etc/passwd")).toBeUndefined();
    expect(sanitizeFavIconUrl("   ")).toBeUndefined();
    expect(sanitizeFavIconUrl(undefined)).toBeUndefined();
    expect(sanitizeFavIconUrl("not a url")).toBeUndefined();
  });

  it("strips Markdown syntax cleanly for note previews", () => {
    const markdown = [
      "# Project Roadmap",
      "",
      "Check [Open TabTab](https://example.com) and [Rust](https://en.wikipedia.org/wiki/Rust_(programming_language)) and ![icon](https://example.com/i.png).",
      "",
      "> **Important** and *italic* with ***both*** and `inline_code` and ~~old~~",
      "",
      "- [x] Ship sync",
      "- [ ] Polish dark mode",
      "1. Keep `snake_case_name` and plain_snake_case intact",
      "",
      "```ts",
      "const count = 42;",
      "```",
      "| Tool | Status |",
      "| :--- | ---: |",
      "| Sync | Ready |",
      "<p>Paragraph <b>bold</b></p>",
    ].join("\n");

    expect(stripMarkdown(markdown)).toBe(
      "Project Roadmap Check Open TabTab and Rust and icon. Important and italic with both and inline_code and old Ship sync Polish dark mode Keep snake_case_name and plain_snake_case intact const count = 42; Tool Status Sync Ready Paragraph bold",
    );
    expect(stripMarkdown("")).toBe("");

    // Unclosed long Markdown links must complete in linear time without backtracking freezes.
    const unfinishedLink = `[draft link](https://example.com/${"a".repeat(4000)}`;
    const startedAt = performance.now();
    const strippedUnfinished = stripMarkdown(unfinishedLink);
    expect(performance.now() - startedAt).toBeLessThan(100);
    expect(strippedUnfinished).toContain("draft link");
  });

  it("formats local calendar dates as YYYY-MM-DD", () => {
    expect(formatBackupDate(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(formatBackupDate(new Date(2026, 11, 29))).toBe("2026-12-29");
  });
});

describe("Open TabTab v1 schema validation", () => {
  it("exposes expected storage keys and Chrome group colors", () => {
    expect(STORAGE_KEYS).toEqual({
      WORKSPACE: "open_tabtab:workspace",
      SETTINGS: "open_tabtab:settings",
      SYNC: "open_tabtab:sync",
    });

    expect(CHROME_GROUP_COLORS).toEqual([
      "grey",
      "blue",
      "red",
      "yellow",
      "green",
      "pink",
      "purple",
      "cyan",
      "orange",
    ]);

    for (const color of CHROME_GROUP_COLORS) {
      expect(chromeGroupColorSchema.safeParse(color).success).toBe(true);
    }
    expect(chromeGroupColorSchema.safeParse("magenta").success).toBe(false);
  });

  it("accepts safe browser tab URLs and rejects empty or dangerous schemes", () => {
    const validUrls = [
      "https://example.com/docs?q=1#top",
      "http://localhost:5173",
      "chrome://extensions",
      "edge://settings",
      "brave://bookmarks",
      "file:///home/user/notes.pdf",
      "about:blank",
      "view-source:https://example.com",
      "chrome-extension://abcdefghijklmnop/newtab.html",
      "  https://trimmed.example.com  ",
    ];

    for (const url of validUrls) {
      const result = savedTabItemSchema.safeParse({
        id: "tab-1",
        type: "tab",
        title: "Example",
        url,
        createdAt: 1000,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.url).toBe(url.trim());
      }
    }

    const invalidUrls = [
      "",
      "   ",
      "javascript:alert(1)",
      "JAVASCRIPT:void(0)",
      "java\tscript:alert(1)",
      "vbscript:msgbox(1)",
      "data:text/html,<script>alert(1)</script>",
      "view-source:javascript:alert(1)",
      "not-a-valid-url",
    ];

    for (const url of invalidUrls) {
      const result = savedTabItemSchema.safeParse({
        id: "tab-1",
        type: "tab",
        title: "Bad",
        url,
        createdAt: 1000,
      });
      expect(result.success).toBe(false);
    }
  });

  it("discriminates tab and note collection items and validates full v1 workspaces", () => {
    const tabResult = collectionItemSchema.safeParse({
      id: "tab-1",
      type: "tab",
      title: "Docs",
      url: "https://example.com",
      createdAt: 10,
    });
    expect(tabResult.success).toBe(true);

    const noteResult = collectionItemSchema.safeParse({
      id: "note-1",
      type: "note",
      title: "Meeting",
      content: "- Follow up",
      createdAt: 10,
      updatedAt: 20,
    });
    expect(noteResult.success).toBe(true);

    expect(
      collectionItemSchema.safeParse({
        id: "bad-1",
        type: "bookmark",
        title: "Invalid",
      }).success,
    ).toBe(false);

    const workspace: OpenTabTabExportV1 = {
      app: "open-tabtab",
      schemaVersion: 1,
      updatedAt: 1700000000000,
      spaces: [
        {
          id: "space-1",
          name: "Work",
          icon: "code",
          createdAt: 100,
          updatedAt: 200,
          collections: [
            {
              id: "col-1",
              name: "Sprint",
              color: "blue",
              pinned: true,
              createdAt: 100,
              updatedAt: 200,
              items: [
                {
                  id: "tab-1",
                  type: "tab",
                  title: "PR",
                  url: "https://github.com",
                  favIconUrl: "https://github.com/favicon.ico",
                  createdAt: 100,
                },
                {
                  id: "note-1",
                  type: "note",
                  title: "Checklist",
                  content: "- [x] Run tests",
                  createdAt: 100,
                  updatedAt: 200,
                },
              ],
            },
          ],
        },
      ],
    };

    expect(openTabTabExportV1Schema.safeParse(workspace).success).toBe(true);
    expect(openTabTabExportV1Schema.safeParse({ ...workspace, app: "other" }).success).toBe(false);
    expect(openTabTabExportV1Schema.safeParse({ ...workspace, schemaVersion: 2 }).success).toBe(
      false,
    );
    expect(openTabTabExportV1Schema.safeParse({ ...workspace, updatedAt: -1 }).success).toBe(false);
    expect(openTabTabExportV1Schema.safeParse({ ...workspace, updatedAt: 1.5 }).success).toBe(
      false,
    );
    expect(
      openTabTabExportV1Schema.safeParse({ ...workspace, updatedAt: Number.MAX_SAFE_INTEGER })
        .success,
    ).toBe(false);
  });

  it("applies defaults for UserSettings and SyncSettings and rejects invalid values", () => {
    expect(userSettingsSchema.parse({})).toEqual(DEFAULT_USER_SETTINGS);
    expect(userSettingsSchema.parse({ theme: "dark", cardDensity: "compact" })).toEqual({
      ...DEFAULT_USER_SETTINGS,
      theme: "dark",
      cardDensity: "compact",
    });
    expect(userSettingsSchema.safeParse({ theme: "neon" }).success).toBe(false);

    expect(syncSettingsSchema.parse({})).toEqual(DEFAULT_SYNC_SETTINGS);
    expect(syncSettingsSchema.safeParse({ lastSyncedAt: -10 }).success).toBe(false);
  });

  it("creates untouched default workspaces with updatedAt: 0", () => {
    const first = createDefaultWorkspace();
    const second = createDefaultWorkspace();

    expect(first.app).toBe("open-tabtab");
    expect(first.schemaVersion).toBe(1);
    expect(first.updatedAt).toBe(0);
    expect(first.spaces).toHaveLength(1);
    expect(first.spaces[0]?.name).toBe("My Space");
    expect(first.spaces[0]?.icon).toBe("compass");
    expect(first.spaces[0]?.createdAt).toBe(0);
    expect(first.spaces[0]?.updatedAt).toBe(0);
    expect(first.spaces[0]?.collections).toEqual([]);
    expect(first.spaces[0]?.id).not.toBe(second.spaces[0]?.id);
  });

  it("sanitizes workspace favicons without mutating the input", () => {
    const oversizedDataUrl = `data:image/png;base64,${"B".repeat(3000)}`;
    const input: OpenTabTabExportV1 = {
      app: "open-tabtab",
      schemaVersion: 1,
      updatedAt: 500,
      spaces: [
        {
          id: "space-1",
          name: "Space",
          icon: "compass",
          createdAt: 1,
          updatedAt: 1,
          collections: [
            {
              id: "col-1",
              name: "Col",
              pinned: false,
              createdAt: 1,
              updatedAt: 1,
              items: [
                {
                  id: "tab-ok",
                  type: "tab",
                  title: "Good",
                  url: "https://example.com",
                  favIconUrl: "  https://example.com/icon.png  ",
                  createdAt: 1,
                },
                {
                  id: "tab-big",
                  type: "tab",
                  title: "Oversized",
                  url: "https://example.com/big",
                  favIconUrl: oversizedDataUrl,
                  createdAt: 1,
                },
                {
                  id: "tab-xss",
                  type: "tab",
                  title: "Bad Icon",
                  url: "https://example.com/xss",
                  favIconUrl: "javascript:alert(1)",
                  createdAt: 1,
                },
                {
                  id: "note-1",
                  type: "note",
                  title: "Note",
                  content: "Body",
                  createdAt: 1,
                  updatedAt: 2,
                },
              ],
            },
          ],
        },
      ],
    };

    const sanitized = sanitizeWorkspaceFavicons(input);
    const items = sanitized.spaces[0]?.collections[0]?.items ?? [];

    expect(items[0]).toMatchObject({ id: "tab-ok", favIconUrl: "https://example.com/icon.png" });
    expect(items[1]).toEqual({
      id: "tab-big",
      type: "tab",
      title: "Oversized",
      url: "https://example.com/big",
      createdAt: 1,
    });
    expect("favIconUrl" in (items[1] ?? {})).toBe(false);
    expect("favIconUrl" in (items[2] ?? {})).toBe(false);
    expect(items[3]).toEqual({
      id: "note-1",
      type: "note",
      title: "Note",
      content: "Body",
      createdAt: 1,
      updatedAt: 2,
    });

    // Original input remains untouched.
    const originalBig = input.spaces[0]?.collections[0]?.items[1];
    expect(originalBig?.type === "tab" ? originalBig.favIconUrl : undefined).toBe(oversizedDataUrl);
  });

  it("normalizes duplicate workspace IDs while keeping unique IDs intact", () => {
    const input: OpenTabTabExportV1 = {
      app: "open-tabtab",
      schemaVersion: 1,
      updatedAt: 500,
      spaces: [
        {
          id: "dup-id",
          name: "Space 1",
          icon: "compass",
          createdAt: 1,
          updatedAt: 1,
          collections: [
            {
              id: "dup-id",
              name: "Col 1",
              pinned: false,
              createdAt: 1,
              updatedAt: 1,
              items: [
                {
                  id: "note-dup",
                  type: "note",
                  title: "Note A",
                  content: "A",
                  createdAt: 1,
                  updatedAt: 1,
                },
                {
                  id: "note-dup",
                  type: "note",
                  title: "Note B",
                  content: "B",
                  createdAt: 1,
                  updatedAt: 1,
                },
              ],
            },
          ],
        },
      ],
    };

    const normalized = ensureUniqueWorkspaceIds(input);
    const space = normalized.spaces[0];
    const col = space?.collections[0];
    const [noteA, noteB] = col?.items ?? [];

    expect(space?.id).toBe("dup-id");
    expect(col?.id).not.toBe("dup-id");
    expect(noteA?.id).toBe("note-dup");
    expect(noteB?.id).not.toBe("note-dup");
    expect(new Set([space?.id, col?.id, noteA?.id, noteB?.id]).size).toBe(4);
  });
});
