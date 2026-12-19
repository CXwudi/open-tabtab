import { createElement } from "react";
import {
  Archive,
  BookOpen,
  Bookmark,
  Briefcase,
  Code,
  Coffee,
  Compass,
  Cpu,
  Film,
  Flame,
  FlaskConical,
  Folder,
  Gamepad2,
  Globe,
  GraduationCap,
  Heart,
  Home,
  Inbox,
  Layers,
  type LucideIcon,
  Music,
  Palette,
  Rocket,
  ShoppingBag,
  Sparkles,
  Star,
  Terminal,
  Wrench,
  Zap,
} from "lucide-react";

export interface SpaceIconOption {
  id: string;
  label: string;
  icon: LucideIcon;
}

/**
 * Curated static map of Space icons. Keeping an explicit registry avoids
 * bundling the entire `lucide-react` icon set into the extension output.
 */
export const SPACE_ICONS: readonly SpaceIconOption[] = [
  { id: "compass", label: "Compass", icon: Compass },
  { id: "code", label: "Code", icon: Code },
  { id: "terminal", label: "Terminal", icon: Terminal },
  { id: "cpu", label: "Tech", icon: Cpu },
  { id: "globe", label: "Web", icon: Globe },
  { id: "folder", label: "Folder", icon: Folder },
  { id: "layers", label: "Layers", icon: Layers },
  { id: "sparkles", label: "Sparkles", icon: Sparkles },
  { id: "bookmark", label: "Bookmarks", icon: Bookmark },
  { id: "briefcase", label: "Work", icon: Briefcase },
  { id: "book-open", label: "Reading", icon: BookOpen },
  { id: "graduation-cap", label: "Learning", icon: GraduationCap },
  { id: "music", label: "Music", icon: Music },
  { id: "film", label: "Media", icon: Film },
  { id: "gamepad-2", label: "Gaming", icon: Gamepad2 },
  { id: "palette", label: "Design", icon: Palette },
  { id: "rocket", label: "Launch", icon: Rocket },
  { id: "zap", label: "Quick", icon: Zap },
  { id: "flame", label: "Hot", icon: Flame },
  { id: "star", label: "Favorites", icon: Star },
  { id: "heart", label: "Personal", icon: Heart },
  { id: "coffee", label: "Lounge", icon: Coffee },
  { id: "home", label: "Home", icon: Home },
  { id: "shopping-bag", label: "Shopping", icon: ShoppingBag },
  { id: "wrench", label: "Tools", icon: Wrench },
  { id: "flask-conical", label: "Experiments", icon: FlaskConical },
  { id: "inbox", label: "Inbox", icon: Inbox },
  { id: "archive", label: "Archive", icon: Archive },
];

export const SPACE_ICON_MAP: Readonly<Record<string, LucideIcon>> = Object.fromEntries(
  SPACE_ICONS.map((entry) => [entry.id, entry.icon]),
);

/**
 * Resolves a persisted Space icon identifier to its Lucide component, falling
 * back to `Compass` for unknown or custom identifiers from imported backups.
 */
export function getSpaceIcon(iconId: string): LucideIcon {
  return Object.hasOwn(SPACE_ICON_MAP, iconId) ? (SPACE_ICON_MAP[iconId] ?? Compass) : Compass;
}

/**
 * Renders the Lucide icon registered for a Space identifier without dynamically
 * binding a component reference inside another component's render scope.
 */
export function SpaceIcon({ iconId, className }: { iconId: string; className?: string }) {
  return createElement(getSpaceIcon(iconId), {
    className,
    "aria-hidden": true,
  });
}
