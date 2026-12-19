import { describe, expect, it } from "vitest";
import { buildNoteSnippet, formatDisplayUrl, searchWorkspace } from "@/lib/search";
import type { OpenTabTabExportV1 } from "@/types/schema";

const SAMPLE_WORKSPACE: OpenTabTabExportV1 = {
  app: "open-tabtab",
  schemaVersion: 1,
  updatedAt: 5000,
  spaces: [
    {
      id: "space-dev",
      name: "Engineering",
      icon: "code",
      createdAt: 100,
      updatedAt: 500,
      collections: [
        {
          id: "col-frontend",
          name: "Frontend Docs",
          color: "blue",
          pinned: true,
          createdAt: 100,
          updatedAt: 300,
          items: [
            {
              id: "tab-react",
              type: "tab",
              title: "React Documentation",
              url: "https://react.dev/learn/hooks",
              createdAt: 1000,
            },
            {
              id: "tab-vitest",
              type: "tab",
              title: "Vitest Guide",
              url: "https://vitest.dev/guide/react-testing",
              createdAt: 2000,
            },
            {
              id: "note-release",
              type: "note",
              title: "Release Checklist",
              content:
                "## Pre-flight\n- [x] Run **vitest** suite\n- [ ] Verify [Chrome Web Store](https://chromewebstore.google.com) bundle for `c++` wasm helper",
              createdAt: 2500,
              updatedAt: 3000,
            },
          ],
        },
        {
          id: "col-infra",
          name: "Cloud Infrastructure",
          color: "green",
          pinned: false,
          createdAt: 150,
          updatedAt: 400,
          items: [
            {
              id: "tab-gh",
              type: "tab",
              title: "GitHub",
              url: "https://github.com/open-tabtab/open-tabtab",
              createdAt: 1500,
            },
            {
              id: "note-scratch",
              type: "note",
              title: "General Scratchpad",
              content:
                "Remember to review the release checklist notes and **Kubernetes** cluster autoscaling thresholds.",
              createdAt: 1200,
              updatedAt: 1800,
            },
          ],
        },
      ],
    },
    {
      id: "space-reading",
      name: "Reading Room",
      icon: "book-open",
      createdAt: 200,
      updatedAt: 600,
      collections: [
        {
          id: "col-design",
          name: "Design Systems",
          color: "purple",
          pinned: false,
          createdAt: 210,
          updatedAt: 600,
          items: [
            {
              id: "tab-gh-guide",
              type: "tab",
              title: "UI Component Architecture",
              url: "https://design.example.com/github-primer-patterns",
              createdAt: 3500,
            },
            {
              id: "note-typography",
              type: "note",
              title: "",
              content:
                "> Typography scales cleanly with **optical sizing** and generous whitespace.\n\nSee [Inter](https://rsms.me/inter/).",
              createdAt: 4000,
              updatedAt: 4500,
            },
          ],
        },
      ],
    },
  ],
};

describe("searchWorkspace", () => {
  it("matches saved tab titles, tab URLs, note titles, note Markdown bodies, collections, and spaces across all spaces", () => {
    // Tab title match
    const tabTitleHits = searchWorkspace(SAMPLE_WORKSPACE, "Vitest Guide");
    expect(tabTitleHits.some((r) => r.kind === "tab" && r.item.id === "tab-vitest")).toBe(true);

    // Tab URL match across another space
    const tabUrlHits = searchWorkspace(SAMPLE_WORKSPACE, "primer-patterns");
    expect(tabUrlHits).toHaveLength(1);
    expect(tabUrlHits[0]?.kind).toBe("tab");
    if (tabUrlHits[0]?.kind === "tab") {
      expect(tabUrlHits[0].item.id).toBe("tab-gh-guide");
      expect(tabUrlHits[0].spaceId).toBe("space-reading");
      expect(tabUrlHits[0].subtitle).toBe("design.example.com/github-primer-patterns");
    }

    // Note title match
    const noteTitleHits = searchWorkspace(SAMPLE_WORKSPACE, "Release Checklist");
    expect(noteTitleHits[0]?.kind).toBe("note");
    if (noteTitleHits[0]?.kind === "note") {
      expect(noteTitleHits[0].item.id).toBe("note-release");
      expect(noteTitleHits[0].snippet).not.toContain("**");
      expect(noteTitleHits[0].snippet).not.toContain("##");
      expect(noteTitleHits[0].snippet).toContain("Run vitest suite");
    }

    // Note Markdown body match (inside bold syntax & untitled note in second space)
    const noteBodyHits = searchWorkspace(SAMPLE_WORKSPACE, "optical sizing");
    expect(noteBodyHits).toHaveLength(1);
    expect(noteBodyHits[0]?.kind).toBe("note");
    if (noteBodyHits[0]?.kind === "note") {
      expect(noteBodyHits[0].item.id).toBe("note-typography");
      expect(noteBodyHits[0].spaceName).toBe("Reading Room");
      expect(noteBodyHits[0].snippet).toContain("optical sizing");
      expect(noteBodyHits[0].snippet).not.toContain("**");
      expect(noteBodyHits[0].snippet).not.toContain(">");
    }

    // Collection name match
    const collectionHits = searchWorkspace(SAMPLE_WORKSPACE, "Design Systems");
    expect(collectionHits[0]?.kind).toBe("collection");
    if (collectionHits[0]?.kind === "collection") {
      expect(collectionHits[0].collection.id).toBe("col-design");
      expect(collectionHits[0].itemCount).toBe(2);
    }

    // Space name match
    const spaceHits = searchWorkspace(SAMPLE_WORKSPACE, "Reading Room");
    expect(spaceHits[0]?.kind).toBe("space");
    if (spaceHits[0]?.kind === "space") {
      expect(spaceHits[0].space.id).toBe("space-reading");
      expect(spaceHits[0].collectionCount).toBe(1);
    }
  });

  it("performs case-insensitive multi-term AND matching across fields", () => {
    const multiTerm = searchWorkspace(SAMPLE_WORKSPACE, "REACT HOOKS");
    expect(multiTerm).toHaveLength(1);
    expect(multiTerm[0]?.kind).toBe("tab");
    if (multiTerm[0]?.kind === "tab") {
      expect(multiTerm[0].item.id).toBe("tab-react");
    }

    // Matches when one token is in Space/Collection breadcrumb and another is in Note body
    const crossField = searchWorkspace(SAMPLE_WORKSPACE, "engineering kubernetes");
    expect(crossField).toHaveLength(1);
    expect(crossField[0]?.kind).toBe("note");
    if (crossField[0]?.kind === "note") {
      expect(crossField[0].item.id).toBe("note-scratch");
    }

    // Rejects when any token is missing
    expect(searchWorkspace(SAMPLE_WORKSPACE, "react kubernetes")).toEqual([]);
  });

  it("ranks exact and prefix title matches ahead of URL, note body, and breadcrumb matches", () => {
    // Exact Tab title ("GitHub") must outrank Tab URL (".../github-primer-patterns")
    const githubResults = searchWorkspace(SAMPLE_WORKSPACE, "github");
    expect(githubResults.length).toBeGreaterThanOrEqual(2);
    expect(githubResults[0]?.kind).toBe("tab");
    if (githubResults[0]?.kind === "tab") {
      expect(githubResults[0].item.id).toBe("tab-gh");
    }

    // Note title match ("Release Checklist") must outrank Note body match ("General Scratchpad")
    const releaseResults = searchWorkspace(SAMPLE_WORKSPACE, "release");
    expect(releaseResults.length).toBeGreaterThanOrEqual(2);
    expect(releaseResults[0]?.kind).toBe("note");
    if (releaseResults[0]?.kind === "note") {
      expect(releaseResults[0].item.id).toBe("note-release");
    }

    // Direct Space name match ("Engineering") must outrank child items matching only via breadcrumb
    const spaceResults = searchWorkspace(SAMPLE_WORKSPACE, "engineering");
    expect(spaceResults[0]?.kind).toBe("space");
    if (spaceResults[0]?.kind === "space") {
      expect(spaceResults[0].space.id).toBe("space-dev");
    }
  });

  it("handles regex-like special characters safely", () => {
    const hits = searchWorkspace(SAMPLE_WORKSPACE, "c++");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.kind).toBe("note");
  });

  it("returns curated default suggestions for empty or whitespace queries", () => {
    const emptyQuery = searchWorkspace(SAMPLE_WORKSPACE, "", {
      activeSpaceId: "space-reading",
    });
    const whitespaceQuery = searchWorkspace(SAMPLE_WORKSPACE, "   \t  ", {
      activeSpaceId: "space-reading",
    });

    expect(emptyQuery.length).toBeGreaterThan(0);
    expect(emptyQuery.map((r) => r.id)).toEqual(whitespaceQuery.map((r) => r.id));

    // Active space items should appear first in Quick Jump, ordered by recency
    expect(emptyQuery[0]?.kind).toBe("note");
    if (emptyQuery[0]?.kind === "note") {
      expect(emptyQuery[0].item.id).toBe("note-typography");
    }

    // Respects explicit result limit
    expect(searchWorkspace(SAMPLE_WORKSPACE, "", { limit: 3 })).toHaveLength(3);
    expect(searchWorkspace(SAMPLE_WORKSPACE, "", { limit: 0 })).toEqual([]);
  });
});

describe("search display helpers", () => {
  it("strips protocol and bare trailing slash in formatDisplayUrl", () => {
    expect(formatDisplayUrl("https://example.com/")).toBe("example.com");
    expect(formatDisplayUrl("http://docs.example.com/guide/")).toBe("docs.example.com/guide/");
    expect(formatDisplayUrl("chrome://extensions")).toBe("chrome://extensions");
  });

  it("centers long note snippets around matching tokens", () => {
    const longBody = `${"alpha ".repeat(25)}needle keyword right here ${"omega ".repeat(25)}`;
    const snippet = buildNoteSnippet(longBody, ["needle"], 90);
    expect(snippet.length).toBeLessThanOrEqual(92);
    expect(snippet).toContain("needle keyword");
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
  });
});
