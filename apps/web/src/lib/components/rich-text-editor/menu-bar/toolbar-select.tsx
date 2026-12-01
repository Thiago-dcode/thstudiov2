import { Button } from "@repo/ui/components/shadcn/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/shadcn/dropdown-menu";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

export type ToolbarOption<T extends string> = {
  value: T;
  label: string;
  icon: ReactNode;
};

type ToolbarSelectProps<T extends string> = {
  /**
   * The choices this toolbar offers. One choice renders a toggle, not a dropdown. Only the
   * default (`offValue`) renders nothing: every block already has it, so there is nothing to pick.
   */
  options: ToolbarOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  /** What a lone toggle switches back to when clicked while active. */
  offValue: T;
  /** Dropdown-only item listed first, e.g. "No list". */
  offOption?: ToolbarOption<T>;
  /** Dropdown trigger. */
  triggerLabel: string;
  triggerIcon: ReactNode;
  triggerActive?: boolean;
  /** Lone toggle; default to the option's label and icon. */
  toggleLabel?: (option: ToolbarOption<T>) => string;
  toggleIcon?: (option: ToolbarOption<T>) => ReactNode;
};

export const ToolbarSelect = <T extends string>({
  options,
  value,
  onValueChange,
  offValue,
  offOption,
  triggerLabel,
  triggerIcon,
  triggerActive = false,
  toggleLabel = (option) => option.label,
  toggleIcon = (option) => option.icon,
}: ToolbarSelectProps<T>) => {
  // No choices, or only the default (e.g. just "left" alignment): nothing to offer.
  if (options.every((option) => option.value === offValue)) return null;
  const [single] = options;

  if (single && options.length === 1) {
    const pressed = value === single.value;
    return (
      <Button
        type="button"
        size="icon"
        variant={pressed ? "base" : "ghost"}
        aria-label={toggleLabel(single)}
        aria-pressed={pressed}
        onClick={() => onValueChange(pressed ? offValue : single.value)}
      >
        {toggleIcon(single)}
      </Button>
    );
  }

  const items = offOption ? [offOption, ...options] : options;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant={triggerActive ? "base" : "ghost"}
          aria-label={triggerLabel}
        >
          {triggerIcon}
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      {/* Keep focus in the editor instead of returning it to the trigger. */}
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => onValueChange(next as T)}
        >
          {items.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              className="gap-2 [&_svg]:size-4"
            >
              {option.icon}
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
