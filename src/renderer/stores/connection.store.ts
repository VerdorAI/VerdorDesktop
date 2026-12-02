import { create } from 'zustand';
import type {
  ConnectionConfig,
  ConnectionMode,
  ConnectionState,
  HarnessInfo__Output,
  LocalDaemonProbeResult,
  RemoteNodeProfile,
} from '@shared/types/index';
import { getZephyrClient } from '@/platform/runtime';

export interface NodeConnectionEntry {
  readonly nodeId: string;
  readonly label: string;
  readonly mode: ConnectionMode | null;
  readonly transportLabel: string;
  readonly endpointAddress: string;
  readonly status: ConnectionState['status'];
  readonly hostname?: string;
  readonly ephemeral?: boolean;
  readonly connectedAtUnixMs: number | null;
}

export const INITIAL_CONNECTION_STATE: ConnectionState = {
  status: 'disconnected',
  mode: null,
  transportLabel: '',
  endpointAddress: '',
  clientId: '',
  handshake: null,
  harnesses: [],
  error: null,
  connectedAtUnixMs: null,
};

export function deriveNodeIdFromConnection(
  state: ConnectionState,
  config?: ConnectionConfig,
): string {
  if (state.handshake?.daemonId) {
    return state.handshake.daemonId;
  }
  if (config?.mode === 'remote' && config.profileId) {
    return config.profileId;
  }
  if (state.mode === 'ephemeral') return 'local-ephemeral';
  if (state.mode === 'persistent') return 'local-daemon';
  if (state.endpointAddress) return state.endpointAddress;
  return 'default-node';
}

function deriveNodeLabel(state: ConnectionState, config?: ConnectionConfig): string {
  if (config?.mode === 'remote' && config.profileName) {
    return config.profileName;
  }
  if (state.handshake?.hostname) {
    return state.handshake.ephemeral
      ? `${state.handshake.hostname} (临时边车)`
      : state.handshake.hostname;
  }
  if (state.transportLabel) return state.transportLabel;
  return state.mode === 'ephemeral' ? '本地临时边车' : '本地 Daemon';
}

function upsertNodeEntry(
  nodes: readonly NodeConnectionEntry[],
  state: ConnectionState,
  config?: ConnectionConfig,
): { nodes: NodeConnectionEntry[]; nodeId: string | null } {
  if (state.status === 'disconnected' && !state.handshake && !state.endpointAddress) {
    return { nodes: [...nodes], nodeId: null };
  }

  const nodeId = deriveNodeIdFromConnection(state, config);
  const entry: NodeConnectionEntry = {
    nodeId,
    label: deriveNodeLabel(state, config),
    mode: state.mode,
    transportLabel: state.transportLabel,
    endpointAddress: state.endpointAddress,
    status: state.status,
    hostname: state.handshake?.hostname || undefined,
    ephemeral: state.handshake?.ephemeral ?? false,
    connectedAtUnixMs: state.connectedAtUnixMs,
  };

  const idx = nodes.findIndex((item) => item.nodeId === nodeId);
  const nextNodes =
    idx >= 0 ? nodes.map((item, i) => (i === idx ? entry : item)) : [...nodes, entry];
  return { nodes: nextNodes, nodeId };
}

export interface ConnectionStoreState {
  nodes: NodeConnectionEntry[];
  activeNodeId: string | null;
  connection: ConnectionState;
  probeResult: LocalDaemonProbeResult | null;
  probingLocal: boolean;
  profiles: RemoteNodeProfile[];
  connecting: boolean;
  harnessesProbing: boolean;
  lastError: string | null;

  hydrateConnectionState: () => Promise<ConnectionState>;
  applyConnectionState: (state: ConnectionState, config?: ConnectionConfig) => void;
  probeLocalDaemon: () => Promise<LocalDaemonProbeResult | null>;
  connect: (config: ConnectionConfig) => Promise<ConnectionState>;
  disconnect: () => Promise<ConnectionState>;
  setActiveNode: (nodeId: string | null) => void;
  loadProfiles: () => Promise<RemoteNodeProfile[]>;
  saveProfile: (profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>) => Promise<RemoteNodeProfile[]>;
  deleteProfile: (id: string) => Promise<RemoteNodeProfile[]>;
  refreshHarnesses: (forceProbe?: boolean) => Promise<HarnessInfo__Output[]>;
  reset: () => void;
}

export const useConnectionStore = create<ConnectionStoreState>((set, get) => ({
  nodes: [],
  activeNodeId: null,
  connection: INITIAL_CONNECTION_STATE,
  probeResult: null,
  probingLocal: false,
  profiles: [],
  connecting: false,
  harnessesProbing: false,
  lastError: null,

  hydrateConnectionState: async () => {
    try {
      const state = await getZephyrClient().getConnectionState();
      get().applyConnectionState(state);
      return state;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ lastError: message });
      return get().connection;
    }
  },

  applyConnectionState: (state, config) => {
    set((prev) => {
      if (state.status === 'disconnected') {
        const updatedNodes = prev.nodes.map((node) =>
          node.nodeId === prev.activeNodeId
            ? { ...node, status: 'disconnected' as const, connectedAtUnixMs: null }
            : node,
        );
        return {
          connection: state,
          nodes: updatedNodes,
          activeNodeId: null,
          connecting: false,
          lastError: state.error,
        };
      }

      const { nodes, nodeId } = upsertNodeEntry(prev.nodes, state, config);
      return {
        connection: state,
        nodes,
        activeNodeId: state.status === 'connected' ? nodeId : prev.activeNodeId,
        connecting: state.status === 'connecting',
        lastError: state.error,
      };
    });
  },

  probeLocalDaemon: async () => {
    set({ probingLocal: true, lastError: null });
    try {
      const result = await getZephyrClient().probeLocalDaemon();
      set({ probeResult: result, probingLocal: false });
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ probingLocal: false, lastError: message });
      throw err;
    }
  },

  connect: async (config) => {
    set({ connecting: true, lastError: null });
    try {
      const next = await getZephyrClient().connect(config);
      get().applyConnectionState(next, config);
      return next;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set((prev) => ({
        connecting: false,
        lastError: message,
        connection: {
          ...prev.connection,
          status: 'error',
          error: message,
        },
      }));
      throw err;
    }
  },

  disconnect: async () => {
    const next = await getZephyrClient().disconnect();
    get().applyConnectionState(next);
    return next;
  },

  setActiveNode: (nodeId) => {
    set({ activeNodeId: nodeId });
  },

  loadProfiles: async () => {
    const profiles = await getZephyrClient().listProfiles();
    set({ profiles });
    return profiles;
  },

  saveProfile: async (profile) => {
    const profiles = await getZephyrClient().saveProfile(profile);
    set({ profiles });
    return profiles;
  },

  deleteProfile: async (id) => {
    const profiles = await getZephyrClient().deleteProfile(id);
    set({ profiles });
    return profiles;
  },

  refreshHarnesses: async (forceProbe = true) => {
    set({ harnessesProbing: true });
    try {
      const harnesses = await getZephyrClient().listHarnesses(forceProbe);
      set((prev) => ({
        harnessesProbing: false,
        connection: {
          ...prev.connection,
          harnesses,
        },
      }));
      return harnesses;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ harnessesProbing: false, lastError: message });
      throw err;
    }
  },

  reset: () => {
    set({
      nodes: [],
      activeNodeId: null,
      connection: INITIAL_CONNECTION_STATE,
      probeResult: null,
      probingLocal: false,
      connecting: false,
      harnessesProbing: false,
      lastError: null,
    });
  },
}));
