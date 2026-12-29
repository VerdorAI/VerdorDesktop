import * as React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  classifyActivityStep,
  type GitEventMetadata,
  type ToolCallTimelineItem,
} from '@/entities/timeline';
import { GitTimelineItem } from '@/features/chat-timeline/GitTimelineItem';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';

function makeTool(
  id: string,
  toolName: string,
  input: Record<string, unknown>,
  status: 'running' | 'completed',
): ToolCallTimelineItem {
  const inputJson = JSON.stringify(input);
  const output = status === 'completed' ? 'ok' : '';
  const activity = classifyActivityStep(toolName, inputJson, output);
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-0150',
    toolCallId: id,
    toolName,
    inputJson,
    output,
    isError: false,
    status,
    timestampUnixMs: 1_700_000_000_000,
    activity,
  };
}

describe('BUG 0150 · Timeline 进行中操作改为双主题文字级绿色扫光（非整行 div 扫光）', () => {
  it('进行中搜索 / 读写 / 思考步骤仅在文字节点挂载绿色扫光，不在整行容器挂载 verdor-step-row-shimmer', () => {
    const runningSearch = makeTool(
      'tc-search',
      'web_search',
      { query: 'macOS CGEventPostToPid background click' },
      'running',
    );
    const completedSearch = makeTool(
      'tc-search-done',
      'web_search',
      { query: 'OpenAI Codex macOS computer use' },
      'completed',
    );
    const runningRead = makeTool(
      'tc-read',
      'read_file',
      { path: 'src/renderer/styles/globals.css' },
      'running',
    );

    const runningSearchHtml = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: runningSearch }}
        railMode="semantic"
        showConnector={false}
        enterDelayMs={0}
      />,
    );
    expect(runningSearchHtml).not.toContain('verdor-step-row-shimmer');
    expect(runningSearchHtml).toContain('data-step-running="true"');
    expect(runningSearchHtml).toContain('verdor-step-shimmer-group');
    expect(runningSearchHtml).toContain('verdor-step-text-shimmer');
    expect(runningSearchHtml).toContain('verdor-step-text-shimmer-muted');
    expect(runningSearchHtml).toContain('verdor-step-running-icon');

    const completedSearchHtml = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: completedSearch }}
        railMode="semantic"
        showConnector={false}
        enterDelayMs={0}
      />,
    );
    expect(completedSearchHtml).not.toContain('verdor-step-shimmer-group');
    expect(completedSearchHtml).not.toContain('verdor-step-text-shimmer');
    expect(completedSearchHtml).not.toContain('verdor-step-row-shimmer');
    expect(completedSearchHtml).toMatch(/group\/step-row[^"]*hover:bg-accent\/70/);

    const runningReadHtml = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: runningRead }}
        railMode="semantic"
        showConnector={false}
        enterDelayMs={0}
      />,
    );
    expect(runningReadHtml).not.toContain('verdor-step-row-shimmer');
    expect(runningReadHtml).toContain('verdor-step-shimmer-group');
    expect(runningReadHtml).toContain('verdor-step-text-shimmer');
    expect(runningReadHtml).toContain('verdor-step-text-shimmer-muted');
    // 读取行整行高亮落在外层 step-row（含 has-[[data-popup-open]] 悬停态保持），不再只高亮路径单段
    expect(runningReadHtml).toMatch(/group\/step-row[^"]*hover:bg-accent\/70[^"]*has-\[\[data-popup-open\]\]:bg-accent\/70/);
    expect(runningReadHtml.match(/hover:bg-accent\/70/g) ?? []).toHaveLength(1);

    const runningThinkingHtml = renderToStaticMarkup(
      <TimelineStep
        step={{
          kind: 'thinking',
          item: {
            id: 'th-1',
            kind: 'thinking',
            turnId: 'turn-0150',
            text: '正在分析源码结构…',
            timestampUnixMs: 1_700_000_000_000,
          },
          isActive: true,
        }}
        railMode="semantic"
        showConnector={false}
        enterDelayMs={0}
      />,
    );
    expect(runningThinkingHtml).not.toContain('verdor-step-row-shimmer');
    expect(runningThinkingHtml).toContain('verdor-step-shimmer-group');
    expect(runningThinkingHtml).toContain('verdor-step-text-shimmer');
    expect(runningThinkingHtml).toMatch(/group\/step-row[^"]*hover:bg-accent\/70/);
  });

  it('进行中 Git 操作（commit / push / switch_repo）仅对文字节点应用绿色扫光，不再扫过整行 div', () => {
    const commitEvent: GitEventMetadata = {
      kind: 'git_commit',
      commit: {
        hash: 'abc1234567890abcdef',
        summary: 'fix: 同步文字绿色扫光',
        shortHash: 'abc1234',
      },
    };
    const pushEvent: GitEventMetadata = {
      kind: 'git_push',
      push: {
        remote: 'origin',
        branch: 'master',
        commitCount: 1,
        commits: [],
      },
    };
    const switchEvent: GitEventMetadata = {
      kind: 'git_switch_repo',
      switchRepo: {
        fromRepo: 'VerdorDocument',
        toRepo: 'VerdorDesktop',
        toBranch: 'master',
      },
    };

    for (const gitEvent of [commitEvent, pushEvent, switchEvent]) {
      const item = makeTool(`tc-${gitEvent.kind}`, 'bash', { command: 'git status' }, 'running');
      const html = renderToStaticMarkup(
        <GitTimelineItem
          item={item}
          gitEvent={gitEvent}
          railMode="semantic"
          showConnector={false}
          enterDelayMs={0}
        />,
      );
      expect(html).not.toContain('verdor-step-row-shimmer');
      expect(html).toContain('data-step-running="true"');
      expect(html).toContain('verdor-step-shimmer-group');
      expect(html).toContain('verdor-step-text-shimmer');
    }
  });

  it('globals.css 与四套配色主题文件定义完整文字扫光令牌与 background-clip: text 顺序（无整行扫光残留）', () => {
    const globalsCss = readFileSync(
      resolve(process.cwd(), 'src/renderer/styles/globals.css'),
      'utf8',
    );
    const themeCssList = [
      'moon-grove-light.css',
      'moon-grove-dark.css',
      'qinqi-seal-light.css',
      'qinqi-seal-dark.css',
    ].map((file) => readFileSync(resolve(process.cwd(), 'src/renderer/styles/themes', file), 'utf8'));

    expect(globalsCss).not.toContain('.verdor-step-row-shimmer');
    expect(globalsCss).not.toContain('--step-row-shimmer');
    expect(globalsCss).toContain('.verdor-step-shimmer-group');
    expect(globalsCss).toContain('verdor-step-shimmer-group-sweep');
    expect(globalsCss).toContain('.verdor-step-text-shimmer');
    expect(globalsCss).toContain('.verdor-step-text-shimmer-muted');
    expect(globalsCss).toContain('verdor-text-shimmer-sweep');

    // 验证 -webkit-background-clip 位于标准 background-clip 之前，防止 LightningCSS 吞掉标准属性
    const shimmerRuleMatch = /\.verdor-step-text-shimmer,\s*\.verdor-step-text-shimmer-muted\s*\{([^}]+)\}/.exec(
      globalsCss,
    );
    expect(shimmerRuleMatch).not.toBeNull();
    const ruleBody = shimmerRuleMatch![1];
    const webkitClipIdx = ruleBody.indexOf('-webkit-background-clip: text');
    const stdClipIdx = ruleBody.search(/(?<!-webkit-)background-clip:\s*text/);
    expect(stdClipIdx).toBeGreaterThan(-1);
    expect(webkitClipIdx).toBeLessThan(stdClipIdx);

    for (const token of [
      '--step-text-shimmer-base:',
      '--step-text-shimmer-gradient:',
      '--step-text-shimmer-muted-base:',
      '--step-text-shimmer-muted-gradient:',
      '--step-shimmer-peak:',
      '--step-shimmer-muted-peak:',
      '--step-shimmer-mask:',
    ]) {
      for (const themeCss of themeCssList) {
        expect(themeCss).toContain(token);
      }
    }
  });
});
