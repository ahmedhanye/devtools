"use client";

import { Monitor, Moon, Sun } from "lucide-react";

import { transitionThemeMode, useIsMounted, useTheme } from "@/shared/lib";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/shared/ui";

/**
 * Compact header menu allowing users to switch between Light, Dark, and System
 * appearance modes with frame-0 CSS-toggled status icons.
 */
export function ThemeSwitcher() {
  const { mode } = useTheme();
  const isMounted = useIsMounted();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Change theme"
            title="Change theme"
          />
        }
      >
        <Sun className="size-4 dark:hidden" />
        <Moon className="hidden size-4 dark:block" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={isMounted ? mode : "system"}
          onValueChange={(next: unknown) => {
            if (next === "light" || next === "dark" || next === "system") {
              transitionThemeMode(next);
            }
          }}
        >
          <DropdownMenuRadioItem value="light" closeOnClick>
            <Sun className="size-4" />
            Light
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark" closeOnClick>
            <Moon className="size-4" />
            Dark
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system" closeOnClick>
            <Monitor className="size-4" />
            System
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
