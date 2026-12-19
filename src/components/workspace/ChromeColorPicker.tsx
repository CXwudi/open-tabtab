import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { CHROME_GROUP_COLOR_STYLES } from "@/services/tab-groups";
import { CHROME_GROUP_COLORS, type ChromeGroupColor } from "@/types/schema";

export interface ChromeColorPickerProps {
  value?: ChromeGroupColor;
  onSelect: (color: ChromeGroupColor) => void;
  onClear?: () => void;
}

/**
 * 3x3 Chrome native Tab Group color palette shared by Collection color menus
 * and live Chrome Tab Group color menus in the right session sidebar.
 *
 * Uses Base UI `Menu.Item` primitives so keyboard arrow navigation, highlight
 * rings, and Enter/Space activation work natively inside dropdown menus.
 */
export function ChromeColorPicker({ value, onSelect, onClear }: ChromeColorPickerProps) {
  return (
    <div className="px-2 py-1.5" data-no-dnd="true">
      <div className="grid grid-cols-3 gap-1.5">
        {CHROME_GROUP_COLORS.map((color) => {
          const style = CHROME_GROUP_COLOR_STYLES[color];
          const selected = value === color;
          return (
            <MenuPrimitive.Item
              key={color}
              aria-label={`Set color ${style.label}`}
              title={style.label}
              onClick={() => onSelect(color)}
              className={cn(
                "flex h-7 w-full cursor-pointer items-center justify-center rounded-md outline-none transition-colors data-[highlighted]:bg-accent",
                selected && "bg-accent",
              )}
            >
              <span
                className={cn(
                  "flex size-4.5 items-center justify-center rounded-full shadow-2xs transition-transform",
                  style.dotClass,
                  selected && "ring-2 ring-foreground/60 ring-offset-2 ring-offset-popover",
                )}
              >
                {selected ? <Check className="size-2.5 text-white" strokeWidth={3} /> : null}
              </span>
            </MenuPrimitive.Item>
          );
        })}
      </div>

      {onClear && value !== undefined ? (
        <MenuPrimitive.Item
          onClick={onClear}
          className="mt-1.5 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md py-1 text-xs text-muted-foreground outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-foreground"
        >
          <X className="size-3" aria-hidden="true" />
          Clear color
        </MenuPrimitive.Item>
      ) : null}
    </div>
  );
}
