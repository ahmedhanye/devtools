import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  runVerifyStoryPairingCli,
  verifyStoryPairing,
} from "./verify-story-pairing";

function makeTempSrc(files: readonly string[]): string {
  const root = mkdtempSync(path.join(tmpdir(), "devtools-story-pairing-"));
  for (const rel of files) {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, "export const x = 1;\n", "utf8");
  }
  return root;
}

describe("verifyStoryPairing", () => {
  test("passes when every UI component has a matching co-located story", () => {
    const srcDir = makeTempSrc([
      "entities/run/ui/run-header.tsx",
      "entities/run/ui/run-header.stories.tsx",
      "shared/ui/shadcn/button/button.tsx",
      "shared/ui/shadcn/button/button.stories.tsx",
      "app/page.next.tsx",
      "app/layout.next.tsx",
      "app/providers/query-provider.tsx",
      "shared/lib/helper.test.tsx",
      "shared/lib/legacy.spec.tsx",
      "shared/lib/utils.ts",
    ]);
    try {
      const result = verifyStoryPairing({ srcDir });
      expect(result.ok).toBe(true);
      expect(result.missingStories).toEqual([]);
      expect(result.orphanStories).toEqual([]);
      expect(result.componentCount).toBe(2);
      expect(result.storyCount).toBe(2);
    } finally {
      rmSync(srcDir, { recursive: true, force: true });
    }
  });

  test("reports components missing a co-located *.stories.tsx file", () => {
    const srcDir = makeTempSrc([
      "entities/run/ui/run-header.tsx",
      "entities/run/ui/run-header.stories.tsx",
      "shared/ui/blocks/badge-card/badge-card.tsx",
    ]);
    try {
      const result = verifyStoryPairing({ srcDir });
      expect(result.ok).toBe(false);
      expect(result.missingStories).toEqual([
        "shared/ui/blocks/badge-card/badge-card.tsx",
      ]);
      expect(result.orphanStories).toEqual([]);
    } finally {
      rmSync(srcDir, { recursive: true, force: true });
    }
  });

  test("reports orphaned *.stories.tsx files without a matching component", () => {
    const srcDir = makeTempSrc([
      "entities/run/ui/run-header.tsx",
      "entities/run/ui/run-header.stories.tsx",
      "features/demo/ui/ghost.stories.tsx",
    ]);
    try {
      const result = verifyStoryPairing({ srcDir });
      expect(result.ok).toBe(false);
      expect(result.missingStories).toEqual([]);
      expect(result.orphanStories).toEqual([
        "features/demo/ui/ghost.stories.tsx",
      ]);
    } finally {
      rmSync(srcDir, { recursive: true, force: true });
    }
  });

  test("returns error when srcDir does not exist", () => {
    const srcDir = path.join(tmpdir(), "devtools-nonexistent-story-dir-xyz");
    const result = verifyStoryPairing({ srcDir });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Directory not found");
  });

  test("passes on the real apps/frontend/src directory", () => {
    const result = verifyStoryPairing();
    expect(result.ok).toBe(true);
    expect(result.missingStories).toEqual([]);
    expect(result.orphanStories).toEqual([]);
    expect(result.componentCount).toBe(45);
    expect(result.storyCount).toBe(45);
  });

  test("runVerifyStoryPairingCli handles success, missing/orphan failures, and missing directory", () => {
    const logs: string[] = [];
    const errs: string[] = [];
    const io = {
      log: (m: string) => logs.push(m),
      error: (m: string) => errs.push(m),
    };

    expect(runVerifyStoryPairingCli([], io)).toBe(0);
    expect(logs.at(-1)).toContain("Story pairing OK:");

    const origLog = console.log;
    console.log = () => {};
    try {
      expect(runVerifyStoryPairingCli()).toBe(0);
    } finally {
      console.log = origLog;
    }

    expect(
      runVerifyStoryPairingCli(
        [path.join(tmpdir(), "devtools-missing-story-dir-cli")],
        io,
      ),
    ).toBe(1);
    expect(errs.at(-1)).toContain("Directory not found");

    const mixedDir = makeTempSrc([
      "shared/ui/card.tsx",
      "shared/ui/orphan.stories.tsx",
    ]);
    try {
      expect(runVerifyStoryPairingCli([mixedDir], io)).toBe(1);
      expect(errs.join("\n")).toContain("Missing story for UI component:");
      expect(errs.join("\n")).toContain("Orphan story without UI component:");
    } finally {
      rmSync(mixedDir, { recursive: true, force: true });
    }
  });
});
