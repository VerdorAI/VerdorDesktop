import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AdaptiveMarkdownTable,
  VerdorMarkdown,
  estimateStackedHeaderWidthEm,
  estimateStackedWrappedLines,
  solveStackedLabelWidth,
} from '@/components/markdown';
import { installMiniDomWithRaf, type MiniEl } from './helpers/mini-dom-harness';

const MARKDOWN_CSS_PATH = resolve(process.cwd(), 'src/renderer/styles/markdown.css');

const SCREENSHOT_HEADERS = [
  '维度',
  '方案 A：二维排版代价最优化 + 容器自适应（推荐）',
  '方案 B：标题自然宽贴合 + CSS Container Query 封顶',
] as const;

const SCREENSHOT_ROWS = [
  [
    '核心算法',
    '同时分析全部列标题宽度 + 全部单元格正文长度 + 实时容器宽度，在各标题「1 行 / 2 行」临界断点中求解总代价最小的竖线位置 L*',
    '仅按标题估算宽算出理想值 idealEm，用 CSS clamp(min, idealEm, maxCqi) 自动随容器宽度封顶',
  ],
  [
    '如何解决你的痛点',
    '目标函数直接最小化整表总行高并重点惩罚「左侧换行撑出的右侧空白行」max(0, labelLines - bodyLines)，同时惩罚无意义的左侧死空白',
    '短标题自动收窄、中长标题在上限内自动拉宽不折行；不看右侧逐格行数分布',
  ],
  [
    '极端离群长标题处理',
    '5 列里若仅 1 列标题长达 30 字且右侧全是长段，不会盲目把左栏拉满压碎右侧，自动选出总行数最少的折中位',
    '会直接顶到最大比例上限，可能让其余短标题留白偏大、压窄右侧长文',
  ],
] as const;

describe('AdaptiveMarkdownTable · 长文分块标题列二维自适应算法与容器响应', () => {
  it('宽屏与标准中廊下针对长标题对比表弹性右移竖线，彻底消除左侧反复换行与右侧大空白', () => {
    // 复现用户 1050px（70em）宽屏场景：两条长标题均能完整单行展开，右侧零浪费空行
    const wide = solveStackedLabelWidth({
      headers: SCREENSHOT_HEADERS,
      rows: SCREENSHOT_ROWS,
      containerWidthEm: 70,
    });
    expect(wide.labelColEm).toBeGreaterThan(24);
    expect(wide.labelColEm).toBeLessThanOrEqual(wide.maxLabelColEm);
    expect(wide.estimatedWastedRightLines).toBe(0);

    const wideLabelTextEm = wide.labelColEm - (wide.indexSlotEm + wide.labelPadRightEm + 0.08);
    for (const header of SCREENSHOT_HEADERS) {
      expect(estimateStackedWrappedLines(header, wideLabelTextEm, true)).toBe(1);
    }

    // 对比旧固定 10.5rem 方案（折成 3~4 行，每条记录浪费 ~4.7 行右侧空洞），新算法高度大幅收敛
    expect(wide.estimatedLinesPerRecord).toBeLessThan(5);

    // 740px（49.3em）标准中廊下，弹性双栏自动扩展至合理区间并压低右侧浪费空行
    const standard = solveStackedLabelWidth({
      headers: SCREENSHOT_HEADERS,
      rows: SCREENSHOT_ROWS,
      containerWidthEm: 49.3,
    });
    expect(standard.labelColEm).toBeGreaterThan(13);
    expect(standard.labelColEm).toBeLessThanOrEqual(49.3 * 0.48 + 0.05);
    expect(standard.estimatedWastedRightLines).toBeLessThan(1);
  });

  it('同组长标题在右侧全为超长段落时自动权衡总行数，不会盲目拉满左栏压碎右侧正文', () => {
    const heavyBody =
      '当上游多智能体并发输出架构演进方案、跨端协议约束、数据库迁移步骤、降级回退路径以及实机验证清单时，右侧单元格包含大量连续中文长句与技术标识，若盲目压缩右侧可用行宽会导致每个单元格都额外折出多行，反而使整张表格的纵向阅读总高度显著增加。' +
      '同时在多端同步校验阶段还需要逐一核对协议版本号、错误码映射、边界回退与无头测试基线，确保任意单点异常都不会扩散影响主会话。';
    const heavyRows = Array.from({ length: 4 }, () => [
      heavyBody,
      heavyBody,
      heavyBody,
    ]);

    // 同一组长标题在 62em（930px）容器下：右侧为正常对比短文时展开至单行，右侧全为超长段时自动收缩保正文
    const normalRight = solveStackedLabelWidth({
      headers: SCREENSHOT_HEADERS,
      rows: SCREENSHOT_ROWS,
      containerWidthEm: 62,
    });
    const heavyRight = solveStackedLabelWidth({
      headers: SCREENSHOT_HEADERS,
      rows: heavyRows,
      containerWidthEm: 62,
    });

    expect(normalRight.labelColEm).toBeGreaterThan(24);
    expect(heavyRight.labelColEm).toBeLessThan(normalRight.labelColEm - 4);
    expect(heavyRight.labelColEm).toBeLessThan(20);
  });

  it('短标题表格自动收紧左栏（显著窄于旧固定 10.5rem），把空间还给右侧长正文', () => {
    const result = solveStackedLabelWidth({
      headers: ['场景', '说明', '状态'],
      rows: [
        [
          '对话主区长文本',
          '当右侧内容是长达上百字的技术说明而列标题仅有两三个汉字时，左栏不应再白占 10.5rem，而应紧贴标题与序槽收紧。',
          '已启用',
        ],
      ],
      containerWidthEm: 49.3,
    });

    expect(result.labelColEm).toBeLessThanOrEqual(7.2);
    expect(result.labelColEm).toBeGreaterThanOrEqual(result.minLabelColEm);
    expect(result.estimatedWastedRightLines).toBe(0);
  });

  it('单列离群超长标题搭配其余短标题与长正文时，避免顶死上限造成其余行大面积左侧空洞', () => {
    const outlierHeaders = [
      '阶段',
      '目标',
      '输入',
      '输出',
      '当多节点网络分区且租约过期发生脑裂时的最终一致性降级补偿与人工接管详细说明',
    ];
    const longParagraph =
      '系统在检测到租约失联并连续三次心跳超时后自动进入只读保护模式，冻结外部写入并向控制面推送可恢复诊断快照，确保状态机单调推进不出现双主分叉。';
    const outlierRows = Array.from({ length: 3 }, () => [
      longParagraph,
      longParagraph,
      longParagraph,
      longParagraph,
      longParagraph,
    ]);

    const result = solveStackedLabelWidth({
      headers: outlierHeaders,
      rows: outlierRows,
      containerWidthEm: 49.3,
    });

    expect(estimateStackedHeaderWidthEm(outlierHeaders[4]!)).toBeGreaterThan(30);
    // 绝不无脑拉满到 48% 上限（23.66em），而是落在更省总行高的均衡位
    expect(result.labelColEm).toBeLessThan(result.maxLabelColEm - 2);
  });

  it('窄容器严格守住 44% 保护比例并收紧内边距，百行以上大表自动拓宽三位序槽', () => {
    const narrow = solveStackedLabelWidth({
      headers: SCREENSHOT_HEADERS,
      rows: SCREENSHOT_ROWS,
      containerWidthEm: 26.7, // ~400px 浮卡或窄侧栏
    });
    expect(narrow.labelColEm).toBeLessThanOrEqual(26.7 * 0.44 + 0.05);
    expect(narrow.indexSlotEm).toBe(1.85);
    expect(narrow.labelPadRightEm).toBe(0.7);
    expect(narrow.bodyPadStartEm).toBe(0.95);

    const largeRows = Array.from({ length: 105 }, (_, i) => [
      `条目 ${i + 1}`,
      '这是一段用于验证超过一百条记录时三位等宽序槽是否自动拓宽避免遮挡列标题首字的长文本内容。',
    ]);
    const largeTable = solveStackedLabelWidth({
      headers: ['条目名称', '详细说明'],
      rows: largeRows,
      containerWidthEm: 55,
    });
    expect(largeTable.indexSlotEm).toBe(2.55);
  });

  it('流式增量场景下通过滞回阈值防抖：微小波动维持原竖线，显著更优则平滑切换', () => {
    const stableRows = [
      ['条目 1', '这是一段长度适中的说明正文，供检验流式逐字输出期间竖线不发生抖动。', '完成'],
    ];
    const headers = ['条目名称', '核心策略与边界条件说明', '状态'];

    const initial = solveStackedLabelWidth({
      headers,
      rows: stableRows,
      containerWidthEm: 49.3,
    });

    // 仅追加半句不影响整体档位的流式增量时，保持上一帧竖线宽不跳动
    const minorStep = solveStackedLabelWidth({
      headers,
      rows: [...stableRows, ['条目 2', '追加的一小段说明文字。', '进行中']],
      containerWidthEm: 49.3,
      previousLabelColEm: initial.labelColEm,
    });
    expect(minorStep.labelColEm).toBe(initial.labelColEm);

    // 若上一次竖线明显过窄（如旧硬编码 10.5em 导致长标题反复折行），改善远超 8% 门槛时立即切到最优位
    const significantImprove = solveStackedLabelWidth({
      headers: SCREENSHOT_HEADERS,
      rows: SCREENSHOT_ROWS,
      containerWidthEm: 70,
      previousLabelColEm: 10.5,
    });
    expect(significantImprove.labelColEm).toBeGreaterThan(24);
  });

  it('SSR 静态渲染输出容器查询 clamp 兜底变量，挂载后按真实容器宽度与 ResizeObserver 动态响应', () => {
    const md = [
      `| ${SCREENSHOT_HEADERS.join(' | ')} |`,
      '| :--- | :--- | :--- |',
      ...SCREENSHOT_ROWS.map((r) => `| ${r.join(' | ')} |`),
    ].join('\n');

    // 1. SSR 静态渲染：stacked 卡片带 clamp(...cqi) 兜底，compact 短表不注入 stacked 变量
    const stackedHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, { profile: 'chat-prose', content: md }),
    );
    expect(stackedHtml).toContain('data-table-mode="stacked"');
    expect(stackedHtml).toContain('--verdor-table-label-col:clamp(');
    expect(stackedHtml).toContain('cqi)');

    const compactHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: '| 项 | 值 |\n| :--- | :--- |\n| 端口 | 50051 |',
      }),
    );
    expect(compactHtml).toContain('data-table-mode="compact"');
    expect(compactHtml).not.toContain('--verdor-table-label-col');

    // 2. 轻量真实 DOM 挂载 + ResizeObserver 动态宽窄切换
    const dom = installMiniDomWithRaf();
    const observers: Array<{ cb: ResizeObserverCallback; targets: Element[] }> = [];
    const g = globalThis as Record<string, unknown>;
    g.ResizeObserver = class MockResizeObserver {
      private readonly rec: { cb: ResizeObserverCallback; targets: Element[] };
      constructor(cb: ResizeObserverCallback) {
        this.rec = { cb, targets: [] };
        observers.push(this.rec);
      }
      observe(target: Element): void {
        this.rec.targets.push(target);
      }
      unobserve(): void {}
      disconnect(): void {
        this.rec.targets = [];
      }
    };
    const origGetComputedStyle = (g.window as { getComputedStyle: unknown }).getComputedStyle;
    (g.window as { getComputedStyle: unknown }).getComputedStyle = () => ({
      fontSize: '15px',
      fontFamily: 'Inter, sans-serif',
      getPropertyValue: () => '',
    });

    let root: Root | null = null;
    try {
      root = createRoot(dom.container);
      act(() => {
        root?.render(
          <AdaptiveMarkdownTable>
            <thead>
              <tr>
                {SCREENSHOT_HEADERS.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {SCREENSHOT_ROWS.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </AdaptiveMarkdownTable>,
        );
      });

      const card = (dom.container as unknown as MiniEl).querySelector(
        '[data-slot="markdown-table-card"]',
      );
      expect(card).not.toBeNull();
      expect(observers.length).toBeGreaterThan(0);

      // 模拟展开到 1050px 宽屏（70em）并触发 ResizeObserver
      card!.clientWidth = 1050;
      act(() => {
        for (const inst of observers) {
          inst.cb([], {} as ResizeObserver);
        }
        dom.flushRafFrames(2);
      });

      const wideColVar = card!.style.getPropertyValue('--verdor-table-label-col');
      expect(wideColVar).toMatch(/^\d+(\.\d+)?em$/);
      expect(Number.parseFloat(wideColVar)).toBeGreaterThan(24);
      expect(card!.style.getPropertyValue('--verdor-table-index-pad')).toBe('2em');

      // 模拟拖拽窄侧栏至 405px（27em）并触发 ResizeObserver
      card!.clientWidth = 405;
      act(() => {
        for (const inst of observers) {
          inst.cb([], {} as ResizeObserver);
        }
        dom.flushRafFrames(2);
      });

      const narrowColVar = card!.style.getPropertyValue('--verdor-table-label-col');
      expect(narrowColVar).toMatch(/^\d+(\.\d+)?em$/);
      expect(Number.parseFloat(narrowColVar)).toBeLessThan(12.5);
      expect(card!.style.getPropertyValue('--verdor-table-index-pad')).toBe('1.85em');
    } finally {
      if (root) {
        act(() => {
          root?.unmount();
        });
      }
      (g.window as { getComputedStyle: unknown }).getComputedStyle = origGetComputedStyle;
      dom.restore();
    }
  });

  it('markdown.css 使用具名容器查询与自适应 CSS 变量驱动竖线，不再硬编码 10.5rem 与视口断点', () => {
    const css = readFileSync(MARKDOWN_CSS_PATH, 'utf8');
    expect(css).toContain('container: verdor-stacked-table / inline-size;');
    expect(css).toContain('var(--verdor-table-label-col,');
    expect(css).toContain('@container verdor-stacked-table (max-width: 36em)');
    expect(css).toContain('calc(var(--verdor-table-index-pad, 2em) / 0.88)');
    expect(css).not.toMatch(/grid-template-columns:\s*10\.5rem\s+minmax\(0,\s*1fr\)/);
    expect(css).not.toMatch(/@media\s*\(max-width:\s*640px\)[\s\S]*?data-table-mode="stacked"/);
  });
});
