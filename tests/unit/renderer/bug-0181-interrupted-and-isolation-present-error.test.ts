import { describe, expect, it } from 'vitest';
import { presentError } from '@/lib/presentError';

describe('BUG 0181：服务中断码与隔离目录冲突的 L1/L2 错误文案映射', () => {
  it('将 daemon_restarted_interrupted 映射为自然中文提示并收敛技术详情', () => {
    const out = presentError('daemon_restarted_interrupted');
    expect(out.message).toBe('上次回复因服务重启而中断，请重新发送或继续对话');
    expect(out.message).not.toContain('daemon_restarted_interrupted');
    expect(out.detail).toBe('INTERRUPTED · daemon_restarted_interrupted');
  });

  it('将 daemon_shutdown_interrupted 映射为自然中文提示并收敛技术详情', () => {
    const out = presentError('daemon_shutdown_interrupted');
    expect(out.message).toBe('上次回复因服务关闭而中断，请重新发送或继续对话');
    expect(out.message).not.toContain('daemon_shutdown_interrupted');
    expect(out.detail).toBe('INTERRUPTED · daemon_shutdown_interrupted');
  });

  it('将结构化 HARNESS_ISOLATION_PROFILE_CONFLICT 映射为可操作中文指引', () => {
    const err = Object.assign(new Error('[gRPC FAILED_PRECONDITION] isolation profile path conflict'), {
      grpcCode: 9,
      errorReason: 'HARNESS_ISOLATION_PROFILE_CONFLICT',
      errorDomain: 'verdor.daemon',
    });
    const out = presentError(err);
    expect(out.message).toBe('引擎隔离目录存在冲突文件，请检查本机配置目录或重启服务后重试');
    expect(out.detail).toContain('HARNESS_ISOLATION_PROFILE_CONFLICT');
  });
});
