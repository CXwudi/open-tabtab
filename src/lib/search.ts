import { stripMarkdown } from "@/lib/utils";
import type {
  Collection,
  OpenTabTabExportV1,
  SavedNoteItem,
  SavedTabItem,
  Space,
} from "@/types/schema";

export type SearchResultKind = "tab" | "note" | "collection" | "space";

export interface SearchTabResult {
  kind: "tab";
  id: string;
  spaceId: string;
  spaceName: string;
  spaceIcon: string;
  collectionId: string;
  collectionName: string;
  item: SavedTabItem;
  title: string;
  subtitle: string;
  score: number;
}

export interface SearchNoteResult {
  kind: "note";
  id: string;
  spaceId: string;
  spaceName: string;
  spaceIcon: string;
  collectionId: string;
  collectionName: string;
  item: SavedNoteItem;
  title: string;
  snippet: string;
  score: number;
}

export interface SearchCollectionResult {
  kind: "collection";
  id: string;
  spaceId: string;
  spaceName: string;
  spaceIcon: string;
  collection: Collection;
  title: string;
  itemCount: number;
  score: number;
}

export interface SearchSpaceResult {
  kind: "space";
  id: string;
  space: Space;
  title: string;
  collectionCount: number;
  score: number;
}

export type SearchResult =
  | SearchTabResult
  | SearchNoteResult
  | SearchCollectionResult
  | SearchSpaceResult;

export interface SearchWorkspaceOptions {
  activeSpaceId?: string | null;
  limit?: number;
}

export const DEFAULT_RESULT_LIMIT = 50;
const DEFAULT_EMPTY_QUERY_LIMIT = 14;
const NOTE_SNIPPET_MAX_LENGTH = 140;

function isWordChar(char: string | undefined): boolean {
  if (!char) {
    return false;
  }
  return /[a-z0-9]/i.test(char);
}

function findWordBoundaryMatch(haystack: string, needle: string): number {
  let offset = haystack.indexOf(needle);
  while (offset !== -1) {
    if (offset === 0 || !isWordChar(haystack[offset - 1])) {
      return offset;
    }
    offset = haystack.indexOf(needle, offset + 1);
  }
  return -1;
}

function scoreFieldMatch(
  haystack: string,
  token: string,
  weights: { exact: number; prefix: number; wordBoundary: number; substring: number },
): number {
  if (!haystack) {
    return 0;
  }
  if (haystack === token) {
    return weights.exact;
  }
  if (haystack.startsWith(token)) {
    return weights.prefix;
  }
  if (findWordBoundaryMatch(haystack, token) !== -1) {
    return weights.wordBoundary;
  }
  if (haystack.includes(token)) {
    return weights.substring;
  }
  return 0;
}

function scoreCandidate(
  tokens: readonly string[],
  normalizedQuery: string,
  primaryLower: string,
  secondaryLower: string,
  contextLower: string,
  inActiveSpace: boolean,
): number | null {
  let tokenTotal = 0;

  for (const token of tokens) {
    const primaryScore = scoreFieldMatch(primaryLower, token, {
      exact: 70,
      prefix: 56,
      wordBoundary: 46,
      substring: 38,
    });
    const secondaryScore = scoreFieldMatch(secondaryLower, token, {
      exact: 26,
      prefix: 24,
      wordBoundary: 20,
      substring: 14,
    });
    const contextScore = scoreFieldMatch(contextLower, token, {
      exact: 12,
      prefix: 10,
      wordBoundary: 8,
      substring: 5,
    });

    const bestTokenScore = Math.max(primaryScore, secondaryScore, contextScore);
    if (bestTokenScore === 0) {
      return null;
    }
    tokenTotal += bestTokenScore;
  }

  let total = tokenTotal / tokens.length;

  // Reward full-phrase alignment in the primary title above scattered or secondary matches.
  if (primaryLower === normalizedQuery) {
    total += 120;
  } else if (primaryLower.startsWith(normalizedQuery)) {
    total += 80;
  } else if (findWordBoundaryMatch(primaryLower, normalizedQuery) !== -1) {
    total += 55;
  } else if (primaryLower.includes(normalizedQuery)) {
    total += 40;
  } else if (secondaryLower.includes(normalizedQuery)) {
    total += 12;
  }

  if (inActiveSpace) {
    total += 2;
  }

  return total;
}

/**
 * Formats a tab URL into a compact, readable subtitle for search result rows
 * by stripping `http(s)://` and a bare trailing slash.
 */
export function formatDisplayUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const withoutProtocol = trimmed.replace(/^https?:\/\//i, "");
  return withoutProtocol.endsWith("/") &&
    withoutProtocol.indexOf("/") === withoutProtocol.length - 1
    ? withoutProtocol.slice(0, -1)
    : withoutProtocol;
}

/**
 * Extracts a clean plain-text excerpt from stripped Markdown body text,
 * centering around the first matching search token when the body is long.
 */
export function buildNoteSnippet(
  strippedBody: string,
  tokens: readonly string[],
  maxLength = NOTE_SNIPPET_MAX_LENGTH,
): string {
  const normalized = strippedBody.trim();
  if (!normalized || normalized.length <= maxLength) {
    return normalized;
  }

  const lower = normalized.toLowerCase();
  let earliestMatch = -1;
  for (const token of tokens) {
    const idx = lower.indexOf(token);
    if (idx !== -1 && (earliestMatch === -1 || idx < earliestMatch)) {
      earliestMatch = idx;
    }
  }

  if (earliestMatch === -1 || earliestMatch < Math.floor(maxLength * 0.45)) {
    return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
  }

  const lead = 32;
  let start = Math.max(0, earliestMatch - lead);
  if (start > 0) {
    const nextSpace = normalized.indexOf(" ", start);
    if (nextSpace !== -1 && nextSpace < earliestMatch) {
      start = nextSpace + 1;
    }
  }

  const available = maxLength - (start > 0 ? 2 : 1);
  const end = Math.min(normalized.length, start + available);
  const slice = normalized.slice(start, end).trim();
  const prefix = start > 0 ? "…" : "";
  const suffix = end < normalized.length ? "…" : "";
  return `${prefix}${slice}${suffix}`;
}

function buildDefaultResults(
  workspace: OpenTabTabExportV1,
  activeSpaceId: string | null | undefined,
  limit: number,
): SearchResult[] {
  const cap = Math.min(limit, DEFAULT_EMPTY_QUERY_LIMIT);
  if (cap <= 0) {
    return [];
  }

  interface RankedDefaultItem {
    result: SearchTabResult | SearchNoteResult;
    inActiveSpace: boolean;
    timestamp: number;
    order: number;
  }

  const itemEntries: RankedDefaultItem[] = [];
  const spaceResults: SearchSpaceResult[] = [];
  const collectionResults: SearchCollectionResult[] = [];
  let order = 0;

  for (const space of workspace.spaces) {
    const inActiveSpace = Boolean(activeSpaceId && space.id === activeSpaceId);
    spaceResults.push({
      kind: "space",
      id: `space:${space.id}`,
      space,
      title: space.name,
      collectionCount: space.collections.length,
      score: inActiveSpace ? 10 : 5,
    });

    for (const collection of space.collections) {
      collectionResults.push({
        kind: "collection",
        id: `col:${collection.id}`,
        spaceId: space.id,
        spaceName: space.name,
        spaceIcon: space.icon,
        collection,
        title: collection.name,
        itemCount: collection.items.length,
        score: inActiveSpace ? 8 : 4,
      });

      for (const item of collection.items) {
        order += 1;
        if (item.type === "tab") {
          itemEntries.push({
            inActiveSpace,
            timestamp: item.createdAt,
            order,
            result: {
              kind: "tab",
              id: `tab:${item.id}`,
              spaceId: space.id,
              spaceName: space.name,
              spaceIcon: space.icon,
              collectionId: collection.id,
              collectionName: collection.name,
              item,
              title: item.title || item.url,
              subtitle: formatDisplayUrl(item.url),
              score: inActiveSpace ? 20 : 12,
            },
          });
        } else {
          const stripped = stripMarkdown(item.content);
          itemEntries.push({
            inActiveSpace,
            timestamp: item.updatedAt || item.createdAt,
            order,
            result: {
              kind: "note",
              id: `note:${item.id}`,
              spaceId: space.id,
              spaceName: space.name,
              spaceIcon: space.icon,
              collectionId: collection.id,
              collectionName: collection.name,
              item,
              title: item.title.trim(),
              snippet: buildNoteSnippet(stripped, []),
              score: inActiveSpace ? 20 : 12,
            },
          });
        }
      }
    }
  }

  itemEntries.sort((a, b) => {
    if (a.inActiveSpace !== b.inActiveSpace) {
      return a.inActiveSpace ? -1 : 1;
    }
    if (a.timestamp !== b.timestamp) {
      return b.timestamp - a.timestamp;
    }
    return a.order - b.order;
  });

  const orderedCollections = collectionResults.toSorted((a, b) => b.score - a.score);
  const orderedSpaces = spaceResults.toSorted((a, b) => {
    const aActive = a.space.id === activeSpaceId ? 1 : 0;
    const bActive = b.space.id === activeSpaceId ? 1 : 0;
    // Put other spaces ahead of current space in Quick Jump so switching spaces is instant.
    return aActive - bActive;
  });

  const combined: SearchResult[] = [];
  const itemBudget = Math.min(itemEntries.length, Math.max(cap - orderedSpaces.length, 8));
  for (let idx = 0; idx < itemBudget && combined.length < cap; idx += 1) {
    const entry = itemEntries[idx];
    if (entry) {
      combined.push(entry.result);
    }
  }

  for (const spaceResult of orderedSpaces) {
    if (combined.length >= cap) {
      break;
    }
    combined.push(spaceResult);
  }

  for (const collectionResult of orderedCollections) {
    if (combined.length >= cap) {
      break;
    }
    combined.push(collectionResult);
  }

  return combined;
}

/**
 * Searches across every Space, Collection, saved Tab (title + URL), and saved
 * Markdown Note (title + stripped Markdown body) in `workspace`.
 *
 * Matching rules:
 * - Case-insensitive multi-term AND matching across whitespace-separated tokens.
 * - Relevance-ordered so exact/prefix title matches outrank URL, note body, and
 *   Space/Collection breadcrumb matches.
 * - Returns a curated Quick Jump list (active space recent items + spaces) when
 *   `query` is empty or whitespace-only.
 */
export function searchWorkspace(
  workspace: OpenTabTabExportV1,
  query: string,
  options?: SearchWorkspaceOptions,
): SearchResult[] {
  const limit = options?.limit ?? DEFAULT_RESULT_LIMIT;
  if (limit <= 0) {
    return [];
  }

  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);

  if (tokens.length === 0) {
    return buildDefaultResults(workspace, options?.activeSpaceId, limit);
  }

  const normalizedQuery = tokens.join(" ");

  interface RankedMatch {
    result: SearchResult;
    inActiveSpace: boolean;
    order: number;
  }

  const matches: RankedMatch[] = [];
  let order = 0;

  for (const space of workspace.spaces) {
    const inActiveSpace = Boolean(options?.activeSpaceId && space.id === options.activeSpaceId);
    const spaceNameLower = space.name.toLowerCase();

    order += 1;
    const spaceScore = scoreCandidate(
      tokens,
      normalizedQuery,
      spaceNameLower,
      "",
      "",
      inActiveSpace,
    );
    if (spaceScore !== null) {
      matches.push({
        inActiveSpace,
        order,
        result: {
          kind: "space",
          id: `space:${space.id}`,
          space,
          title: space.name,
          collectionCount: space.collections.length,
          score: spaceScore,
        },
      });
    }

    for (const collection of space.collections) {
      const collectionNameLower = collection.name.toLowerCase();
      const breadcrumbLower = `${spaceNameLower} ${collectionNameLower}`;

      order += 1;
      const collectionScore = scoreCandidate(
        tokens,
        normalizedQuery,
        collectionNameLower,
        "",
        spaceNameLower,
        inActiveSpace,
      );
      if (collectionScore !== null) {
        matches.push({
          inActiveSpace,
          order,
          result: {
            kind: "collection",
            id: `col:${collection.id}`,
            spaceId: space.id,
            spaceName: space.name,
            spaceIcon: space.icon,
            collection,
            title: collection.name,
            itemCount: collection.items.length,
            score: collectionScore,
          },
        });
      }

      for (const item of collection.items) {
        order += 1;
        if (item.type === "tab") {
          const title = item.title.trim() || item.url;
          const score = scoreCandidate(
            tokens,
            normalizedQuery,
            title.toLowerCase(),
            item.url.toLowerCase(),
            breadcrumbLower,
            inActiveSpace,
          );
          if (score !== null) {
            matches.push({
              inActiveSpace,
              order,
              result: {
                kind: "tab",
                id: `tab:${item.id}`,
                spaceId: space.id,
                spaceName: space.name,
                spaceIcon: space.icon,
                collectionId: collection.id,
                collectionName: collection.name,
                item,
                title,
                subtitle: formatDisplayUrl(item.url),
                score,
              },
            });
          }
        } else {
          const title = item.title.trim();
          const strippedBody = stripMarkdown(item.content);
          const score = scoreCandidate(
            tokens,
            normalizedQuery,
            title.toLowerCase(),
            strippedBody.toLowerCase(),
            breadcrumbLower,
            inActiveSpace,
          );
          if (score !== null) {
            matches.push({
              inActiveSpace,
              order,
              result: {
                kind: "note",
                id: `note:${item.id}`,
                spaceId: space.id,
                spaceName: space.name,
                spaceIcon: space.icon,
                collectionId: collection.id,
                collectionName: collection.name,
                item,
                title,
                snippet: buildNoteSnippet(strippedBody, tokens),
                score,
              },
            });
          }
        }
      }
    }
  }

  matches.sort((a, b) => {
    if (b.result.score !== a.result.score) {
      return b.result.score - a.result.score;
    }
    if (a.inActiveSpace !== b.inActiveSpace) {
      return a.inActiveSpace ? -1 : 1;
    }
    return a.order - b.order;
  });

  return matches.slice(0, limit).map((entry) => entry.result);
}
