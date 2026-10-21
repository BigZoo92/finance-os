/**
 * Zod probes `new Function('')` once, while building its first object schema,
 * to decide whether to compile parsers. Under the page's content security
 * policy (no `'unsafe-eval'`) the probe is refused and reported as a
 * violation, even though Zod catches the error. Zod reads its configuration
 * from `globalThis.__zod_globalConfig` and skips the probe under `jitless`,
 * so this inline head script (it runs before any module) sets it in the
 * browser; the server keeps compiled parsers.
 */
export const zodJitlessBootstrapScript =
  'globalThis.__zod_globalConfig=Object.assign(globalThis.__zod_globalConfig||{},{jitless:true})'
