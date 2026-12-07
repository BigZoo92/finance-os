import { chmod, rename, writeFile } from 'node:fs/promises'

/**
 * Heartbeat contract with ops-alerts (infra/docker/ops-alerts/go/README.md): the file holds
 * epoch milliseconds, owner-writable and readable by others (0644). The ops-alerts container
 * runs as another non-root uid (distroless 65532) on a read-only mount, so "others: read" is
 * the narrowest mode that works without sharing a uid or gid; the content is only a timestamp.
 * The directory stays 0755 (infra/docker/Dockerfile).
 */
export const HEARTBEAT_FILE_MODE = 0o644

/**
 * Writes atomically (temporary file, then rename) so a reader never sees a truncated number,
 * and sets the mode explicitly: `writeFile`'s mode is masked by the umask and ignored for an
 * existing file.
 */
export const writeHeartbeatFile = async (path: string, now: number): Promise<void> => {
  const temporary = `${path}.tmp`
  await writeFile(temporary, String(now), 'utf8')
  await chmod(temporary, HEARTBEAT_FILE_MODE)
  await rename(temporary, path)
}
