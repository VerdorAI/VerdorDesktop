import React from 'react';
import { detectRuntime } from '@/platform/runtime';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: (context: {
    error: Error;
    reset: () => void;
    copyDiagnostics: () => Promise<boolean>;
  }) => React.ReactNode;
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string;
  copied: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    error: null,
    componentStack: '',
    copied: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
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
      '=== ZephyrDesktop Renderer Diagnostic Report ===',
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
      // Clipboard unavailable in restricted context.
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

    return (
      <div
        role="alert"
        className="flex min-h-screen w-full items-center justify-center bg-[var(--background,#21211f)] p-6 text-[var(--foreground,#ecebe6)]"
      >
        <div className="w-full max-w-lg rounded-xl border border-[var(--border,#353531)] bg-[var(--card,#2a2a27)] p-6 shadow-sm">
          <div className="mb-2 text-base font-medium">界面渲染发生意外中断</div>
          <p className="mb-4 text-sm text-[var(--muted-foreground,#9a9890)]">
            幽篁工作台捕获到未处理的渲染异常。您可以尝试恢复当前视图，或复制脱敏诊断摘要以供排查。
          </p>
          <pre className="mb-4 max-h-40 overflow-auto rounded-lg border border-[var(--border,#353531)] bg-[var(--background,#21211f)] p-3 font-mono text-xs text-[var(--destructive,#d86666)]">
            {error.message || 'Unknown rendering error'}
          </pre>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="rounded-lg bg-[var(--primary,#4da67e)] px-3.5 py-2 text-xs font-medium text-[var(--primary-foreground,#131e18)]"
            >
              重新加载视图
            </button>
            <button
              type="button"
              onClick={() => void this.handleCopyDiagnostics()}
              className="rounded-lg border border-[var(--border,#353531)] px-3.5 py-2 text-xs font-medium text-[var(--foreground,#ecebe6)]"
            >
              {copied ? '已复制诊断信息' : '复制诊断信息'}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
