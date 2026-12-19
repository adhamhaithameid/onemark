/**
 * The headless kill -9 harness's in-app side (onemark-76u.5.2): the config
 * reader, the boot marker, the picker override, and the two-phase
 * scenario the shell drives. Everything here runs only when the
 * ONEMARK_E2E_* environment variables are set; the entry point keeps the
 * two call sites.
 *
 * The scenario runs inside the app: life one (`ready`) opens the harness
 * file, sets the editor text to burst A, lets autosave land it, appends
 * burst B inside the quiet period, and reports ready. Life two (`assert`)
 * runs after the boot replay and reports the tab text and the file text.
 * The outer script (scripts/harness/kill9.mjs) launches, kills -9 at the
 * ready marker, and asserts on the result marker.
 */

import { readHarnessConfig, writeHarnessMarker, type HarnessConfig } from './shell-invoke.js';

export { readHarnessConfig, writeHarnessMarker };
export type { HarnessConfig };

/** The load result the entry point inspects. */
export interface HarnessLoad {
  config: HarnessConfig | null;
  error: string | undefined;
}

/**
 * Reads the harness config, keeping failures visible instead of silent:
 * the caller reports `error` through the boot marker.
 */
export async function readHarnessOrError(insideShell: boolean): Promise<HarnessLoad> {
  if (!insideShell) return { config: null, error: 'not the shell' };
  try {
    return { config: await readHarnessConfig(), error: undefined };
  } catch (error) {
    return { config: null, error: String(error) };
  }
}

/** The picker the desktop bridge uses: the harness folder wins when set. */
export async function pickFolderWithHarnessOverride(
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>,
  openDialog: () => Promise<string | null>,
): Promise<string | null> {
  const harness = (await invoke('e2e_harness_config', {}).catch(() => null)) as HarnessConfig | null;
  if (typeof harness?.folder === 'string' && harness.folder !== '') return harness.folder;
  return openDialog();
}

/** What the scenario needs from the app (tests drive fakes). */
export interface HarnessScenarioDependencies {
  workspace: {
    openDocument(ref: { id: string; name: string; path: string }): Promise<void>;
    setDocumentText(text: string): void;
    tabs(): ReadonlyArray<{ id: string }>;
    tabState(id: string): { text: string } | undefined;
  };
  storage: {
    list(): Promise<Array<{ name: string }>>;
    read(ref: { id: string; name: string; path: string }): Promise<string>;
  };
  writeMarker(state: Record<string, unknown>): Promise<void>;
  sleep(ms: number): Promise<void>;
}

const BURST_A = 'harness burst A marker';
const BURST_B = 'harness burst B marker';

/** Runs one phase of the scenario. Errors land in the marker. */
export async function runKill9Scenario(
  harness: { file?: string | null; phase?: string | null },
  deps: HarnessScenarioDependencies,
): Promise<void> {
  if (!harness.file) {
    await deps.writeMarker({ phase: 'error', error: 'no harness file configured' });
    return;
  }
  try {
    const rows = await deps.storage.list();
    const ref = rows.find((row) => row.name === harness.file);
    if (!ref) throw new Error(`the harness file is not in the workspace: ${harness.file}`);
    const fullRef = { id: harness.file, name: harness.file, path: harness.file };
    if (harness.phase === 'ready') {
      await deps.workspace.openDocument(fullRef);
      const tabId = deps.workspace.tabs()[0]!.id;
      const seed = deps.workspace.tabState(tabId)?.text ?? '';
      deps.workspace.setDocumentText(`${seed}\n${BURST_A}\n`);
      // The quiet period is 1 s; wait past it so the write lands.
      await deps.sleep(2_500);
      deps.workspace.setDocumentText(`${seed}\n${BURST_A}\n${BURST_B}\n`);
      await deps.writeMarker({ phase: 'ready-for-kill' });
    } else if (harness.phase === 'assert') {
      await deps.workspace.openDocument(fullRef);
      const tabId = deps.workspace.tabs()[0]!.id;
      const tabText = deps.workspace.tabState(tabId)?.text ?? '';
      const fileText = await deps.storage.read(fullRef);
      await deps.writeMarker({
        phase: 'result',
        tabText: tabText.slice(0, 2_000),
        fileText: fileText.slice(0, 2_000),
      });
    } else {
      await deps.writeMarker({ phase: 'unknown-phase', wanted: harness.phase ?? null });
    }
  } catch (error) {
    await deps.writeMarker({ phase: 'error', error: String(error) });
  }
}
