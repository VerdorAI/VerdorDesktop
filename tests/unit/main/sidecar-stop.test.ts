import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EphemeralSidecar } from '../../../src/main/daemon/sidecar';

interface MockChildProc extends EventEmitter {
  exitCode: number | null;
  killed: boolean;
  stdin: { end: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> };
  kill: ReturnType<typeof vi.fn>;
}

function createMockProc(): MockChildProc {
  const proc = new EventEmitter() as MockChildProc;
  proc.exitCode = null;
  proc.killed = false;
  proc.stdin = {
    end: vi.fn(),
    destroy: vi.fn(),
  };
  proc.kill = vi.fn(() => {
    proc.killed = true;
    return true;
  });
  return proc;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('EphemeralSidecar.stop 分平台优雅停机窗口', () => {
  it('Windows (win32) 在 2.5s 时绝不发送 SIGTERM 硬杀，给予 stdin EOF 完整 6.5s 优雅落盘窗口', async () => {
    vi.useFakeTimers();
    const sidecar = new EphemeralSidecar();
    const mockProc = createMockProc();
    (sidecar as unknown as { proc: MockChildProc }).proc = mockProc;

    const stopPromise = sidecar.stop({ platform: 'win32' });
    expect(mockProc.stdin.end).toHaveBeenCalledTimes(1);

    // 4 秒时进程仍未退出，不应被提前强杀（Daemon GraceTimeout 为 5s）。
    await vi.advanceTimersByTimeAsync(4_000);
    expect(mockProc.kill).not.toHaveBeenCalled();

    // 模拟 Daemon 在 5.2 秒完成 CloseForShutdown 并自然退出。
    await vi.advanceTimersByTimeAsync(1_200);
    expect(mockProc.kill).not.toHaveBeenCalled();
    mockProc.exitCode = 0;
    mockProc.emit('exit', 0, null);
    await stopPromise;
    expect(mockProc.kill).not.toHaveBeenCalled();
  });

  it('Windows (win32) 超过 6.5s 优雅窗口仍未退出时再强杀兜底', async () => {
    vi.useFakeTimers();
    const sidecar = new EphemeralSidecar();
    const mockProc = createMockProc();
    (sidecar as unknown as { proc: MockChildProc }).proc = mockProc;

    const stopPromise = sidecar.stop({ platform: 'win32' });
    await vi.advanceTimersByTimeAsync(6_499);
    expect(mockProc.kill).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(mockProc.kill).toHaveBeenCalledWith('SIGKILL');

    mockProc.exitCode = 1;
    mockProc.emit('exit', 1, null);
    await stopPromise;
  });

  it('Unix (darwin) 保持 2.5s 可捕获 SIGTERM 兜底语义', async () => {
    vi.useFakeTimers();
    const sidecar = new EphemeralSidecar();
    const mockProc = createMockProc();
    (sidecar as unknown as { proc: MockChildProc }).proc = mockProc;

    const stopPromise = sidecar.stop({ platform: 'darwin' });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(mockProc.kill).toHaveBeenCalledWith('SIGTERM');

    mockProc.exitCode = 0;
    mockProc.emit('exit', 0, 'SIGTERM');
    await stopPromise;
  });
});
