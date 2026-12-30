import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kit } from './kit.ts';

test('H1 どの画面も標準の宣言から始まる。会話に足す新着には付けない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), out = new k.Person('out@example.test'), DOC = '<!DOCTYPE html>'; await b.req(`/talk/${id}`, { body: 'こんにちは' });
  for (const r of [await out.req('/'), await out.req('/login'), await out.req('/terms'), await a.req('/search'), await a.req(`/talk/${id}`), await a.req('/nothing'), await k.adm('/admin'), await k.adm('/admin/age')]) { assert.ok(r.text.startsWith(DOC)); assert.equal(r.text.split(DOC).length, 2); }
  const more = await a.req(`/talk/${id}/new`); assert.match(more.text, /こんにちは/); assert.ok(!more.text.includes(DOC));
});
