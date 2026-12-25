/**
 * `[Renderer]` 异步非阻塞会话配置项切换 Hook（复用于执行权限与模型思考深度切换）。
 *
 * @remarks
 * 严格遵循 `incidents/0008` 与静默切换原则：
 * - 点击后立即进入乐观值与非阻塞 `switching` 状态，绝不锁死触发胶囊或分段选项交互；
 * - 按 `sessionKey` 与单调递增 `requestGenRef` 双向防串台，连续切换时自动覆盖并静默忽略旧请求回包与错误；
 * - 全程静默不弹 Toast，仅在未过期的请求失败时回滚乐观值并保留局部错误文案供组件内展示。
 */

import * as React from 'react';

// ==============================
// 导出异步非阻塞切换 Hook 契约
// ==============================

/** {@link useAsyncOptionSwitch} 的输入参数。 */
export interface UseAsyncOptionSwitchOptions {
  /** 会话与智能体复合隔离键（如 `${sessionId ?? '__draft__'}::${providerId}`）。 */
  readonly sessionKey: string;
  /** 切换失败且异常缺少可读消息时的兜底错误文案。 */
  readonly fallbackErrorMessage: string;
}

/** {@link useAsyncOptionSwitch} 的返回值契约。 */
export interface UseAsyncOptionSwitchResult {
  /** 乐观待生效的选项取值；无在途切换时为 `null`。 */
  readonly pendingValue: string | null;
  /** 是否存在本地发起的在途异步切换请求。 */
  readonly switching: boolean;
  /** 最近一次未过期的组件内错误文案（全程静默不弹 Toast）。 */
  readonly errorText: string | null;
  /** 主动清空局部错误文案。 */
  readonly clearError: () => void;
  /** 触发一次静默非阻塞异步切换（后一次调用自动作废前一次未决请求）。 */
  readonly triggerSwitch: (
    nextValue: string,
    executor: () => Promise<void> | void,
  ) => void;
}

// ==============================
// 导出通用异步非阻塞配置切换 Hook
// ==============================

/**
 * `[Renderer]` 统一管理会话配置项（执行权限 / 模型思考深度）的静默乐观非阻塞切换状态机。
 */
export function useAsyncOptionSwitch({
  sessionKey,
  fallbackErrorMessage,
}: UseAsyncOptionSwitchOptions): UseAsyncOptionSwitchResult {
  const [switching, setSwitching] = React.useState(false);
  const [pendingValue, setPendingValue] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);

  const activeSessionKeyRef = React.useRef(sessionKey);
  const requestGenRef = React.useRef(0);
  const mountedRef = React.useRef(true);

  if (activeSessionKeyRef.current !== sessionKey) {
    activeSessionKeyRef.current = sessionKey;
    requestGenRef.current += 1;
  }

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    activeSessionKeyRef.current = sessionKey;
    requestGenRef.current += 1;
    setSwitching(false);
    setPendingValue(null);
    setErrorText(null);
  }, [sessionKey]);

  const clearError = React.useCallback(() => {
    setErrorText(null);
  }, []);

  const triggerSwitch = React.useCallback(
    (nextValue: string, executor: () => Promise<void> | void) => {
      const targetSessionKey = activeSessionKeyRef.current;
      const gen = ++requestGenRef.current;

      setPendingValue(nextValue);
      setSwitching(true);
      setErrorText(null);

      let result: Promise<void> | void;
      try {
        result = executor();
      } catch (err) {
        if (
          mountedRef.current &&
          activeSessionKeyRef.current === targetSessionKey &&
          requestGenRef.current === gen
        ) {
          const msg = err instanceof Error ? err.message : fallbackErrorMessage;
          setErrorText(msg);
          setSwitching(false);
          setPendingValue(null);
        }
        return;
      }

      void Promise.resolve(result)
        .catch((err) => {
          if (
            !mountedRef.current ||
            activeSessionKeyRef.current !== targetSessionKey ||
            requestGenRef.current !== gen
          ) {
            return;
          }
          const msg = err instanceof Error ? err.message : fallbackErrorMessage;
          setErrorText(msg);
        })
        .finally(() => {
          if (
            mountedRef.current &&
            activeSessionKeyRef.current === targetSessionKey &&
            requestGenRef.current === gen
          ) {
            setSwitching(false);
            setPendingValue(null);
          }
        });
    },
    [fallbackErrorMessage],
  );

  return {
    pendingValue,
    switching,
    errorText,
    clearError,
    triggerSwitch,
  };
}
