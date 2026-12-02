export type PluginRuntimeKindDto = 'grpc' | 'wasm' | 'mcp' | 'unspecified';
export type PluginSourceKindDto = 'global' | 'workspace' | 'builtin' | 'unspecified';
export type PluginLifecycleStateDto =
  | 'ready'
  | 'stopped'
  | 'untrusted'
  | 'disabled'
  | 'error'
  | 'unspecified';

export type PluginSemanticTone = 'default' | 'primary' | 'muted' | 'destructive' | 'amber';
export type PluginSemanticSurface = 'base' | 'card' | 'elevated';

export interface PluginRightSideInfoDto {
  readonly register: boolean;
  readonly title: string;
  readonly icon: string;
  readonly uiMode: 'declarative' | 'html';
  readonly entry: string;
  readonly sheetEnabled: boolean;
  readonly sheetPolicy: 'locked-compact' | 'sheet-on-select' | 'sheet-on-open';
  readonly defaultWidthRatio: number;
  readonly mobileFallback: string;
  readonly tuiFallback: string;
}

export interface PluginToolInfoDto {
  readonly name: string;
  readonly qualifiedName: string;
  readonly description: string;
  readonly requiresApproval: boolean;
  readonly inputSchemaJson: string;
}

export interface PluginLinkRuleInfoDto {
  readonly id: string;
  readonly patterns: readonly string[];
  readonly icon: string;
}

export interface PluginInfoDto {
  readonly pluginId: string;
  readonly displayName: string;
  readonly version: string;
  readonly description: string;
  readonly source: PluginSourceKindDto;
  readonly workspaceRoot: string;
  readonly runtimeKind: PluginRuntimeKindDto;
  readonly state: PluginLifecycleStateDto;
  readonly trusted: boolean;
  readonly enabled: boolean;
  readonly manifestHash: string;
  readonly lastError: string;
  readonly abilitiesProvides: readonly string[];
  readonly abilitiesUses: readonly string[];
  readonly permissions: readonly string[];
  readonly grantedPermissions: readonly string[];
  readonly rightSide?: PluginRightSideInfoDto;
  readonly tools: readonly PluginToolInfoDto[];
  readonly links: readonly PluginLinkRuleInfoDto[];
}

export interface ListPluginsInput {
  readonly workspaceRoot?: string;
  readonly includeDisabled?: boolean;
}

export interface ListPluginsResult {
  readonly plugins: readonly PluginInfoDto[];
  readonly pluginsEnabled: boolean;
  readonly unimplemented?: boolean;
}

export interface SetPluginTrustInput {
  readonly pluginId: string;
  readonly workspaceRoot?: string;
  readonly manifestHash?: string;
  readonly trusted: boolean;
  readonly enabled: boolean;
  readonly grantedPermissions?: readonly string[];
}

export interface ReadPluginAssetInput {
  readonly pluginId: string;
  readonly workspaceRoot?: string;
  readonly assetPath: string;
  readonly ifNoneMatch?: string;
}

export interface ReadPluginAssetResult {
  readonly notModified: boolean;
  readonly contentType: string;
  readonly etag: string;
  readonly content: Uint8Array;
}

export interface PluginViewNodeDto {
  readonly id: string;
  readonly kind: string;
  readonly label?: string;
  readonly text?: string;
  readonly tone?: PluginSemanticTone;
  readonly surface?: PluginSemanticSurface;
  readonly stateKey?: string;
  readonly visibleWhen?: string;
  readonly disabledWhen?: string;
  readonly actionId?: string;
  readonly actionKind?: string;
  readonly actionPayloadJson?: string;
  readonly propsJson?: string;
  readonly children?: readonly PluginViewNodeDto[];
}

export interface PluginViewDocumentDto {
  readonly viewId: string;
  readonly layoutHash: string;
  readonly dataRev: number;
  readonly title: string;
  readonly subtitle: string;
  readonly stateJson: string;
  readonly root?: PluginViewNodeDto | null;
  readonly footerActions: readonly PluginViewNodeDto[];
}

export interface PluginViewPatchDto {
  readonly dataRev: number;
  readonly targetNodeId: string;
  readonly op: string;
  readonly path: string;
  readonly payloadJson: string;
  readonly nextCursor: string;
  readonly replacementNode?: PluginViewNodeDto | null;
}

export interface GetPluginViewInput {
  readonly pluginId: string;
  readonly workspaceRoot?: string;
  readonly sessionId?: string;
  readonly viewId?: string;
  readonly knownLayoutHash?: string;
  readonly knownDataRev?: number;
  readonly slot?: 'compact' | 'sheet';
  readonly cursor?: string;
  readonly pageSize?: number;
}

export interface GetPluginViewResult {
  readonly notModified: boolean;
  readonly layoutUnchanged: boolean;
  readonly document: PluginViewDocumentDto | null;
  readonly patches: readonly PluginViewPatchDto[];
}

export interface InvokePluginActionInput {
  readonly pluginId: string;
  readonly workspaceRoot?: string;
  readonly sessionId?: string;
  readonly viewId?: string;
  readonly actionId: string;
  readonly payloadJson?: string;
  readonly stateJson?: string;
  readonly cursor?: string;
  readonly pageSize?: number;
}

export interface InvokePluginActionResult {
  readonly ok: boolean;
  readonly resultJson: string;
  readonly errorMessage: string;
  readonly patches: readonly PluginViewPatchDto[];
  readonly updatedDocument: PluginViewDocumentDto | null;
  readonly composeQuote: string;
  readonly openSheet: boolean;
  readonly closeSheet: boolean;
  readonly focusItemId: string;
}

export interface PluginBoardStatusItemDto {
  readonly pluginId: string;
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly tone: PluginSemanticTone;
  readonly detail: string;
  readonly actionId: string;
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function asNum(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

export function normalizePluginTone(raw: unknown): PluginSemanticTone {
  const s = asStr(raw).trim().toLowerCase();
  if (s === 'primary' || s === 'muted' || s === 'destructive' || s === 'amber') {
    return s;
  }
  return 'default';
}

export function normalizePluginSurface(raw: unknown): PluginSemanticSurface {
  const s = asStr(raw).trim().toLowerCase();
  if (s === 'card' || s === 'elevated') {
    return s;
  }
  return 'base';
}

export function normalizePluginRuntimeKind(raw: unknown): PluginRuntimeKindDto {
  const s = asStr(raw).toUpperCase();
  if (s === 'PLUGIN_RUNTIME_KIND_GRPC' || s === 'GRPC' || raw === 1) return 'grpc';
  if (s === 'PLUGIN_RUNTIME_KIND_WASM' || s === 'WASM' || raw === 2) return 'wasm';
  if (s === 'PLUGIN_RUNTIME_KIND_MCP' || s === 'MCP' || raw === 3) return 'mcp';
  return 'unspecified';
}

export function normalizePluginSourceKind(raw: unknown): PluginSourceKindDto {
  const s = asStr(raw).toUpperCase();
  if (s === 'PLUGIN_SOURCE_KIND_GLOBAL' || s === 'GLOBAL' || raw === 1) return 'global';
  if (s === 'PLUGIN_SOURCE_KIND_WORKSPACE' || s === 'WORKSPACE' || raw === 2) return 'workspace';
  if (s === 'PLUGIN_SOURCE_KIND_BUILTIN' || s === 'BUILTIN' || raw === 3) return 'builtin';
  return 'unspecified';
}

export function normalizePluginLifecycleState(raw: unknown): PluginLifecycleStateDto {
  const s = asStr(raw).toUpperCase();
  if (s === 'PLUGIN_LIFECYCLE_STATE_READY' || s === 'READY' || raw === 1) return 'ready';
  if (s === 'PLUGIN_LIFECYCLE_STATE_STOPPED' || s === 'STOPPED' || raw === 2) return 'stopped';
  if (s === 'PLUGIN_LIFECYCLE_STATE_UNTRUSTED' || s === 'UNTRUSTED' || raw === 3) return 'untrusted';
  if (s === 'PLUGIN_LIFECYCLE_STATE_DISABLED' || s === 'DISABLED' || raw === 4) return 'disabled';
  if (s === 'PLUGIN_LIFECYCLE_STATE_ERROR' || s === 'ERROR' || raw === 5) return 'error';
  return 'unspecified';
}

export function normalizePluginInfo(raw: unknown): PluginInfoDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rsRaw =
    r.rightSide && typeof r.rightSide === 'object'
      ? (r.rightSide as Record<string, unknown>)
      : null;

  let rightSide: PluginRightSideInfoDto | undefined;
  if (rsRaw) {
    const rawPolicy = asStr(rsRaw.sheetPolicy);
    const sheetPolicy =
      rawPolicy === 'sheet-on-select' || rawPolicy === 'sheet-on-open'
        ? rawPolicy
        : 'locked-compact';
    rightSide = {
      register: Boolean(rsRaw.register),
      title: asStr(rsRaw.title) || asStr(r.displayName) || asStr(r.pluginId),
      icon: asStr(rsRaw.icon),
      uiMode: asStr(rsRaw.uiMode) === 'html' ? 'html' : 'declarative',
      entry: asStr(rsRaw.entry) || './ui/index.html',
      sheetEnabled: Boolean(rsRaw.sheetEnabled),
      sheetPolicy,
      defaultWidthRatio: asNum(rsRaw.defaultWidthRatio) || 0.75,
      mobileFallback: asStr(rsRaw.mobileFallback),
      tuiFallback: asStr(rsRaw.tuiFallback),
    };
  }

  return {
    pluginId: asStr(r.pluginId),
    displayName: asStr(r.displayName) || asStr(r.pluginId),
    version: asStr(r.version) || '0.1.0',
    description: asStr(r.description),
    source: normalizePluginSourceKind(r.source),
    workspaceRoot: asStr(r.workspaceRoot),
    runtimeKind: normalizePluginRuntimeKind(r.runtimeKind),
    state: normalizePluginLifecycleState(r.state),
    trusted: Boolean(r.trusted),
    enabled: Boolean(r.enabled),
    manifestHash: asStr(r.manifestHash),
    lastError: asStr(r.lastError),
    abilitiesProvides: Array.isArray(r.abilitiesProvides)
      ? r.abilitiesProvides.map(asStr).filter(Boolean)
      : [],
    abilitiesUses: Array.isArray(r.abilitiesUses)
      ? r.abilitiesUses.map(asStr).filter(Boolean)
      : [],
    permissions: Array.isArray(r.permissions) ? r.permissions.map(asStr).filter(Boolean) : [],
    grantedPermissions: Array.isArray(r.grantedPermissions)
      ? r.grantedPermissions.map(asStr).filter(Boolean)
      : [],
    ...(rightSide ? { rightSide } : {}),
    tools: Array.isArray(r.tools)
      ? r.tools.map((t) => {
          const item = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
          return {
            name: asStr(item.name),
            qualifiedName: asStr(item.qualifiedName),
            description: asStr(item.description),
            requiresApproval: Boolean(item.requiresApproval),
            inputSchemaJson: asStr(item.inputSchemaJson),
          };
        })
      : [],
    links: Array.isArray(r.links)
      ? r.links.map((l) => {
          const item = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
          return {
            id: asStr(item.id),
            patterns: Array.isArray(item.patterns) ? item.patterns.map(asStr).filter(Boolean) : [],
            icon: asStr(item.icon),
          };
        })
      : [],
  };
}

export function normalizePluginViewNode(raw: unknown): PluginViewNodeDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const children = Array.isArray(r.children)
    ? r.children
        .map(normalizePluginViewNode)
        .filter((c): c is PluginViewNodeDto => c !== null)
    : undefined;
  return {
    id: asStr(r.id),
    kind: asStr(r.kind) || 'text',
    label: asStr(r.label),
    text: asStr(r.text),
    tone: normalizePluginTone(r.tone),
    surface: normalizePluginSurface(r.surface),
    stateKey: asStr(r.stateKey),
    visibleWhen: asStr(r.visibleWhen),
    disabledWhen: asStr(r.disabledWhen),
    actionId: asStr(r.actionId),
    actionKind: asStr(r.actionKind),
    actionPayloadJson: asStr(r.actionPayloadJson),
    propsJson: asStr(r.propsJson),
    ...(children && children.length > 0 ? { children } : {}),
  };
}

export function normalizePluginViewDocument(raw: unknown): PluginViewDocumentDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    viewId: asStr(r.viewId),
    layoutHash: asStr(r.layoutHash),
    dataRev: asNum(r.dataRev),
    title: asStr(r.title),
    subtitle: asStr(r.subtitle),
    stateJson: asStr(r.stateJson) || '{}',
    root: normalizePluginViewNode(r.root),
    footerActions: Array.isArray(r.footerActions)
      ? r.footerActions
          .map(normalizePluginViewNode)
          .filter((n): n is PluginViewNodeDto => n !== null)
      : [],
  };
}

export function normalizePluginViewPatch(raw: unknown): PluginViewPatchDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    dataRev: asNum(r.dataRev),
    targetNodeId: asStr(r.targetNodeId),
    op: asStr(r.op) || 'replace',
    path: asStr(r.path),
    payloadJson: asStr(r.payloadJson),
    nextCursor: asStr(r.nextCursor),
    replacementNode: normalizePluginViewNode(r.replacementNode),
  };
}
