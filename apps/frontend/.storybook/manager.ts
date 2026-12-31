import { Moon, Sun } from "lucide-react";
import * as React from "react";
import { Button } from "storybook/internal/components";
import { addons, types, useStorybookApi } from "storybook/manager-api";

import {
  SHELL_THEME_CHANGE_EVENT,
  type ShellTheme,
  getShellTheme,
  resolveShellTheme,
  subscribeStoredShellTheme,
  subscribeSystemShellTheme,
  writeStoredShellTheme,
} from "./shell-theme";

const ADDON_ID = "devtools/shell-theme";
const TOOL_ID = `${ADDON_ID}/tool`;

function ShellThemeTool() {
  const api = useStorybookApi();
  const [shellTheme, setShellTheme] = React.useState<ShellTheme>(() =>
    resolveShellTheme(),
  );

  React.useEffect(() => {
    const applyTheme = (nextTheme: ShellTheme) => {
      setShellTheme(nextTheme);
      api.setOptions({ theme: getShellTheme(nextTheme) });
      api.emit(SHELL_THEME_CHANGE_EVENT, nextTheme);
    };

    const unsubscribeSystem = subscribeSystemShellTheme(applyTheme);
    const unsubscribeStorage = subscribeStoredShellTheme(applyTheme);

    return () => {
      unsubscribeSystem();
      unsubscribeStorage();
    };
  }, [api]);

  const handleToggle = () => {
    const nextTheme: ShellTheme = shellTheme === "dark" ? "light" : "dark";
    writeStoredShellTheme(nextTheme);
    setShellTheme(nextTheme);
    api.setOptions({ theme: getShellTheme(nextTheme) });
    api.emit(SHELL_THEME_CHANGE_EVENT, nextTheme);
  };

  const label =
    shellTheme === "dark"
      ? "Switch Storybook UI to light theme"
      : "Switch Storybook UI to dark theme";

  return React.createElement(
    Button,
    {
      key: "devtools-shell-theme",
      variant: "ghost",
      padding: "small",
      ariaLabel: label,
      onClick: handleToggle,
    },
    React.createElement(shellTheme === "dark" ? Sun : Moon, {
      size: 14,
      "aria-hidden": "true",
    }),
  );
}

addons.setConfig({
  theme: getShellTheme(resolveShellTheme()),
  sidebar: {
    showRoots: true,
  },
});

addons.register(ADDON_ID, () => {
  addons.add(TOOL_ID, {
    type: types.TOOL,
    title: "Storybook UI theme",
    match: ({ viewMode }) => viewMode === "story" || viewMode === "docs",
    render: () => React.createElement(ShellThemeTool),
  });
});
