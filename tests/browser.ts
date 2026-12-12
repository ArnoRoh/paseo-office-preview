import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { previewFile } from '../server/preview';
import { discoverFiles } from '../server/files';
import { writeFixtures } from './fixtures';

type Harness = {
  clientBundle: string;
  card: unknown;
  invoke: (name: string, input: unknown) => Promise<unknown>;
};

export async function checkBrowser(compiled?: Harness) {
  await mkdir('output', { recursive: true });
  const root = path.resolve('output/fixtures');
  if (!compiled) await writeFixtures(root);
  const invoke = compiled?.invoke ?? (async (name: string, body: any) =>
    name.endsWith('.list') ? discoverFiles(root) : previewFile(root, body.path, body));
  const bundle = await build({
    entryPoints: [compiled ? 'tests/cli/client.jsx' : 'tests/ui-app.tsx'],
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', __DEV__: 'true' },
    banner: compiled ? { js: `const loadOffice = ${compiled.clientBundle}; const card = ${JSON.stringify(compiled.card)};` } : {},
    alias: compiled
      ? { 'react-native': 'react-native-web', react: './node_modules/react' }
      : { 'react-native': 'react-native-web', '@getpaseo/plugin/client': './tests/host-mock.tsx', '@getpaseo/plugin/client/react-native': './tests/host-mock.tsx' },
  });
  let browser;
  const errors: string[] = [];
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', error => { console.error(error.message); errors.push(error.message); });
    const url = 'http://office.test';
    await page.route('**/*', async route => {
      const request = route.request();
      const target = new URL(request.url());
      if (target.origin !== url) {
        errors.push('Unexpected request outside the test page');
        return route.abort();
      }
      if (target.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Office preview test</title><style>html,body,#root{height:100%;margin:0}#root{display:flex;flex-direction:column}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>' });
      if (target.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0]!.text });
      if (!target.pathname.startsWith('/rpc/')) return route.abort();
      try {
        const json = await invoke(target.pathname.slice(5), JSON.parse(request.postData()!));
        await route.fulfill({ json });
      } catch (error) {
        await route.fulfill({ status: 400, json: { error: error instanceof Error ? error.message : 'Preview failed' } });
      }
    });
    await page.goto(url);
    await page.getByRole('button', { name: 'Preview Reading sample.docx', exact: true }).click();
    await page.getByText('Quarterly reading sample', { exact: true }).waitFor();
    await page.screenshot({ path: 'output/desktop-word.png' });
    await page.getByRole('button', { name: 'Close preview' }).click();
    await page.getByRole('button', { name: 'Workbook sample.xlsx', exact: true }).click();
    await page.getByText('Sample item 1', { exact: true }).waitFor();
    await page.screenshot({ path: 'output/desktop-excel.png' });
    await page.getByRole('button', { name: 'Next rows', exact: true }).click();
    await page.getByText('Sample item 100', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Next columns', exact: true }).click();
    await page.getByRole('button', { name: 'Previous rows', exact: true }).click();
    await page.getByText('Far column', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Summary', exact: true }).click();
    await page.getByText('Saved values only', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Broken.docx', exact: true }).click();
    await page.getByRole('alert').waitFor();
    await page.getByRole('button', { name: 'Try again', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('textbox', { name: 'Document path' }).fill('../outside.xlsx');
    await page.getByRole('button', { name: 'Preview file', exact: true }).click();
    await page.getByText('Choose a file inside this workspace.', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${url}/?dark=1`);
    await page.getByRole('button', { name: 'Preview Reading sample.docx', exact: true }).click();
    await page.getByText('Quarterly reading sample', { exact: true }).waitFor();
    await page.screenshot({ path: 'output/mobile-word-dark.png' });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Legacy workbook.xls', exact: true }).click();
    await page.getByText('Sample item 1', { exact: true }).waitFor();
    await page.screenshot({ path: 'output/mobile-excel-dark.png' });
    assert.deepEqual(errors, []);
    await writeFile('output/browser-results.json', JSON.stringify({ passed: true, cases: ['Word popup', 'Excel values', 'row pagination', 'column pagination', 'sheet selection', 'corrupt file', 'path traversal', 'compact dark Word', 'compact dark legacy XLS'], note: 'Real plugin components with a Paseo host UI test adapter; native device and live Paseo acceptance remain separate.' }, null, 2));
    console.log('9 browser checks passed; screenshots saved in output/.');
  } finally { await browser?.close(); }
}

if (import.meta.url === pathToFileURL(process.argv[1]!).href) await checkBrowser();
