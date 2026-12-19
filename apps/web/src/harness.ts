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
    tabs(): ReadonlyArray<{ id: string; saveState: string; dirty: boolean }>;
    tabState(id: string): { text: string } | undefined;
    /** Writes the active tab now; rejects with the write error. */
    save(): Promise<unknown>;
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
      // The quiet period is 1 s; wait past it so burst A lands durably.
      await deps.sleep(2_500);
      // Burst B goes in and the marker goes out AT ONCE: the marker sits
      // inside burst B's quiet period, so the outer script's kill -9 races
      // the autosave — the exact window the PRD talks about.
      deps.workspace.setDocumentText(`${seed}\n${BURST_A}\n${BURST_B}\n`);
      const tab = deps.workspace.tabs()[0]!;
      await deps.writeMarker({
        phase: 'ready-for-kill',
        saveState: tab.saveState,
        dirty: tab.dirty,
      });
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

/**
 * The entry point's boot-phase hook (onemark-76u.5.2): opens the harness
 * folder before the mode settles, drives the scenario, and keeps the
 * diagnostic marker for a dev shell without the variables.
 */
export async function runHarnessBootPhase(options: {
  harness: HarnessConfig | null;
  load: HarnessLoad;
  insideShell: boolean;
  isDev: boolean;
  workspace: HarnessScenarioDependencies['workspace'];
  storage: HarnessScenarioDependencies['storage'];
  openFolder(): Promise<void>;
  /** Injectable for tests; the real writer goes to app data. */
  writeMarker?(state: Record<string, unknown>): Promise<void>;
  /** Injectable for tests; the real wait is a 2.5 s timer. */
  sleep?(ms: number): Promise<void>;
}): Promise<void> {
  const { harness, load, insideShell, isDev } = options;
  // The harness folder opens before the mode settles, so the Notes tree
  // mounts with it (the picker override answers the environment folder).
  const writeMarker = options.writeMarker ?? writeHarnessMarker;
  if (harness?.folder && insideShell) await options.openFolder();
  if (!harness?.file || !insideShell) {
    if (isDev && insideShell) {
      // Diagnostic only: a dev shell without the harness variables.
      await writeMarker({ ...load });
    }
    return;
  }
  await runKill9Scenario(harness, {
    workspace: options.workspace,
    storage: options.storage,
    writeMarker,
    sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
  });
}
