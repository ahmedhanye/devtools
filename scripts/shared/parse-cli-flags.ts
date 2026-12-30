/**
 * Parses `--flag=value`, `--flag value`, and boolean flag tokens from argv.
 */
export function parseCliFlags(
  argv: readonly string[],
  booleanFlags: ReadonlySet<string> = new Set(),
): Map<string, string | boolean> {
  const flags = new Map<string, string | boolean>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (!arg.startsWith("--")) {
      continue;
    }
    const name = arg.slice(2);
    if (booleanFlags.has(name)) {
      flags.set(name, true);
      continue;
    }
    const eqIndex = arg.indexOf("=");
    if (eqIndex > 2) {
      flags.set(arg.slice(2, eqIndex), arg.slice(eqIndex + 1));
    } else if ((argv[i + 1]?.length ?? 0) > 0) {
      flags.set(name, argv[++i] ?? "");
    }
  }
  return flags;
}
