import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";

configure({ asyncUtilTimeout: 3000 });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// oxlint-disable-next-line no-console -- capture console.error before wrapping to suppress happy-dom/jsdom iframe DOMException noise
const originalConsoleError = console.error;
// oxlint-disable-next-line no-console -- filter noisy iframe DOMException logs in unit test environment
console.error = (...args: unknown[]): void => {
  const first = args[0];
  if (
    first instanceof Error &&
    first.name === "DOMException" &&
    first.message.includes("iframe")
  ) {
    return;
  }
  originalConsoleError(...args);
};
