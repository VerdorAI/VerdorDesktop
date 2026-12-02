import type {
  PluginViewDocumentDto,
  PluginViewNodeDto,
  PluginViewPatchDto,
} from '@shared/types/index';

export interface CachedPluginViewEntry {
  readonly key: string;
  readonly pluginId: string;
  readonly viewId: string;
  readonly slot: 'compact' | 'sheet';
  readonly layoutHash: string;
  readonly dataRev: number;
  readonly document: PluginViewDocumentDto;
  readonly state: Record<string, unknown>;
  readonly updatedAt: number;
}

const IDB_NAME = 'verdor-plugin-sdui-cache-v1';
const IDB_STORE = 'views';

export function buildPluginViewCacheKey(
  pluginId: string,
  viewId: string,
  slot: 'compact' | 'sheet',
): string {
  return `${pluginId}::${viewId || 'main'}::${slot}`;
}

export function parseStateJsonSafe(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function replaceNodeById(
  root: PluginViewNodeDto | null | undefined,
  targetId: string,
  replacement: PluginViewNodeDto,
): PluginViewNodeDto | null {
  if (!root) return null;
  if (root.id === targetId) {
    return replacement;
  }
  if (!root.children || root.children.length === 0) {
    return root;
  }
  let changed = false;
  const nextChildren = root.children.map((child) => {
    const updated = replaceNodeById(child, targetId, replacement);
    if (updated && updated !== child) {
      changed = true;
      return updated;
    }
    return child;
  });
  return changed ? { ...root, children: nextChildren } : root;
}

function applyJsonPointerOp(
  state: Record<string, unknown>,
  op: string,
  path: string,
  payload: unknown,
): Record<string, unknown> {
  const segments = path
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      return { ...state, ...(payload as Record<string, unknown>) };
    }
    return state;
  }

  const clone: Record<string, unknown> = structuredClone
    ? structuredClone(state)
    : (JSON.parse(JSON.stringify(state)) as Record<string, unknown>);

  let cursor: Record<string, unknown> = clone;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') {
      return state;
    }
    const next = cursor[seg];
    if (!next || typeof next !== 'object') {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as Record<string, unknown>;
  }

  const leaf = segments[segments.length - 1];
  if (leaf === '__proto__' || leaf === 'constructor' || leaf === 'prototype') {
    return state;
  }

  if (op === 'remove') {
    delete cursor[leaf];
  } else if (op === 'append_items') {
    const existing = Array.isArray(cursor[leaf]) ? (cursor[leaf] as unknown[]) : [];
    const appended = Array.isArray(payload) ? payload : [payload];
    cursor[leaf] = [...existing, ...appended];
  } else {
    cursor[leaf] = payload;
  }
  return clone;
}

/**
 * Applies an ordered list of `PluginViewPatchDto` items onto an existing cached view
 * without reconstructing unaffected subtrees or losing client local scroll/tab state.
 */
export function applyPluginViewPatches(
  entry: CachedPluginViewEntry,
  patches: readonly PluginViewPatchDto[],
): CachedPluginViewEntry {
  if (!patches.length) return entry;

  let nextDoc = entry.document;
  let nextState = entry.state;
  let nextDataRev = entry.dataRev;

  for (const patch of patches) {
    if (patch.dataRev > 0 && patch.dataRev < nextDataRev) {
      continue;
    }
    if (patch.dataRev > nextDataRev) {
      nextDataRev = patch.dataRev;
    }

    if (patch.targetNodeId && patch.replacementNode) {
      nextDoc = {
        ...nextDoc,
        dataRev: nextDataRev,
        root: replaceNodeById(nextDoc.root, patch.targetNodeId, patch.replacementNode),
      };
      continue;
    }

    if (patch.payloadJson) {
      try {
        const parsed = JSON.parse(patch.payloadJson) as unknown;
        nextState = applyJsonPointerOp(nextState, patch.op || 'replace', patch.path || '', parsed);
      } catch {
        // Ignore malformed patch payload safely.
      }
    }
    if (patch.nextCursor) {
      nextState = { ...nextState, __cursor: patch.nextCursor };
    }
  }

  return {
    ...entry,
    dataRev: nextDataRev,
    document: { ...nextDoc, dataRev: nextDataRev, stateJson: JSON.stringify(nextState) },
    state: nextState,
    updatedAt: Date.now(),
  };
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Dual-layer (in-memory + IndexedDB) SDUI view snapshot cache enabling zero-rerender
 * `NOT_MODIFIED` negotiation across reconnects and tab switches (design/0014 §4.3).
 */
export class PluginViewCache {
  private readonly mem = new Map<string, CachedPluginViewEntry>();

  public getSync(key: string): CachedPluginViewEntry | undefined {
    return this.mem.get(key);
  }

  public async get(key: string): Promise<CachedPluginViewEntry | undefined> {
    const hit = this.mem.get(key);
    if (hit) return hit;

    const db = await openCacheDb();
    if (!db) return undefined;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const req = store.get(key);
        req.onsuccess = () => {
          const val = req.result as CachedPluginViewEntry | undefined;
          if (val) {
            this.mem.set(key, val);
          }
          resolve(val);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  public set(entry: CachedPluginViewEntry): void {
    this.mem.set(entry.key, entry);
    void openCacheDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(entry);
      } catch {
        // Ignore IndexedDB quota/private-mode errors gracefully.
      }
    });
  }

  public clear(): void {
    this.mem.clear();
  }
}

export const sharedPluginViewCache = new PluginViewCache();
