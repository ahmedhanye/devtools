/**
 * Checks whether an OS process with the given PID is currently alive.
 *
 * @param pid - Process ID to probe via `process.kill(pid, 0)`.
 * @param probe - Optional liveness probe seam for testing.
 * @returns `true` if the process exists (or lacks signal permission); `false` if invalid or `ESRCH`.
 */
export function isPidAlive(
  pid: number,
  probe: (targetPid: number) => void = (targetPid) =>
    process.kill(targetPid, 0),
): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    probe(pid);
    return true;
  } catch (err) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String(err.code)
        : "";
    return code !== "ESRCH";
  }
}
