import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { documentLinks } from '../shared/links';
import { columnLabel, limits, listFiles, readPreview } from '../shared/contracts';
import { readDocument, discoverFiles } from '../server/files';
import { previewFile, stopReaders } from '../server/preview';
import { parseDocument } from '../server/reader';
import { checkZip } from '../server/zip';
import { wordFixture, workbookFixture, writeFixtures } from './fixtures';
import contribute from '../index.server';
import { checkCurrentTurn } from './current-turn';
import type { PluginServerContext, PluginLifecycleEvents } from '@getpaseo/plugin/server';
import type { PaseoApi } from '@getpaseo/client';

const first = { sheet: 0, rowStart: 0, columnStart: 0 };
test('Word reader preserves text emphasis and table data', async () => {
  const preview = await parseDocument(await wordFixture(), 'Reading.docx', first);
  assert.equal(preview.kind, 'document');
  if (preview.kind !== 'document') return;
  assert(preview.blocks.some(block => block.kind === 'paragraph' && block.runs.some(run => run.bold && run.text === 'Read only.')));
  assert(preview.blocks.some(block => block.kind === 'paragraph' && block.runs.some(run => run.italic)));
  assert(preview.blocks.some(block => block.kind === 'table' && block.rows[1]?.[1]?.[0]?.text === '24'));
});
for (const format of ['xlsx', 'biff8'] as const) test(`reads ${format} saved values, visible sheets and paged ranges`, async () => {
  const bytes = workbookFixture(format);
  const name = format === 'xlsx' ? 'test.xlsx' : 'test.xls';
  const preview = await parseDocument(bytes, name, first);
  assert.equal(preview.kind, 'workbook');
  if (preview.kind !== 'workbook') return;
  assert.deepEqual(preview.sheets, ['Inventory', 'Summary']);
  assert.equal(preview.rows.length, 100);
  assert.equal(preview.rows[1]?.[0], 'Sample item 1');
  assert.equal(preview.rows[1]?.[3], '2.50');
  const page = await parseDocument(bytes, name, { ...first, rowStart: 100 });
  assert(page.kind === 'workbook' && page.rows[0]?.[0] === 'Sample item 100');
  const columns = await parseDocument(bytes, name, { ...first, columnStart: 20 });
  assert(columns.kind === 'workbook' && columns.rows[0]?.[0] === 'Far column');
  const second = await parseDocument(bytes, name, { ...first, sheet: 1 });
  assert(second.kind === 'workbook' && second.rows[1]?.[0] === 'Saved values only');
});
test('file references handle spaces, encoded paths and line suffixes without remote links', () => {
  assert.deepEqual(documentLinks('[Word](</reports/Annual review.docx>) [Excel](report%20one.xlsx:12) `other.xls` [remote](https://example.com/leak.xlsx) [again](other.xls)'), ['/reports/Annual review.docx', 'report one.xlsx', 'other.xls']);
  assert.deepEqual(documentLinks('[remote](file://server/a.xlsx) [local](file:///tmp/a.docx) `javascript:bad.xlsx`'), ['/tmp/a.docx']);
  assert.equal(columnLabel(0), 'A'); assert.equal(columnLabel(26), 'AA'); assert.equal(columnLabel(255), 'IV');
});
test('workspace access blocks traversal, secrets, symlink escapes and oversized files', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'office-access-'));
  try {
    const root = path.join(base, 'workspace'); await mkdir(root);
    await writeFixtures(root);
    await writeFile(path.join(base, 'outside.docx'), await wordFixture());
    await symlink(path.join(base, 'outside.docx'), path.join(root, 'escape.docx'));
    await mkdir(path.join(root, '.secrets')); await writeFile(path.join(root, '.secrets', 'private.docx'), await wordFixture());
    await assert.rejects(readDocument(root, '../outside.docx'), /inside this workspace/);
    await assert.rejects(readDocument(root, 'escape.docx'), /outside this workspace/);
    await assert.rejects(readDocument(root, '.secrets/private.docx'), /inside this workspace/);
    await assert.rejects(readDocument(root, '/etc/passwd'), /Choose a .docx/);
    await assert.rejects(readDocument(root, 'https://example.com/a.docx'));
    await writeFile(path.join(root, 'large.xlsx'), Buffer.alloc(10 * 1024 * 1024 + 1));
    await assert.rejects(readDocument(root, 'large.xlsx'), /10 MB/);
    const list = await discoverFiles(root);
    assert(list.paths.includes('Reading sample.docx'));
    assert(!list.paths.some(value => value.includes('escape') || value.includes('private')));
  } finally { await rm(base, { recursive: true, force: true }); }
});
test('worker opens actual files and leaves source bytes unchanged', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-worker-'));
  try {
    await writeFixtures(root);
    const original = await readFile(path.join(root, 'Reading sample.docx'));
    const result = await previewFile(root, 'Reading sample.docx', first);
    assert.equal(result.kind, 'document');
    assert.deepEqual(await readFile(path.join(root, 'Reading sample.docx')), original);
    await assert.rejects(previewFile(root, 'Broken.docx', first), /damaged|encrypted/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('rejects expanded ZIP bombs and corrupt Office containers', async () => {
  const zip = new JSZip(); zip.file('huge.xml', Buffer.alloc(21 * 1024 * 1024));
  await assert.rejects(checkZip(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })), /expanded preview limit/);
  await assert.rejects(parseDocument(Buffer.from('PKbroken'), 'bad.docx', first));
  await assert.rejects(parseDocument(Buffer.from('text'), 'bad.xls', first), /binary Excel/);
});
test('large dimensions are bounded and formulas without saved values stay blank', async () => {
  const workbook = XLSX.utils.book_new();
  const sheet: XLSX.WorkSheet = { A1: { t: 'n', f: '1+2' }, B1: { t: 's', v: '=CMD()' }, '!ref': 'A1:B1' };
  XLSX.utils.book_append_sheet(workbook, sheet, 'Sheet');
  const zip = await JSZip.loadAsync(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer);
  const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  zip.file('xl/worksheets/sheet1.xml', xml.replace('<dimension ref="A1:B1"/>', '<dimension ref="A1:XFD1048576"/>'));
  const data = await zip.generateAsync({ type: 'nodebuffer' });
  const preview = await parseDocument(data, 'range.xlsx', first);
  assert(preview.kind === 'workbook');
  assert.equal(preview.totalRows, 10000); assert.equal(preview.totalColumns, 256);
  assert.equal(preview.rows[0]?.[0], ''); assert.equal(preview.rows[0]?.[1], '=CMD()');
  assert(preview.warnings.some(warning => warning.includes('10,000')));
});
test('completed turns append preview cards without replacing chat and resolve nested agent paths', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-hook-'));
  try {
    await writeFixtures(root);
    await mkdir(path.join(root, 'nested'));
    let hook: (event: PluginLifecycleEvents['agent.turn_ended'], context: { paseo: PaseoApi; signal: AbortSignal }) => void | Promise<void>;
    const appended: { data: { paths: string[] } }[] = [];
    const fakeServer = { handle() {}, on(_event: string, handler: typeof hook) { hook = handler; return () => {}; } } as unknown as PluginServerContext;
    const paseo = {
      workspaces: { ref: () => ({ refresh: async () => ({ workspaceDirectory: root }) }) },
      agents: { ref: () => ({ timeline: { append: async (item: typeof appended[number]) => { appended.push(item); } } }) },
    } as unknown as PaseoApi;
    const cleanup = contribute(fakeServer);
    const event: PluginLifecycleEvents['agent.turn_ended'] = {
      agent: { id: 'test', workspaceId: 'workspace', parentAgentId: null, provider: 'test', cwd: path.join(root, 'nested'), title: null },
      turnId: 'turn', outcome: { kind: 'completed' },
      timeline: [{ type: 'assistant_message', text: '[Read](<../Reading sample.docx>) [Missing](missing.xlsx)' }],
    };
    const before = JSON.stringify(event.timeline);
    await hook!(event, { paseo, signal: new AbortController().signal });
    assert.equal(JSON.stringify(event.timeline), before);
    assert.deepEqual(appended[0]?.data.paths, [path.join(root, 'Reading sample.docx')]);
    await hook!({ ...event, outcome: { kind: 'canceled', reason: 'test' } }, { paseo, signal: new AbortController().signal });
    assert.equal(appended.length, 1);
    await cleanup();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('file and parser failures keep host paths and internal details out of previews', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-errors-'));
  try {
    await assert.rejects(previewFile(root, 'missing.docx', first), /^Error: This file is unavailable/);
    const empty = await new JSZip().generateAsync({ type: 'nodebuffer' });
    await writeFile(path.join(root, 'empty.docx'), empty);
    await assert.rejects(previewFile(root, 'empty.docx', first), /^Error: The document could not be read/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('preview slots cover pending reads, cancellation and retries', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-slots-'));
  try {
    await writeFile(path.join(root, 'sample.docx'), await wordFixture());
    const read = () => previewFile(root, 'sample.docx', first);
    const pending = Promise.allSettled([read(), read(), previewFile(root, 'missing.docx', first)]);
    stopReaders();
    const results = await pending;
    assert.deepEqual(results.map(r => r.status === 'rejected' ? r.reason.message : 'opened'), [
      'The document reader stopped. Please try again.',
      'The document reader stopped. Please try again.',
      'Two previews are opening. Please try again in a moment.',
    ]);
    const pair = await Promise.all([read(), read()]);
    assert(pair.every(result => result.kind === 'document'));
    assert.equal((await read()).kind, 'document');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a single long Word run reports truncation at the text limit', async () => {
  const zip = await JSZip.loadAsync(await wordFixture());
  const xml = await zip.file('word/document.xml')!.async('string');
  for (const extra of [0, 1]) {
    const text = 'a'.repeat(limits.text + extra);
    zip.file('word/document.xml', xml.replace(/<w:body>[\s\S]*<\/w:body>/, `<w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body>`));
    const result = await parseDocument(await zip.generateAsync({ type: 'nodebuffer' }), 'long.docx', first);
    assert(result.kind === 'document');
    const block = result.blocks[0];
    assert(block?.kind === 'paragraph');
    assert.equal(block.runs[0]?.text.length, limits.text);
    assert.equal(result.warnings.some(w => w.includes('shortened')), extra > 0);
  }
});

test('discovery reports depth and file limits and skips directory links', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-list-'));
  try {
    const nested = path.join(root, 'a/b/c/d/e');
    await mkdir(path.join(nested, 'f'), { recursive: true });
    await writeFile(path.join(nested, 'visible.xlsx'), '');
    await writeFile(path.join(nested, 'f/deep.xlsx'), '');
    await symlink(nested, path.join(root, 'alias'), 'dir');
    assert.deepEqual(await discoverFiles(root), {
      paths: [path.relative(root, path.join(nested, 'visible.xlsx'))], truncated: true,
    });
    for (let i = 0; i < 201; i++) await writeFile(path.join(root, `${i}.xls`), '');
    const list = await discoverFiles(root);
    assert.equal(list.paths.length, 200);
    assert.equal(list.truncated, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('Excel displays saved date, rounded value and cached formula without recalculation', async () => {
  const workbook = XLSX.utils.book_new();
  const sheet: XLSX.WorkSheet = {
    A1: { t: 'n', v: 45292.5, z: 'yyyy-mm-dd hh:mm' },
    B1: { t: 'n', v: 12.346, z: '0.00' },
    C1: { t: 'n', v: 7, f: '1+1' },
    '!ref': 'A1:C1',
  };
  XLSX.utils.book_append_sheet(workbook, sheet, 'Saved');
  const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const result = await parseDocument(bytes, 'saved.xlsx', first);
  assert(result.kind === 'workbook');
  assert.deepEqual(result.rows[0], ['2024-01-01 12:00', '12.35', '7']);
});

test('RPC contracts enforce selection bounds and validate real list and preview results', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-contract-'));
  try {
    const input = { workspaceId: 'synthetic', path: 'report.xlsx' };
    const request = readPreview.input.parse(input);
    assert.deepEqual(request, { ...input, ...first });
    for (const invalid of [{ workspaceId: '' }, { path: '' }, { path: 'x'.repeat(4097) },
      { sheet: 100 }, { rowStart: -1 }, { rowStart: limits.rows }, { columnStart: limits.columns }, { sheet: 0.5 }]) {
      assert.equal(readPreview.input.safeParse({ ...input, ...invalid }).success, false);
    }
    await writeFile(path.join(root, input.path), workbookFixture());
    assert.deepEqual(listFiles.output.parse(await discoverFiles(root)), { paths: [input.path], truncated: false });
    const result = await previewFile(root, request.path, request);
    assert.equal(readPreview.output.parse(result).kind, 'workbook');
    assert.equal(readPreview.output.safeParse({ ...result, rows: [[false]] }).success, false);
    await assert.rejects(previewFile(root, input.path, { ...first, sheet: 2 }), /no longer available/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('Paseo 0.21.1 reads only the completed turn and appends one validated preview card', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-current-'));
  try {
    await writeFixtures(root);
    await mkdir(path.join(root, 'nested'));
    await checkCurrentTurn(contribute, root);
  } finally { await rm(root, { recursive: true, force: true }); }
});
