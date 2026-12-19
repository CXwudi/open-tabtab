import { hasAsciiControlChar } from "@/lib/utils";

const SAFE_MARKDOWN_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/**
 * Validates Markdown link targets before rendering them as clickable anchors.
 * Only explicit `http:`, `https:`, and `mailto:` URLs without ASCII control
 * characters are permitted; `javascript:`, `vbscript:`, `data:`, and relative
 * extension paths are rejected to prevent XSS or broken navigation.
 */
export function isSafeMarkdownHref(rawHref?: string): boolean {
  if (typeof rawHref !== "string") {
    return false;
  }

  const trimmed = rawHref.trim();
  if (!trimmed || hasAsciiControlChar(trimmed)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  return SAFE_MARKDOWN_LINK_PROTOCOLS.has(parsed.protocol);
}
