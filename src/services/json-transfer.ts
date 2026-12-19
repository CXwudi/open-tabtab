import type { z } from "zod";
import { createId, formatBackupDate } from "@/lib/utils";
import { getWorkspace, mutateWorkspace } from "@/services/storage";
import {
  type Collection,
  type CollectionItem,
  type OpenTabTabExportV1,
  type Space,
  ensureUniqueWorkspaceIds,
  openTabTabExportV1Schema,
  sanitizeTabItemFavicon,
  sanitizeWorkspaceFavicons,
} from "@/types/schema";

export type JsonTransferErrorCode = "INVALID_JSON" | "INVALID_SCHEMA";
export type ImportMode = "replace" | "merge";

export class JsonTransferError extends Error {
  readonly code: JsonTransferErrorCode;

  constructor(code: JsonTransferErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "JsonTransferError";
    this.code = code;
  }
}

function formatSchemaError(error: z.ZodError): string {
  const firstIssue = error.issues[0];
  if (!firstIssue) {
    return "Invalid Open TabTab backup schema.";
  }

  const path = firstIssue.path.map((segment) => String(segment)).join(".");
  return path
    ? `Invalid Open TabTab backup format at "${path}": ${firstIssue.message}`
    : `Invalid Open TabTab backup format: ${firstIssue.message}`;
}

function collectUsedIds(spaces: readonly Space[]): Set<string> {
  const usedIds = new Set<string>();
  for (const space of spaces) {
    usedIds.add(space.id);
    for (const collection of space.collections) {
      usedIds.add(collection.id);
      for (const item of collection.items) {
        usedIds.add(item.id);
      }
    }
  }
  return usedIds;
}

function allocateUniqueId(candidate: string, usedIds: Set<string>): string {
  let nextId = candidate;
  while (usedIds.has(nextId)) {
    nextId = createId();
  }
  usedIds.add(nextId);
  return nextId;
}

function cloneItemWithUniqueId(item: CollectionItem, usedIds: Set<string>): CollectionItem {
  const id = allocateUniqueId(item.id, usedIds);
  if (item.type === "tab") {
    return sanitizeTabItemFavicon({ ...item, id });
  }
  return { ...item, id };
}

function cloneCollectionWithUniqueIds(collection: Collection, usedIds: Set<string>): Collection {
  const id = allocateUniqueId(collection.id, usedIds);
  return {
    ...collection,
    id,
    items: collection.items.map((item) => cloneItemWithUniqueId(item, usedIds)),
  };
}

function cloneSpaceWithUniqueIds(space: Space, usedIds: Set<string>): Space {
  const id = allocateUniqueId(space.id, usedIds);
  return {
    ...space,
    id,
    collections: space.collections.map((collection) =>
      cloneCollectionWithUniqueIds(collection, usedIds),
    ),
  };
}

export function getExportFilename(date?: Date): string {
  return `open-tabtab-backup-${formatBackupDate(date)}.json`;
}

export function serializeWorkspace(workspace: OpenTabTabExportV1): string {
  const parsed = openTabTabExportV1Schema.safeParse(workspace);
  if (!parsed.success) {
    throw new JsonTransferError("INVALID_SCHEMA", formatSchemaError(parsed.error), {
      cause: parsed.error,
    });
  }

  const sanitized = sanitizeWorkspaceFavicons(parsed.data);
  return JSON.stringify(sanitized, null, 2);
}

/**
 * Parses and validates a raw JSON string against `OpenTabTabExportV1`,
 * sanitizing favicons and deduplicating any colliding entity IDs.
 */
export function parseWorkspaceImport(rawJson: string): OpenTabTabExportV1 {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawJson);
  } catch (error) {
    throw new JsonTransferError(
      "INVALID_JSON",
      "Invalid JSON file. Please provide a valid Open TabTab backup.",
      { cause: error },
    );
  }

  const parsed = openTabTabExportV1Schema.safeParse(decoded);
  if (!parsed.success) {
    throw new JsonTransferError("INVALID_SCHEMA", formatSchemaError(parsed.error), {
      cause: parsed.error,
    });
  }

  return ensureUniqueWorkspaceIds(sanitizeWorkspaceFavicons(parsed.data));
}

/**
 * Purely merges `incoming.spaces` into `current.spaces` in natural order.
 * Replaces untouched empty starter spaces on fresh installs and regenerates colliding IDs.
 */
export function mergeWorkspaces(
  current: OpenTabTabExportV1,
  incoming: OpenTabTabExportV1,
): OpenTabTabExportV1 {
  const isUntouchedStarter =
    current.updatedAt === 0 && current.spaces.every((space) => space.collections.length === 0);

  const shouldReplaceStarter = isUntouchedStarter && incoming.spaces.length > 0;
  const baseSpaces: Space[] = shouldReplaceStarter ? [] : [...current.spaces];
  const usedIds = collectUsedIds(baseSpaces);

  const mergedIncomingSpaces = incoming.spaces.map((space) =>
    cloneSpaceWithUniqueIds(space, usedIds),
  );

  return {
    app: "open-tabtab",
    schemaVersion: 1,
    updatedAt: Math.max(current.updatedAt, incoming.updatedAt),
    spaces: [...baseSpaces, ...mergedIncomingSpaces],
  };
}

/** Exports the current local workspace as a sanitized, 2-space formatted v1 JSON backup. */
export async function exportWorkspaceJson(
  date?: Date,
): Promise<{ filename: string; content: string }> {
  const workspace = await getWorkspace();
  return {
    filename: getExportFilename(date),
    content: serializeWorkspace(workspace),
  };
}

/** Validates and persists an imported v1 JSON backup in either `"replace"` or `"merge"` mode. */
export async function importWorkspaceJson(
  rawJson: string,
  mode: ImportMode,
): Promise<OpenTabTabExportV1> {
  const incoming = parseWorkspaceImport(rawJson);

  return mutateWorkspace((current) =>
    mode === "replace" ? { ...incoming } : mergeWorkspaces(current, incoming),
  );
}
