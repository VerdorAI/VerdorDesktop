/**
 * `[Renderer]` 纯浏览器 WebAuthn Passkey（生物识别 / FIDO2 安全密钥）零第三方依赖封装模块。
 *
 * @remarks
 * 本模块仅依赖标准浏览器 WebAuthn API（`navigator.credentials` / `PublicKeyCredential`）与
 * `@shared/relay` 的纯 JS Base64 原语，严格保持零 Node、零 Electron、零外部库依赖：
 * - 与 `VerdorHub` 后端 `github.com/go-webauthn/webauthn` 的 `CreationOptions` / `RequestOptions`
 *   及 `ParseCredentialCreationResponseBytes` / `ParseCredentialRequestResponseBytes` JSON 协议 100% 互通；
 * - 在非安全上下文（非 HTTPS 且非 `localhost`）或缺少 `PublicKeyCredential` 的环境中诚实上报不支持，
 *   便于上层 UI 平滑降级至验证器应用（TOTP）。
 */

import { base64ToBytes, bytesToBase64 } from '@shared/relay';

// ==============================
// 导出环境检测与 Base64URL 编解码函数
// ==============================

/**
 * 检测当前浏览器运行环境是否支持原生 WebAuthn Passkey（生物识别 / FIDO2）。
 *
 * @remarks
 * 必须同时满足安全上下文（HTTPS 或 `localhost`）、存在 `navigator.credentials` 与
 * `PublicKeyCredential` 构造器；纯 Node 测试环境或非安全 HTTP 页面将返回 `false`。
 */
export function isWebAuthnPasskeySupported(): boolean {
  if (typeof window === 'undefined' || !window.isSecureContext) {
    return false;
  }
  if (typeof navigator === 'undefined' || !navigator.credentials) {
    return false;
  }
  return typeof PublicKeyCredential !== 'undefined';
}

/**
 * 将二进制缓冲（`ArrayBuffer` 或 `ArrayBufferView`）编码为无填充 Base64URL 字符串（RFC 4648 §5）。
 *
 * @param input - 待编码的二进制字节数据
 * @returns 不含 `=` 填充、使用 `-` 与 `_` 字符表的 Base64URL 字符串
 */
export function bytesToBase64Url(input: ArrayBuffer | ArrayBufferView): string {
  const bytes =
    input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * 将 Base64URL（或标准 Base64）字符串解码为 `Uint8Array` 字节数组。
 *
 * @param raw - Base64URL 编码字符串（兼容带或不带 `=` 填充）
 * @returns 解码后的原始字节序列
 * @throws {Error} 当字符串长度非法或包含非法字符时抛出
 */
export function base64UrlToBytes(raw: string): Uint8Array {
  const cleaned = raw.trim().replace(/-/g, '+').replace(/_/g, '/');
  if (cleaned.length === 0) {
    return new Uint8Array(0);
  }
  const rem = cleaned.length % 4;
  if (rem === 1) {
    throw new Error('Base64URL 字符串长度非法');
  }
  const padded = rem === 0 ? cleaned : `${cleaned}${'='.repeat(4 - rem)}`;
  return base64ToBytes(padded);
}

/**
 * 将 Base64URL 字符串解码为紧致独立的 `ArrayBuffer`（供 WebAuthn `BufferSource` 字段使用）。
 *
 * @param raw - Base64URL 编码字符串
 * @returns 偏移量为 0 且长度精确匹配的 `ArrayBuffer`
 */
export function base64UrlToArrayBuffer(raw: string): ArrayBuffer {
  const bytes = base64UrlToBytes(raw);
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

// ==============================
// 导出 Options 解析与 Credential JSON 序列化函数
// ==============================

/**
 * 将 `go-webauthn/webauthn` 返回的 `CreationOptions` JSON 字符串转换为浏览器
 * `navigator.credentials.create` 可直接消费的 {@link CredentialCreationOptions}。
 *
 * @remarks
 * 同时兼容带顶层 `{ publicKey: {...} }` 包装层与直接展开的 `PublicKeyCredentialCreationOptions` 对象，
 * 自动将 `challenge`、`user.id` 及 `excludeCredentials[*].id` 从 Base64URL 解码为 `ArrayBuffer`。
 *
 * @param optionsJson - 服务端 `BeginPasskeyRegister` 返回的 JSON 字符串
 * @returns 标准 {@link CredentialCreationOptions} 对象
 * @throws {Error} 当 JSON 格式非法或缺少必要字段（`challenge`、`rp`、`user`）时抛出
 */
export function parseCreationOptionsFromJson(optionsJson: string): CredentialCreationOptions {
  const raw = unwrapPublicKeyObject(optionsJson, '注册选项');

  const challengeRaw = requireNonEmptyString(raw.challenge, 'challenge');
  const rpRaw = requireObject(raw.rp, 'rp');
  const userRaw = requireObject(raw.user, 'user');
  const userIdRaw = requireNonEmptyString(userRaw.id, 'user.id');

  const pubKeyCredParamsRaw = Array.isArray(raw.pubKeyCredParams) ? raw.pubKeyCredParams : [];
  const pubKeyCredParams: PublicKeyCredentialParameters[] = pubKeyCredParamsRaw
    .filter((item): item is Record<string, unknown> => isPlainObject(item))
    .map((item) => ({
      type: (typeof item.type === 'string' ? item.type : 'public-key') as PublicKeyCredentialType,
      alg: Number(item.alg),
    }))
    .filter((item) => Number.isFinite(item.alg));

  const excludeCredentials = parseCredentialDescriptors(raw.excludeCredentials);

  const publicKey: PublicKeyCredentialCreationOptions = {
    challenge: base64UrlToArrayBuffer(challengeRaw),
    rp: {
      name: typeof rpRaw.name === 'string' ? rpRaw.name : 'VerdorHub',
      ...(typeof rpRaw.id === 'string' && rpRaw.id.trim() ? { id: rpRaw.id.trim() } : {}),
    },
    user: {
      id: base64UrlToArrayBuffer(userIdRaw),
      name: typeof userRaw.name === 'string' ? userRaw.name : '',
      displayName:
        typeof userRaw.displayName === 'string'
          ? userRaw.displayName
          : typeof userRaw.name === 'string'
            ? userRaw.name
            : '',
    },
    pubKeyCredParams,
    ...(typeof raw.timeout === 'number' && Number.isFinite(raw.timeout)
      ? { timeout: raw.timeout }
      : {}),
    ...(excludeCredentials ? { excludeCredentials } : {}),
    ...(isPlainObject(raw.authenticatorSelection)
      ? {
          authenticatorSelection:
            raw.authenticatorSelection as AuthenticatorSelectionCriteria,
        }
      : {}),
    ...(typeof raw.attestation === 'string'
      ? { attestation: raw.attestation as AttestationConveyancePreference }
      : {}),
    ...(isPlainObject(raw.extensions)
      ? { extensions: raw.extensions as AuthenticationExtensionsClientInputs }
      : {}),
  };

  return { publicKey };
}

/**
 * 将 `go-webauthn/webauthn` 返回的 `RequestOptions` JSON 字符串转换为浏览器
 * `navigator.credentials.get` 可直接消费的 {@link CredentialRequestOptions}。
 *
 * @remarks
 * 同时兼容带顶层 `{ publicKey: {...} }` 包装层与直接展开的对象，
 * 自动将 `challenge` 及 `allowCredentials[*].id` 从 Base64URL 解码为 `ArrayBuffer`。
 *
 * @param optionsJson - 服务端 `BeginPasskeyLogin` 返回的 JSON 字符串
 * @returns 标准 {@link CredentialRequestOptions} 对象
 * @throws {Error} 当 JSON 格式非法或缺少 `challenge` 字段时抛出
 */
export function parseRequestOptionsFromJson(optionsJson: string): CredentialRequestOptions {
  const raw = unwrapPublicKeyObject(optionsJson, '验证选项');
  const challengeRaw = requireNonEmptyString(raw.challenge, 'challenge');
  const allowCredentials = parseCredentialDescriptors(raw.allowCredentials);

  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: base64UrlToArrayBuffer(challengeRaw),
    ...(typeof raw.timeout === 'number' && Number.isFinite(raw.timeout)
      ? { timeout: raw.timeout }
      : {}),
    ...(typeof raw.rpId === 'string' && raw.rpId.trim() ? { rpId: raw.rpId.trim() } : {}),
    ...(allowCredentials ? { allowCredentials } : {}),
    ...(typeof raw.userVerification === 'string'
      ? { userVerification: raw.userVerification as UserVerificationRequirement }
      : {}),
    ...(isPlainObject(raw.extensions)
      ? { extensions: raw.extensions as AuthenticationExtensionsClientInputs }
      : {}),
  };

  return { publicKey };
}

/**
 * 将 `navigator.credentials.create` 返回的注册凭据序列化为 `go-webauthn/webauthn` 标准 JSON 字符串。
 *
 * @param credential - 浏览器认证器返回的 `PublicKeyCredential`（含 `AuthenticatorAttestationResponse`）
 * @returns 可直接提交给 `FinishPasskeyRegister` 的标准 JSON 字符串
 * @throws {Error} 当响应缺少 `clientDataJSON` 或 `attestationObject` 时抛出
 */
export function serializeAttestationCredential(credential: PublicKeyCredential): string {
  const response = credential.response as AuthenticatorAttestationResponse | undefined;
  if (!response || !response.clientDataJSON || !response.attestationObject) {
    throw new Error('浏览器返回的通行密钥注册响应格式不完整');
  }

  const rawId = credential.rawId
    ? bytesToBase64Url(credential.rawId)
    : credential.id;
  const transports =
    typeof response.getTransports === 'function' ? response.getTransports() : undefined;
  const clientExtensionResults =
    typeof credential.getClientExtensionResults === 'function'
      ? credential.getClientExtensionResults()
      : {};

  const payload: Record<string, unknown> = {
    id: credential.id || rawId,
    rawId,
    type: credential.type || 'public-key',
    clientExtensionResults,
    response: {
      clientDataJSON: bytesToBase64Url(response.clientDataJSON),
      attestationObject: bytesToBase64Url(response.attestationObject),
      ...(Array.isArray(transports) && transports.length > 0 ? { transports } : {}),
    },
  };

  if (credential.authenticatorAttachment) {
    payload.authenticatorAttachment = credential.authenticatorAttachment;
  }

  return JSON.stringify(payload);
}

/**
 * 将 `navigator.credentials.get` 返回的断言凭据序列化为 `go-webauthn/webauthn` 标准 JSON 字符串。
 *
 * @param credential - 浏览器认证器返回的 `PublicKeyCredential`（含 `AuthenticatorAssertionResponse`）
 * @returns 可直接提交给 `FinishPasskeyLogin` 的标准 JSON 字符串
 * @throws {Error} 当响应缺少 `authenticatorData`、`clientDataJSON` 或 `signature` 时抛出
 */
export function serializeAssertionCredential(credential: PublicKeyCredential): string {
  const response = credential.response as AuthenticatorAssertionResponse | undefined;
  if (!response || !response.authenticatorData || !response.clientDataJSON || !response.signature) {
    throw new Error('浏览器返回的通行密钥验证响应格式不完整');
  }

  const rawId = credential.rawId
    ? bytesToBase64Url(credential.rawId)
    : credential.id;
  const clientExtensionResults =
    typeof credential.getClientExtensionResults === 'function'
      ? credential.getClientExtensionResults()
      : {};

  const responseObj: Record<string, unknown> = {
    authenticatorData: bytesToBase64Url(response.authenticatorData),
    clientDataJSON: bytesToBase64Url(response.clientDataJSON),
    signature: bytesToBase64Url(response.signature),
  };
  if (response.userHandle && response.userHandle.byteLength > 0) {
    responseObj.userHandle = bytesToBase64Url(response.userHandle);
  }

  const payload: Record<string, unknown> = {
    id: credential.id || rawId,
    rawId,
    type: credential.type || 'public-key',
    clientExtensionResults,
    response: responseObj,
  };

  if (credential.authenticatorAttachment) {
    payload.authenticatorAttachment = credential.authenticatorAttachment;
  }

  return JSON.stringify(payload);
}

// ==============================
// 导出浏览器通行密钥注册与断言高层调用
// ==============================

/**
 * 调起浏览器生物识别 / 安全密钥完成通行密钥（Passkey）创建，并返回可直接提交至服务端的 JSON 字符串。
 *
 * @param optionsJson - `BeginPasskeyRegister` 返回的 `CreationOptions` JSON 字符串
 * @param credentialsContainer - 可选自定义 `CredentialsContainer` 注入（仅用于单元测试）
 * @returns `go-webauthn/webauthn` 兼容的 Attestation JSON 字符串
 * @throws {Error} 当环境不支持 WebAuthn、用户取消或认证器返回异常时抛出
 */
export async function createPasskeyCredential(
  optionsJson: string,
  credentialsContainer?: Pick<CredentialsContainer, 'create'>,
): Promise<string> {
  const container = credentialsContainer ?? requireBrowserCredentials();
  const creationOptions = parseCreationOptionsFromJson(optionsJson);

  let credential: Credential | null;
  try {
    credential = await container.create(creationOptions);
  } catch (err) {
    throw normalizeWebAuthnDomError(err, '注册');
  }

  if (!credential) {
    throw new Error('未收到生物识别或安全密钥的注册响应，请重试');
  }

  return serializeAttestationCredential(credential as PublicKeyCredential);
}

/**
 * 调起浏览器生物识别 / 安全密钥完成通行密钥（Passkey）登录断言，并返回可直接提交至服务端的 JSON 字符串。
 *
 * @param optionsJson - `BeginPasskeyLogin` 返回的 `RequestOptions` JSON 字符串
 * @param credentialsContainer - 可选自定义 `CredentialsContainer` 注入（仅用于单元测试）
 * @returns `go-webauthn/webauthn` 兼容的 Assertion JSON 字符串
 * @throws {Error} 当环境不支持 WebAuthn、用户取消或认证器返回异常时抛出
 */
export async function getPasskeyAssertion(
  optionsJson: string,
  credentialsContainer?: Pick<CredentialsContainer, 'get'>,
): Promise<string> {
  const container = credentialsContainer ?? requireBrowserCredentials();
  const requestOptions = parseRequestOptionsFromJson(optionsJson);

  let credential: Credential | null;
  try {
    credential = await container.get(requestOptions);
  } catch (err) {
    throw normalizeWebAuthnDomError(err, '验证');
  }

  if (!credential) {
    throw new Error('未收到生物识别或安全密钥的验证响应，请重试');
  }

  return serializeAssertionCredential(credential as PublicKeyCredential);
}

// ==============================
// 私有参数解析与错误映射辅助
// ==============================

function requireBrowserCredentials(): CredentialsContainer {
  if (!isWebAuthnPasskeySupported()) {
    throw new Error('当前环境不支持通行密钥（请在 HTTPS 或 localhost 浏览器中使用）');
  }
  return navigator.credentials;
}

function unwrapPublicKeyObject(optionsJson: string, label: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(optionsJson);
  } catch {
    throw new Error(`通行密钥${label} JSON 解析失败`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`通行密钥${label}格式无效`);
  }
  if (isPlainObject(parsed.publicKey)) {
    return parsed.publicKey;
  }
  return parsed;
}

function parseCredentialDescriptors(raw: unknown): PublicKeyCredentialDescriptor[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const descriptors: PublicKeyCredentialDescriptor[] = [];
  for (const item of raw) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id.trim()) {
      continue;
    }
    const transports = Array.isArray(item.transports)
      ? item.transports.filter((t): t is AuthenticatorTransport => typeof t === 'string' && t.length > 0)
      : undefined;
    descriptors.push({
      type: (typeof item.type === 'string' ? item.type : 'public-key') as PublicKeyCredentialType,
      id: base64UrlToArrayBuffer(item.id),
      ...(transports && transports.length > 0 ? { transports } : {}),
    });
  }
  return descriptors;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requireObject(value: unknown, field: string): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new Error(`通行密钥选项缺少有效的 ${field} 字段`);
  }
  return value;
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`通行密钥选项缺少有效的 ${field} 字段`);
  }
  return value.trim();
}

function normalizeWebAuthnDomError(err: unknown, action: '注册' | '验证'): Error {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name ?? '');
    if (name === 'NotAllowedError' || name === 'AbortError') {
      return new Error(`已取消生物识别${action}或操作已超时`);
    }
    if (name === 'InvalidStateError') {
      return new Error('当前设备上的通行密钥已绑定过此账号，无需重复添加');
    }
    if (name === 'SecurityError') {
      return new Error('当前域名与服务端通行密钥安全配置不匹配，请改用验证器动态码');
    }
    if (name === 'NotSupportedError') {
      return new Error('当前浏览器或设备暂不支持此类型的通行密钥');
    }
  }
  return err instanceof Error ? err : new Error(`通行密钥${action}失败：${String(err)}`);
}
