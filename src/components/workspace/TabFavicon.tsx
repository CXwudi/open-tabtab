import { Globe } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

export interface TabFaviconProps {
  src?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const CONTAINER_SIZES = {
  sm: "size-6 rounded-md",
  md: "size-7 rounded-md",
  lg: "size-8 rounded-md",
} as const;

const IMAGE_SIZES = {
  sm: "size-4",
  md: "size-4.5",
  lg: "size-5",
} as const;

const ICON_SIZES = {
  sm: "size-3.5",
  md: "size-4",
  lg: "size-4",
} as const;

/**
 * Displays a tab's sanitized favicon with an automatic `Globe` fallback if the
 * URL is absent or fails to load. Resets its error state whenever `src` changes.
 */
export function TabFavicon({ src, size = "lg", className }: TabFaviconProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const showImage = Boolean(src) && failedSrc !== src;

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden bg-muted/65 text-muted-foreground",
        CONTAINER_SIZES[size],
        className,
      )}
    >
      {showImage ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className={cn("object-contain", IMAGE_SIZES[size])}
          onError={() => setFailedSrc(src ?? null)}
        />
      ) : (
        <Globe className={cn(ICON_SIZES[size], "text-muted-foreground/80")} aria-hidden="true" />
      )}
    </div>
  );
}
