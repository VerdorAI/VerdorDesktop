/**
 * 提供 Electron 端到端冒烟与压测所需的会话快照与实时事件帧夹具工厂。
 *
 * @remarks
 * 本模块运行于 Node 测试进程（Vitest `e2e` 层），命名不以 `.e2e.ts` 或 `.test.ts` 结尾，
 * 不会被 Vitest 收集为测试文件。
 *
 * ## 核心导出
 *
 * - {@link buildThousandMessageSnapshot}：构造包含 500 轮次共 1,000 条消息的历史快照；
 * - {@link buildPartBConnectFixtures}：生成 Part B 压测与流式验收所需会话及快照集合；
 * - {@link buildLiveMotionEditFrames}、{@link buildLiveGitTimelineFrames}：
 *   生成实时流式动效与 Git 事件帧序列，供模拟服务端逐帧推送。
 *
 * @packageDocumentation
 */

// ==============================
// 导出历史快照与实时帧夹具构造器
// ==============================

/**
 * 构造包含 500 个对话轮次（共计 1,000 条用户与助手消息）的历史会话快照。
 *
 * @remarks
 * 每隔 5 轮附带 `read_file` 工具调用与结果块，覆盖折叠代码块、工具卡片与长文本的
 * 虚拟滚动渲染压测场景。
 *
 * @param sessionId - 目标压测会话 ID
 * @param workspaceRoot - 会话关联的工作区根目录
 * @returns 可直接作为 `GetSessionSnapshot` 响应的完整快照对象
 */
export function buildThousandMessageSnapshot(
  sessionId: string,
  workspaceRoot: string,
): Record<string, unknown> {
  // 500 轮次 * 2 条消息 = 1,000 条历史消息（含工具调用与代码回复）
  const messages: Array<Record<string, unknown>> = [];
  const baseTs = Date.now() - 500 * 5_000;
  for (let i = 0; i < 500; i++) {
    const turnId = `hist-turn-${i + 1}`;
    const ts = String(baseTs + i * 5_000);
    messages.push({
      messageId: `u-msg-${i + 1}`,
      turnId,
      role: 'MESSAGE_ROLE_USER',
      createdUnixMs: ts,
      blocks: [{ block: 'text', text: { text: `历史用户提问 #${i + 1}：核查第 ${i + 1} 批模块变更` } }],
    });

    const assistantBlocks: Array<Record<string, unknown>> = [];
    if (i % 5 === 0) {
      assistantBlocks.push({
        block: 'toolUse',
        toolUse: {
          toolCallId: `hist-tc-${i + 1}`,
          toolName: 'read_file',
          inputJson: JSON.stringify({ file_path: `src/renderer/module_${i + 1}.ts` }),
        },
      });
      assistantBlocks.push({
        block: 'toolResult',
        toolResult: {
          toolCallId: `hist-tc-${i + 1}`,
          toolName: 'read_file',
          output: `export const mod${i + 1} = true;`,
          isError: false,
        },
      });
    }
    assistantBlocks.push({
      block: 'text',
      text: {
        text: `历史助手回复 #${i + 1}：已完成模块 ${i + 1} 核验，所有断言满足 design/0006 约束。`,
      },
    });

    messages.push({
      messageId: `a-msg-${i + 1}`,
      turnId,
      role: 'MESSAGE_ROLE_ASSISTANT',
      createdUnixMs: String(Number(ts) + 1_200),
      blocks: assistantBlocks,
    });
  }

  return {
    session: {
      sessionId,
      title: '1000条虚拟滚动压测会话',
      workspaceRoot,
      effectiveCwd: workspaceRoot,
      harnessKind: 'HARNESS_KIND_BAMBOO',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '1000',
      updatedUnixMs: String(Date.now()),
    },
    latestSeq: '1000',
    messages,
    pendingApprovals: [],
  };
}

/**
 * 构造 Part B 端到端测试所需的双会话列表与初始快照字典。
 *
 * @param bigSessionId - 1,000 条消息虚拟滚动压测会话 ID
 * @param liveSessionId - 实时流式动效与 Git 审批验收会话 ID
 * @param workspaceRoot - 工作区根目录
 * @returns 包含 `sessions` 数组与 `snapshots` 映射的对象
 */
export function buildPartBConnectFixtures(
  bigSessionId: string,
  liveSessionId: string,
  workspaceRoot: string,
): {
  sessions: Array<Record<string, unknown>>;
  snapshots: Record<string, Record<string, unknown>>;
} {
  const sessions = [
    {
      sessionId: bigSessionId,
      title: '1000条虚拟滚动压测会话',
      workspaceRoot,
      effectiveCwd: workspaceRoot,
      harnessKind: 'HARNESS_KIND_BAMBOO',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '1000',
      updatedUnixMs: String(Date.now()),
    },
    {
      sessionId: liveSessionId,
      title: '实时流式动效与Git审批验收',
      workspaceRoot,
      effectiveCwd: workspaceRoot,
      harnessKind: 'HARNESS_KIND_BAMBOO',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '10',
      updatedUnixMs: String(Date.now() - 1_000),
    },
  ];

  const snapshots: Record<string, Record<string, unknown>> = {
    [bigSessionId]: buildThousandMessageSnapshot(bigSessionId, workspaceRoot),
    [liveSessionId]: {
      session: sessions[1],
      latestSeq: '10',
      messages: [
        {
          messageId: 'live-init-u',
          turnId: 'turn-init',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: String(Date.now() - 5_000),
          blocks: [{ block: 'text', text: { text: '请重构传输层并提交推送变更' } }],
        },
        {
          messageId: 'live-init-a',
          turnId: 'turn-init',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: String(Date.now() - 4_000),
          blocks: [{ block: 'text', text: { text: '好的，我先梳理目录结构再逐步执行。' } }],
        },
      ],
      pendingApprovals: [],
    },
  };

  return { sessions, snapshots };
}

/**
 * 构造用于验证渐进入场动画与 `DiffFlipCounter` 初始统计的实时帧序列（seq 11–14）。
 *
 * @param sessionId - 目标实时会话 ID
 * @param turnId - 当前活动轮次 ID
 * @param now - 基准时间戳（毫秒）
 * @returns 按时间顺序排列的 4 条实时流帧数组
 */
export function buildLiveMotionEditFrames(
  sessionId: string,
  turnId: string,
  now: number,
): Array<Record<string, unknown>> {
  return [
    {
      sessionId,
      seq: '11',
      timestampUnixMs: String(now),
      turnId,
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'u-live-2',
        prompt: '开始执行核心改动并提交推送',
        clientId: 'web-e2e',
        mentions: [],
      },
    },
    {
      sessionId,
      seq: '12',
      timestampUnixMs: String(now + 10),
      turnId,
      event: 'thinkingDelta',
      thinkingDelta: { delta: '分析传输层与 Timeline 状态机边界，准备编辑核心文件。' },
    },
    {
      sessionId,
      seq: '13',
      timestampUnixMs: String(now + 20),
      turnId,
      event: 'toolCallStarted',
      toolCallStarted: {
        toolCallId: 'tc-edit-1',
        toolName: 'edit_file',
        inputJson: JSON.stringify({
          file_path: 'src/renderer/features/chat-timeline/ChatTimeline.tsx',
        }),
      },
    },
    {
      sessionId,
      seq: '14',
      timestampUnixMs: String(now + 30),
      turnId,
      event: 'toolCallDelta',
      toolCallDelta: {
        toolCallId: 'tc-edit-1',
        toolName: 'edit_file',
        outputDelta: '12 insertions(+), 3 deletions(-)\n',
        isStderr: false,
      },
    },
  ];
}

/**
 * 构造专用 Git 时间线事件帧序列（Commit、Push 2 次提交、Switch Repo，seq 16–21）。
 *
 * @param sessionId - 目标实时会话 ID
 * @param turnId - 当前活动轮次 ID
 * @param now - 基准时间戳（毫秒）
 * @returns 按 seq 递增排列的 6 条 Git 工具调用起止帧数组
 */
export function buildLiveGitTimelineFrames(
  sessionId: string,
  turnId: string,
  now: number,
): Array<Record<string, unknown>> {
  return [
    {
      sessionId,
      seq: '16',
      timestampUnixMs: String(now + 1100),
      turnId,
      event: 'toolCallStarted',
      toolCallStarted: {
        toolCallId: 'tc-git-commit',
        toolName: 'bash',
        inputJson: JSON.stringify({ command: 'git commit -m "feat(desktop): split grpc transport"' }),
      },
    },
    {
      sessionId,
      seq: '17',
      timestampUnixMs: String(now + 1120),
      turnId,
      event: 'toolCallCompleted',
      toolCallCompleted: {
        toolCallId: 'tc-git-commit',
        toolName: 'bash',
        output: '[main 9f4c2a1] feat(desktop): split grpc transport\n 3 files changed, 120 insertions(+), 18 deletions(-)',
        isError: false,
        durationMs: '95',
      },
    },
    {
      sessionId,
      seq: '18',
      timestampUnixMs: String(now + 1150),
      turnId,
      event: 'toolCallStarted',
      toolCallStarted: {
        toolCallId: 'tc-git-push',
        toolName: 'bash',
        inputJson: JSON.stringify({ command: 'git push origin main' }),
      },
    },
    {
      sessionId,
      seq: '19',
      timestampUnixMs: String(now + 1170),
      turnId,
      event: 'toolCallCompleted',
      toolCallCompleted: {
        toolCallId: 'tc-git-push',
        toolName: 'bash',
        output: [
          'To github.com:verdor/VerdorDesktop.git',
          '   7d11a0e..9f4c2a1  main -> main',
          '8c20b1f refactor(main): isolate transport pool (4 files)',
          '9f4c2a1 feat(desktop): split grpc transport (3 files)',
        ].join('\n'),
        isError: false,
        durationMs: '320',
      },
    },
    {
      sessionId,
      seq: '20',
      timestampUnixMs: String(now + 1200),
      turnId,
      event: 'toolCallStarted',
      toolCallStarted: {
        toolCallId: 'tc-git-switch',
        toolName: 'git_switch_repo',
        inputJson: JSON.stringify({
          fromRepo: 'VerdorDesktop',
          toRepo: 'VerdorDocument',
          toBranch: 'main',
        }),
      },
    },
    {
      sessionId,
      seq: '21',
      timestampUnixMs: String(now + 1220),
      turnId,
      event: 'toolCallCompleted',
      toolCallCompleted: {
        toolCallId: 'tc-git-switch',
        toolName: 'git_switch_repo',
        output: "Switched to branch 'main'",
        isError: false,
        durationMs: '45',
      },
    },
  ];
}
