import {
  DocsContainer as BaseDocsContainer,
  type DocsContainerProps,
} from "@storybook/addon-docs/blocks";
import { type PropsWithChildren, useEffect, useState } from "react";
import {
  SHELL_THEME_CHANGE_EVENT,
  SHELL_THEME_STORAGE_KEY,
  type ShellTheme,
  getShellTheme,
  resolveShellTheme,
  subscribeSystemShellTheme,
} from "./shell-theme";

function isShellTheme(value: unknown): value is ShellTheme {
  return value === "light" || value === "dark";
}

export function ShellDocsContainer({
  children,
  context,
}: PropsWithChildren<DocsContainerProps>) {
  const [shellTheme, setShellTheme] = useState<ShellTheme>(() =>
    resolveShellTheme(),
  );

  useEffect(() => {
    const channel = context?.channel;
    const handleChannelChange = (nextTheme: unknown) => {
      if (isShellTheme(nextTheme)) {
        setShellTheme(nextTheme);
      }
    };

    channel?.on(SHELL_THEME_CHANGE_EVENT, handleChannelChange);

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== SHELL_THEME_STORAGE_KEY) {
        return;
      }
      setShellTheme(
        isShellTheme(event.newValue) ? event.newValue : resolveShellTheme(),
      );
    };

    window.addEventListener("storage", handleStorage);
    const unsubscribeSystem = subscribeSystemShellTheme(setShellTheme);

    return () => {
      channel?.off(SHELL_THEME_CHANGE_EVENT, handleChannelChange);
      window.removeEventListener("storage", handleStorage);
      unsubscribeSystem();
    };
  }, [context]);

  const theme = getShellTheme(shellTheme);

  return (
    <div data-storybook-shell-theme={shellTheme}>
      <BaseDocsContainer context={context} theme={theme}>
        {children}
      </BaseDocsContainer>
    </div>
  );
}
