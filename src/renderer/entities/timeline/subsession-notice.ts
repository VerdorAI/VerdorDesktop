/**
 * `[Renderer]` 守护进程子会话完成系统通知头解析辅助模块（`design/0020`、`design/0044`）。
 */

/** 仅匹配守护进程的成功通知头，不从标题或多行结果正文中猜测子会话。 */
export function completedSubSessionId(message: string): string | undefined {
  // Go %q 转义的引号、反斜杠以及标题里的伪状态都属于标题。兼容旧版无引号标题。
  const header = /^(?:\[info\] *)?SubSession (?:"(?:[^"\\\r\n]|\\.)*"|[^"()\r\n]+) \(([\w.:-]+)\) completed(?::|$)/;
  return header.exec(message.trim())?.[1];
}
