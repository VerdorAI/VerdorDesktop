import type {
  BackgroundTaskSummary__Output,
  ControlBackgroundResponse__Output,
  TaskScope,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';
import type { RpcStreamHub } from '../stream-hub';

export class BackgroundRpcService {
  constructor(
    private readonly pool: GrpcClientPool,
    private readonly streamHub?: RpcStreamHub,
  ) {}

  public createUserTerminal(
    req: {
      workspaceRoot: string;
      shell?: string;
      cols: number;
      rows: number;
      title?: string;
    },
    nodeId?: string,
  ): Promise<BackgroundTaskSummary__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    return new Promise((resolve, reject) => {
      conn.background.createUserTerminal(
        {
          workspaceRoot: req.workspaceRoot,
          shell: req.shell ?? '',
          cols: req.cols,
          rows: req.rows,
          title: req.title ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.task) {
            reject(new Error('CreateUserTerminal returned empty task'));
            return;
          }
          resolve(res.task);
        },
      );
    });
  }

  public listBackgroundTasks(
    req?: {
      sessionId?: string;
      workspaceRoot?: string;
      scope?: TaskScope;
    },
    nodeId?: string,
  ): Promise<BackgroundTaskSummary__Output[]> {
    const conn = this.pool.require('BackgroundService', nodeId);
    return new Promise((resolve, reject) => {
      conn.background.listBackgroundTasks(
        {
          sessionId: req?.sessionId ?? '',
          workspaceRoot: req?.workspaceRoot ?? '',
          scope: req?.scope ?? 'TASK_SCOPE_UNSPECIFIED',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.tasks ?? []);
        },
      );
    });
  }

  public writePtyInput(
    taskId: string,
    data: string | Uint8Array,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
    return new Promise((resolve, reject) => {
      conn.background.controlBackground(
        { taskId, writePtyInput: { data: buf } },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  public resizePty(
    taskId: string,
    cols: number,
    rows: number,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    return new Promise((resolve, reject) => {
      conn.background.controlBackground(
        { taskId, resizePty: { cols, rows } },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  public claimViewport(
    taskId: string,
    cols: number,
    rows: number,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    return new Promise((resolve, reject) => {
      conn.background.controlBackground(
        { taskId, claimViewport: { cols, rows } },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  public killBackgroundTask(
    taskId: string,
    force = false,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    this.streamHub?.unwatchBackground(taskId);
    return new Promise((resolve, reject) => {
      conn.background.controlBackground(
        { taskId, killTask: { force } },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }
}
