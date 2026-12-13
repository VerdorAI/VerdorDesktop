import { expect, it, vi } from 'vitest';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { SessionRpcService } from '../../../src/main/rpc/services/session.service';

it('Electron 单项操作独立于清空命令，并保留撤回回执', async () => {
  const sendSessionCommand = vi.fn((
    _payload: unknown, _metadata: unknown, _options: unknown,
    done: (error: null, response: unknown) => void,
  ) => done(null, { status: 'COMMAND_ACK_STATUS_ACCEPTED', clearedFollowUp: ['原文'] }));
  const pool = { require: () => ({
    session: { sendSessionCommand }, buildMetadata: () => ({}), buildCallOptions: () => ({}),
  }) };
  const service = new SessionRpcService(pool as unknown as GrpcClientPool);
  for (const manageDelivery of [{ acknowledgeDeliveryId: 'a' }, { withdrawDeliveryId: 'b' }] as const) {
    const request = { sessionId: 's', clientCmdId: 'cmd', manageDelivery };
    const response = await service.sendSessionCommand(request);
    expect(sendSessionCommand.mock.lastCall?.[0]).toEqual(request);
    expect(response.clearedFollowUp).toEqual(['原文']);
  }
});
