import {
  DocsContainer as BaseDocsContainer,
  type DocsContainerProps,
} from "@storybook/addon-docs/blocks";
import { type PropsWithChildren, useEffect, useState } from "react";
import {
  SHELL_THEME_CHANGE_EVENT,
  type ShellTheme,
  getShellTheme,
  isShellTheme,
  resolveShellTheme,
  subscribeStoredShellTheme,
  subscribeSystemShellTheme,
} from "./shell-theme";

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

    const unsubscribeStorage = subscribeStoredShellTheme(setShellTheme);
    const unsubscribeSystem = subscribeSystemShellTheme(setShellTheme);

    return () => {
      channel?.off(SHELL_THEME_CHANGE_EVENT, handleChannelChange);
      unsubscribeStorage();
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
