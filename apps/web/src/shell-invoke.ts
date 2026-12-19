/**
 * The shell's invoke bridge (onemark-76u.5.2): the one place that touches
 * `__TAURI_INTERNALS__`. Shell-only by construction — the web build never
 * has the global, so every caller must handle the throw.
 */

/** The kill -9 harness's launch overrides. */
export interface HarnessConfig {
  folder?: string | null;
  mode?: string | null;
  file?: string | null;
  phase?: string | null;
}

export function shellInvoke(): <T>(command: string, args?: Record<string, unknown>) => Promise<T> {
  const internals = (window as unknown as {
    __TAURI_INTERNALS__?: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
  }).__TAURI_INTERNALS__;
  if (!internals) throw new Error('not inside the Tauri shell');
  return internals.invoke.bind(internals) as <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
}

/**
 * Reads the harness config from the Rust side (a browser cannot read
 * process environment). Null outside the shell or without the variables.
 */
export async function readHarnessConfig(): Promise<HarnessConfig | null> {
  const invoke = shellInvoke();
  return (await invoke('e2e_harness_config', {})) as HarnessConfig | null;
}

/**
 * The harness's boot marker: app data, read by the harness to see how far
 * the boot hooks got. Never written without them.
 */
export async function writeHarnessMarker(state: Record<string, unknown>): Promise<void> {
  const invoke = shellInvoke();
  await invoke('appdata_write', { name: 'harness-boot.json', contents: JSON.stringify(state) });
}
