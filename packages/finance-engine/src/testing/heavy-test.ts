/**
 * Per-test ceiling for the compute-heavy deterministic suites: walk-forward
 * backtests, leakage canaries and the regime engine. Idle, each of their tests
 * takes 0.1 to 1.6 s. Bun's 5 s default failed them on a saturated CI host
 * with no regression behind it.
 *
 * The ceiling only catches a hung or runaway test. It does not assert speed:
 * the regime performance test keeps its own budget, measured on CPU time so
 * that a loaded host does not inflate it.
 */
export const HEAVY_TEST_TIMEOUT_MS = 30_000

/** CPU time (user and system) this process spends while `run` executes, in ms. */
export const measureCpuMs = <T>(run: () => T): { result: T; cpuMs: number } => {
  const before = process.cpuUsage()
  const result = run()
  const spent = process.cpuUsage(before)
  return { result, cpuMs: (spent.user + spent.system) / 1000 }
}
