import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export const MAX_DATA_FAVICON_BYTES = 2048;

const textEncoder = new TextEncoder();
const DATA_IMAGE_URI_PATTERN = /^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,.+/i;

export function hasAsciiControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function createId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }

  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function sanitizeFavIconUrl(url?: string): string | undefined {
  if (typeof url !== "string") {
    return undefined;
  }

  const trimmed = url.trim();
  if (!trimmed || hasAsciiControlChar(trimmed)) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  switch (parsed.protocol) {
    case "http:":
    case "https:":
    case "chrome-extension:":
      return trimmed;
    case "data:": {
      if (!DATA_IMAGE_URI_PATTERN.test(trimmed)) {
        return undefined;
      }
      if (textEncoder.encode(trimmed).byteLength > MAX_DATA_FAVICON_BYTES) {
        return undefined;
      }
      return trimmed;
    }
    default:
      return undefined;
  }
}

export function stripMarkdown(markdown: string): string {
  if (!markdown) {
    return "";
  }

  let text = markdown.replace(/\r\n?/g, "\n");

  // Strip fenced code block markers while preserving code preview text.
  text = text.replace(/^[ \t]*(?:```|~~~)[^\n]*$/gm, "");

  // Convert Markdown images and links to their readable labels (linear-time, no nested quantifiers).
  text = text
    .replace(/!\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/\[([^\]]+)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/^[ \t]*\[[^\]]+\]:[ \t]+\S.*$/gm, "");

  // Strip HTML tags (inserting spaces for block-level tags to keep words separate).
  text = text
    .replace(
      /<\/?(?:p|div|br|hr|li|ul|ol|h[1-6]|tr|td|th|blockquote|pre|section|article|header|footer)\b[^>]*>/gi,
      " ",
    )
    .replace(/<\/?[a-zA-Z][^>]*>/g, "");

  // Strip block-level Markdown syntax (tables, horizontal rules, headings, blockquotes, lists, tasks).
  text = text
    .replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*$/gm, "")
    .replace(/\|/g, " ")
    .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, "")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/[ \t]+#+[ \t]*$/gm, "")
    .replace(/^[ \t]*(?:>[ \t]?)+/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "");

  // Strip inline code backticks.
  text = text.replace(/(`+)([^`]+?)\1/g, "$2").replace(/`/g, "");

  // Strip bold, italic, and strikethrough markers (two passes handle nested emphasis).
  for (let pass = 0; pass < 2; pass += 1) {
    text = text
      .replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
      .replace(/(^|[^\w])___([^_]+)___(?=$|[^\w])/g, "$1$2")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/(^|[^\w])__([^_]+)__(?=$|[^\w])/g, "$1$2")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/(^|[^\w])_([^_]+)_(?=$|[^\w])/g, "$1$2");
  }

  // Unescape backslash-escaped Markdown punctuation and collapse whitespace.
  return text
    .replace(/\\([\\`*_{}[\]()#+\-.!~>])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatBackupDate(date: Date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
