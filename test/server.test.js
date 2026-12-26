import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'test', version: '1' });
before(async () => {
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['--import', './fixtures/api.js', 'build/index.js'],
  }));
  const { tools } = await client.listTools();
  assert.ok(tools.some(tool => tool.name === 'gwas_data'));
});
after(() => client.close());

async function call(method, args) {
  const result = await client.callTool({ name: 'gwas_data', arguments: { method, ...args } });
  const text = result.content[0].text;
  if (result.isError) throw new Error(text);
  return JSON.parse(text);
}

test('uses v2 filters and preserves public result keys and paging', async () => {
  const result = await call('search_associations', { query: 'example', page: 1 });
  assert.equal(result.page, 1);
  assert.equal(result.associations[0].pvalue, '2e-7');
  assert.equal((await call('get_study', { study_id: 'example' })).diseaseTrait, 'Demo');
  await assert.rejects(call('search_associations', { query: 'broken' }), /Invalid GWAS/);
});

test('reports incomplete per-variant pages and rejects reversed intervals', async () => {
  const request = { chromosome: '1', start: 1, end: 10 };
  const result = await call('get_region_associations', request);
  assert.deepEqual(result.truncatedVariants, ['rs1']);
  assert.equal(result.returned, 1);
  await assert.rejects(call('get_region_associations', { ...request, start: 11 }), /ascending/);
});

test('allows an empty page past the end without losing the total', async () => {
  const page = await call('search_associations', { query: 'example', page: 5 });
  assert.deepEqual(page.associations, []);
  assert.equal(page.total, 21);
});

test('rejects an incomplete first page', async () => {
  await assert.rejects(call('search_associations', { query: 'incomplete' }), /Incomplete GWAS/i);
});
