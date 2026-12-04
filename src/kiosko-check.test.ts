// Every widget paints with its demo data at several sizes, in every theme and
// language, without throwing, and answers taps. `kiosko plugins check` shows
// the rest (spills, slow paints, conventions).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPlugin, checkTaps } from '@kiosko/sdk/testing';
import plugin from './index.ts';

test('every widget paints with its demo data, at every size, theme and language, without throwing', () => {
  assert.deepEqual(checkPlugin(plugin).filter((i) => /threw|outside|nothing/.test(i.problem)), []);
});

test('taps are answered without throwing', async () => {
  assert.deepEqual(await checkTaps(plugin), []);
});
