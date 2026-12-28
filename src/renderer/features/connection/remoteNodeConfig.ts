/**
 * `[Renderer]` 远端直连节点表单校验、连接配置组装与敏感凭据剥离纯函数（`design/0001`、`design/0002`）。
 */

import type {
  ConnectionConfig,
  RemoteNodeProfile,
  RemoteTransportKind,
} from '@shared/types/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';

function translateNav(key: string): string {
  const result = rendererI18n.t(key, { ns: 'nav', lng: getActiveRendererLocale() });
  return typeof result === 'string' ? result : String(result);
}

// ==============================
// 导出传输类型、常量与表单构建辅助
// ==============================

/** `RemoteNodeCard` 表单支持的直连远端传输协议页签标识（不含独立卡片承载的 `hub_zk_relay`）。 */
export type DirectRemoteTab = 'connect_https' | 'direct_tcp' | 'ssh_tunnel';

/**
 * 远端传输协议枚举到界面展示短标签的映射表。
 *
 * @internal
 */
export const TRANSPORT_LABEL: Record<RemoteTransportKind, string> = {
  get connect_https() {
    return translateNav('connection.transport.connect_https');
  },
  get direct_tcp() {
    return translateNav('connection.transport.direct_tcp');
  },
  get ssh_tunnel() {
    return translateNav('connection.transport.ssh_tunnel');
  },
  get hub_zk_relay() {
    return translateNav('connection.transport.hub_zk_relay');
  },
};

/**
 * 远端节点配置表单共用的标准单行输入框 Tailwind 类名。
 *
 * @internal
 */
export const REMOTE_INPUT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none';

/**
 * 远端节点直连表单的受控字段值集合。
 *
 * @internal
 */
export interface RemoteNodeFormValues {
  /** 已保存配置档案 ID；新建配置时为空字符串。 */
  readonly profileId: string;
  /** 用户自定义节点别名；留空时自动回退至地址或 SSH 目标。 */
  readonly profileName: string;
  /** HTTPS URL 或 `host:port` 地址（用于 `connect_https` 与 `direct_tcp`）。 */
  readonly address: string;
  /** Direct TLS 服务端叶子证书 SHA-256 钉扎指纹。 */
  readonly certSha256: string;
  /** Direct TLS 可选 SNI ServerName 覆盖值。 */
  readonly serverName: string;
  /** 远端节点认证 Bearer Token（仅内存会话持有，绝不写入本地配置档案）。 */
  readonly bearerToken: string;
  /** SSH 连接目标（如 `dev@gpu-workstation`）。 */
  readonly sshTarget: string;
  /** 远端宿主机 Daemon Unix Domain Socket 绝对路径。 */
  readonly remoteSocketPath: string;
  /** 可选 SSH 端口文本（为空时沿用系统默认 22）。 */
  readonly sshPort: string;
  /** 可选 SSH 私钥文件路径（对应 `-i` 参数）。 */
  readonly identityFile: string;
}

/**
 * 远端连接表单校验与配置生成结果（通过 `ok` 字段区分成功或校验报错）。
 *
 * @internal
 */
export type RemoteConfigBuildResult =
  | {
      /** 校验通过，同时产出运行时连接配置与可持久化的无密钥档案载荷。 */
      readonly ok: true;
      /** 传递给 `useConnectionStore.connect` 的完整连接配置（含内存态 Bearer Token）。 */
      readonly config: ConnectionConfig;
      /** 可安全落盘的远端节点配置档案（已剥离 Bearer Token 等敏感凭据，由服务端/存储层自动补充 `updatedUnixMs`）。 */
      readonly profilePayload: Omit<RemoteNodeProfile, 'updatedUnixMs'>;
    }
  | {
      /** 校验失败分支标识。 */
      readonly ok: false;
      /** 面向用户的中文校验提示文本。 */
      readonly error: string;
    };

/**
 * 仅保存节点档案（不立即发起连接）时的校验与载荷构建结果。
 *
 * @internal
 */
export type RemoteProfileSaveResult =
  | {
      /** 校验通过，可持久化档案载荷。 */
      readonly ok: true;
      /** 已剥离 Bearer Token 的远端节点配置档案（持久化前无需携带 `updatedUnixMs`）。 */
      readonly profilePayload: Omit<RemoteNodeProfile, 'updatedUnixMs'>;
    }
  | {
      /** 校验失败分支标识。 */
      readonly ok: false;
      /** 面向用户的中文校验提示文本。 */
      readonly error: string;
    };

/**
 * 校验当前直连表单输入并同时生成连接配置与无密钥节点档案载荷。
 *
 * @remarks
 * - `connect_https` 与 `direct_tcp` 均要求填写内存态 `bearerToken`；
 * - `direct_tcp` 强制校验服务端叶子证书 `certSha256` 指纹，防止中间人降级攻击；
 * - `ssh_tunnel` 若填写端口则必须为 `1–65535` 范围内的有效整数。
 *
 * @param transport - 当前激活的直连传输协议页签
 * @param values - 表单字段快照
 * @returns 校验成功时返回连接配置与档案载荷，否则返回具体报错信息
 * @internal
 */
export function buildRemoteConnectionConfig(
  transport: DirectRemoteTab,
  values: RemoteNodeFormValues,
): RemoteConfigBuildResult {
  const {
    profileId,
    profileName,
    address,
    certSha256,
    serverName,
    bearerToken,
    sshTarget,
    remoteSocketPath,
    sshPort,
    identityFile,
  } = values;

  if (transport === 'connect_https') {
    const baseUrl = address.trim();
    const token = bearerToken.trim();
    if (!baseUrl) {
      return {
        ok: false,
        error: translateNav('connection.remote.validation.httpsAddressRequired'),
      };
    }
    if (!token) {
      return {
        ok: false,
        error: translateNav('connection.remote.validation.tokenRequiredMemoryOnly'),
      };
    }
    return {
      ok: true,
      config: {
        mode: 'remote',
        profileId: profileId || undefined,
        profileName: profileName.trim() || baseUrl,
        remote: {
          transport: 'connect_https',
          baseUrl,
          bearerToken: token,
        },
      },
      profilePayload: {
        id: profileId || `remote-${Date.now()}`,
        name: profileName.trim() || baseUrl,
        transport: 'connect_https',
        address: baseUrl,
      },
    };
  }

  if (transport === 'direct_tcp') {
    const addr = address.trim();
    const sha = certSha256.trim();
    const token = bearerToken.trim();
    if (!addr) {
      return { ok: false, error: translateNav('connection.remote.validation.tlsAddressRequired') };
    }
    if (!sha) {
      return { ok: false, error: translateNav('connection.remote.validation.certSha256Required') };
    }
    if (!token) {
      return { ok: false, error: translateNav('connection.remote.validation.tokenRequired') };
    }
    return {
      ok: true,
      config: {
        mode: 'remote',
        profileId: profileId || undefined,
        profileName: profileName.trim() || addr,
        remote: {
          transport: 'direct_tcp',
          address: addr,
          certSha256: sha,
          bearerToken: token,
          ...(serverName.trim() ? { serverName: serverName.trim() } : {}),
        },
      },
      profilePayload: {
        id: profileId || `remote-${Date.now()}`,
        name: profileName.trim() || addr,
        transport: 'direct_tcp',
        address: addr,
        certSha256: sha,
        ...(serverName.trim() ? { serverName: serverName.trim() } : {}),
      },
    };
  }

  // ssh_tunnel 传输协议校验与载荷构建
  const target = sshTarget.trim();
  const sock = remoteSocketPath.trim();
  if (!target) {
    return { ok: false, error: translateNav('connection.remote.validation.sshTargetRequired') };
  }
  if (!sock) {
    return { ok: false, error: translateNav('connection.remote.validation.remoteSocketRequired') };
  }
  const parsedPort = sshPort.trim() ? Number.parseInt(sshPort.trim(), 10) : undefined;
  if (sshPort.trim() && (!parsedPort || parsedPort <= 0 || parsedPort > 65535)) {
    return { ok: false, error: translateNav('connection.remote.validation.sshPortRange') };
  }
  return {
    ok: true,
    config: {
      mode: 'remote',
      profileId: profileId || undefined,
      profileName: profileName.trim() || target,
      remote: {
        transport: 'ssh_tunnel',
        sshTarget: target,
        remoteSocketPath: sock,
        ...(parsedPort ? { sshPort: parsedPort } : {}),
        ...(identityFile.trim() ? { identityFile: identityFile.trim() } : {}),
      },
    },
    profilePayload: {
      id: profileId || `remote-${Date.now()}`,
      name: profileName.trim() || target,
      transport: 'ssh_tunnel',
      sshTarget: target,
      remoteSocketPath: sock,
      ...(parsedPort ? { sshPort: parsedPort } : {}),
      ...(identityFile.trim() ? { identityFile: identityFile.trim() } : {}),
    },
  };
}

/**
 * 校验并构建仅用于保存远端节点配置档案的脱敏载荷。
 *
 * @remarks
 * 因为 Bearer Token 仅在内存会话持有、绝不持久化落盘，故面向 `connect_https` 与 `direct_tcp`
 * 仅保存档案时允许未填 `bearerToken`，但 `direct_tcp` 仍必须具备证书 SHA-256 指纹。
 *
 * @param transport - 当前激活的直连传输协议页签
 * @param values - 表单字段快照
 * @returns 校验通过时返回档案载荷，否则返回中文错误原因
 * @internal
 */
export function buildProfileOnlyPayload(
  transport: DirectRemoteTab,
  values: RemoteNodeFormValues,
): RemoteProfileSaveResult {
  const built = buildRemoteConnectionConfig(transport, values);
  if (built.ok) {
    return { ok: true, profilePayload: built.profilePayload };
  }

  // 当仅存储连接地址与指纹档案时，允许未填瞬态 Bearer Token。
  if (transport !== 'ssh_tunnel' && values.address.trim()) {
    if (transport === 'direct_tcp' && !values.certSha256.trim()) {
      return {
        ok: false,
        error: translateNav('connection.remote.validation.tlsProfileShaRequired'),
      };
    }
    return {
      ok: true,
      profilePayload: {
        id: values.profileId || `remote-${Date.now()}`,
        name: values.profileName.trim() || values.address.trim(),
        transport,
        address: values.address.trim(),
        ...(transport === 'direct_tcp' ? { certSha256: values.certSha256.trim() } : {}),
        ...(values.serverName.trim() ? { serverName: values.serverName.trim() } : {}),
      },
    };
  }

  return { ok: false, error: built.error || translateNav('connection.remote.validation.checkForm') };
}
