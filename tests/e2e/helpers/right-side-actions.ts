import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { waitFor, type CdpPageClient } from './cdp-electron';

export function waitInPage(page: CdpPageClient, expression: string, label: string) {
  return waitFor(() => page.evalJs<boolean>('return Boolean(' + expression + ');'), 10_000, 80, label)
    .catch(async (error: Error) => {
      const screen = await page.evalJs<string>('return document.body.innerText.slice(-600);');
      const diagnostics = page.consoleEntries.filter(({ type }) => type === 'error' || type === 'warning').slice(-4);
      throw new Error(error.message + '\n' + screen + '\n' + JSON.stringify(diagnostics));
    });
}

export function click(page: CdpPageClient, selector: string) {
  return page.evalJs('const target = document.querySelector(' + JSON.stringify(selector) +
    '); if (!target) throw new Error("Missing " + ' + JSON.stringify(selector) + '); target.click();');
}

export async function openPalette(page: CdpPageClient) {
  if (await page.evalJs('return Boolean(document.querySelector(\'[data-slot="command-palette"]\'));')) return;
  await page.evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: /Mac/i.test(navigator.platform), ctrlKey: !/Mac/i.test(navigator.platform), bubbles: true }));");
  await waitInPage(page, 'document.querySelector(\'[data-slot="command-palette"]\')', '命令面板');
}

export async function chooseCommand(page: CdpPageClient, label: string) {
  await openPalette(page);
  await page.evalJs(
    "const item = [...document.querySelectorAll('[cmdk-item]')].find((entry) => entry.textContent.trim().startsWith(" +
    JSON.stringify(label) + ")); if (!item) throw new Error('Missing command: ' + " + JSON.stringify(label) + "); item.click();",
  );
}

export async function submitBrowserUrl(page: CdpPageClient, url: string) {
  const selector = 'input[data-slot="right-browser-url-input"]';
  await waitInPage(page, `document.querySelector('${selector}')`, '浏览器地址输入框挂载');
  await page.evalJs(
    `const input = document.querySelector('${selector}');` +
    `if (!input) throw new Error('Missing right-browser-url-input');` +
    `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(url)});` +
    `input.dispatchEvent(new Event('input', { bubbles: true }));` +
    `input.form.requestSubmit();`,
  );
}

export async function startBrowserFixture() {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><title>Wave 3 Preview</title><h1>Wave 3 Preview</h1>');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/preview';
  return { url, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
