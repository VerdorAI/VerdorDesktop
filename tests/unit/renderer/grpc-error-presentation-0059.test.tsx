import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { connectionDiagnostic, presentError } from '@/lib/presentError';
import { parseConnectEndStreamError } from '@/platform/web/streams';
import { isBootstrapStreamUnimplementedError } from '@/stores/session/bootstrap';

describe('0059 · 普通调用和流错误的展示边界', () => {
  it('消除多层前缀，保留操作、恢复建议及脱敏诊断', () => {
    const raw = "添加项目失败：Error invoking remote method 'register': Error: [gRPC UNAVAILABLE] "
      + 'ECONNREFUSED https://alice:password@example.org/?token=secret Authorization: Bearer private';
    expect(presentError(raw)).toEqual({
      message: '添加项目失败：暂时无法连接节点，请检查网络或节点状态后重试',
      detail: 'gRPC UNAVAILABLE · ECONNREFUSED',
    });
    expect(connectionDiagnostic(raw)).toBe('gRPC UNAVAILABLE · ECONNREFUSED');
    expect(connectionDiagnostic('ENOENT /users/private-key?password=secret')).toBe('ENOENT');
  });

  it.each([
    ['[gRPC PERMISSION_DENIED] secret', '权限'],
    ['[gRPC 4] secret', '超时'],
    ['Connect RPC service/method 失败 (HTTP 500): {"code":"unauthenticated","message":"secret"}', '登录'],
    ['WatchSession HTTP 503', '连接节点'],
    ['StreamGap snapshot recovery failed: [gRPC FUTURE_CODE] secret', '稍后重试'],
    ['rpc error: code = PermissionDenied desc = secret', '权限'],
  ])('转换 %s', (raw, hint) => {
    const result = presentError(raw);
    expect(result.message).toContain(hint);
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('保留原始状态码和业务判断，不覆盖具体中文原因', () => {
    const error = Object.assign(new Error('[gRPC UNIMPLEMENTED] unknown method'), { grpcCode: 12 });
    expect(presentError(error).message).toContain('不支持');
    expect(isBootstrapStreamUnimplementedError(undefined, error.message)).toBe(true);
    expect(error.grpcCode).toBe(12);
    const localizedErr = Object.assign(new Error('[gRPC FAILED_PRECONDITION] raw english text'), {
      grpcCode: 9,
      localizedMessage: '当前对话正在修改文件，请稍后重试',
    });
    expect(presentError(localizedErr).message)
      .toBe('当前对话正在修改文件，请稍后重试');
    expect(presentError('物理路径不能为空', '添加项目失败').message).toBe('物理路径不能为空');
  });

  it('处理 Web 结束帧和独立状态字段', () => {
    const error = parseConnectEndStreamError('{"error":{"code":"unavailable","message":"secret"}}', '失败');
    expect(presentError(error).message).toContain('连接节点');
    expect(presentError('secret', '安装失败', 'permission_denied').message).toContain('安装失败：没有操作权限');
  });

  it('默认折叠，长原文和凭据不进入标记', () => {
    const error = '[gRPC INTERNAL] Cookie: secret ' + 'x'.repeat(20000);
    const html = renderToStaticMarkup(React.createElement(ErrorMessage, { error, action: '提交审批失败' }));
    expect(html).toContain('提交审批失败');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toMatch(/gRPC|INTERNAL|secret|xxxx/);
    expect(connectionDiagnostic(error)).toBe('gRPC INTERNAL');
  });
});
