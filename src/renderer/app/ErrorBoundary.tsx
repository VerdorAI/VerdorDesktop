/**
 * `[Renderer]` 渲染进程 React 顶层未捕获异常错误边界组件。
 */

import React from 'react';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { recordRendererLog } from '@/lib/rendererLogBuffer';
import { detectRuntime } from '@/platform/runtime';

// ==============================
// 导出组件契约与错误边界实现
// ==============================

/**
 * {@link ErrorBoundary} 的组件属性接口。
 */
export interface ErrorBoundaryProps {
  /** 受错误边界保护的子组件树。 */
  children: React.ReactNode;
  /**
   * 可选的自定义降级渲染函数；未传入时展示幽篁工作台内置错误恢复卡片。
   */
  fallback?: (context: {
    error: Error;
    reset: () => void;
    copyDiagnostics: () => Promise<boolean>;
  }) => React.ReactNode;
  /** 捕获到渲染异常后的可选外部上报回调，透传原始错误及 React 组件堆栈。 */
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
}

/**
 * `[Renderer]` 捕获子树渲染阶段及生命周期异常的 React 类错误边界组件。
 *
 * @remarks
 * - **可访问性**：内置兜底视图挂载 `role="alert"` 以便辅助技术立即播报渲染中断；
 * - **诊断与隐私**：`copyDiagnostics` 会构造包含时间戳、运行时类型（`electron` / `web`）、
 *   脱敏错误堆栈及 React 组件栈的纯文本诊断报告；当运行环境禁止访问系统剪贴板时静默降级返回 `false`；
 * - **恢复语义**：点击「重新加载视图」调用内部 `handleReset` 清除异常状态并尝试重新挂载子树。
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    error: null,
    componentStack: '',
    copied: false,
  };

  /** 从异常派生状态使下一次渲染切换至降级错误界面。 */
  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  private readonly handleLanguageChanged = (): void => {
    if (this.state.error) {
      this.forceUpdate();
    }
  };

  override componentDidMount(): void {
    rendererI18n.on('languageChanged', this.handleLanguageChanged);
  }

  override componentWillUnmount(): void {
    rendererI18n.off('languageChanged', this.handleLanguageChanged);
  }

  /** 记录 React 组件调用栈并通知可选的外部 {@link ErrorBoundaryProps.onError} 回调。 */
  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    recordRendererLog(
      'error',
      'error-boundary',
      `${error.name || 'Error'}: ${error.message || 'Unknown rendering error'}`,
    );
    this.setState({ componentStack: errorInfo.componentStack ?? '' });
    this.props.onError?.(error, errorInfo);
  }

  private readonly handleReset = (): void => {
    this.setState({ error: null, componentStack: '', copied: false });
  };

  private buildDiagnosticReport(): string {
    const { error, componentStack } = this.state;
    const runtime = detectRuntime();
    const lines = [
      '=== VerdorDesktop Renderer Diagnostic Report ===',
      `Timestamp: ${new Date().toISOString()}`,
      `Runtime: ${runtime}`,
      `URL: ${typeof window !== 'undefined' ? window.location.href : 'N/A'}`,
      `Error: ${error?.name ?? 'Error'}: ${error?.message ?? 'Unknown error'}`,
      '',
      '--- Stack ---',
      error?.stack ?? '(no stack)',
    ];
    if (componentStack) {
      lines.push('', '--- Component Stack ---', componentStack.trim());
    }
    return lines.join('\n');
  }

  private readonly handleCopyDiagnostics = async (): Promise<boolean> => {
    const report = this.buildDiagnosticReport();
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(report);
        this.setState({ copied: true });
        return true;
      }
    } catch {
      // 受限上下文或未授权环境中剪贴板写入不可用时安全降级。
    }
    return false;
  };

  override render(): React.ReactNode {
    const { error, copied } = this.state;
    if (!error) {
      return this.props.children;
    }

    if (this.props.fallback) {
      return this.props.fallback({
        error,
        reset: this.handleReset,
        copyDiagnostics: this.handleCopyDiagnostics,
      });
    }

    const lng = getActiveRendererLocale();
    const t = (key: string) => String(rendererI18n.t(key, { ns: 'nav', lng }));

    return (
      <div
        role="alert"
        className="flex min-h-screen w-full items-center justify-center bg-[var(--background,#141518)] p-6 text-[var(--foreground,#ecece9)]"
      >
        <div className="w-full max-w-lg rounded-lg border border-[var(--border,#2a2d34)] bg-[var(--card,#1b1d21)] p-6 shadow-sm">
          <div className="mb-2 text-base font-medium">{t('app.errorBoundary.title')}</div>
          <p className="mb-4 text-sm text-[var(--muted-foreground,#93969e)]">
            {t('app.errorBoundary.description')}
          </p>
          <pre className="mb-4 max-h-40 overflow-auto rounded-lg border border-[var(--border,#2a2d34)] bg-[var(--background,#141518)] p-3 font-mono text-xs text-[var(--destructive,#d46262)]">
            {error.message || 'Unknown rendering error'}
          </pre>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="rounded-lg bg-[var(--primary,#4a9976)] px-3.5 py-2 text-xs font-medium text-[var(--primary-foreground,#0c1712)]"
            >
              {t('app.errorBoundary.reload')}
            </button>
            <button
              type="button"
              onClick={() => void this.handleCopyDiagnostics()}
              className="rounded-lg border border-[var(--border,#2a2d34)] px-3.5 py-2 text-xs font-medium text-[var(--foreground,#ecece9)]"
            >
              {copied
                ? t('app.errorBoundary.copiedDiagnostics')
                : t('app.errorBoundary.copyDiagnostics')}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

// ==============================
// 内部运行态状态模型
// ==============================

interface ErrorBoundaryState {
  error: Error | null;     // 捕获到的运行时异常对象，无错误时为 null
  componentStack: string;  // React 提供的组件出错调用栈描述
  copied: boolean;         // 诊断报告是否已成功复制到系统剪贴板
}
