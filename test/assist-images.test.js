// The character assist takes several pictures: capped lists, and what the model is sent.
import fs from 'node:fs';
import { loadSlice, makeRunner } from './harness.js';
const { eq, ok, done } = makeRunner();
const M = loadSlice('/* ASSIST-IMAGES-START */', '/* ASSIST-IMAGES-END */');
const { assistImagesAdd, assistUserContent, assistTurnsForAI, assistImageList } = M;
const img = n => `data:image/png;base64,AAA${n}`;

eq('bad entries are filtered', assistImageList([img(1), 'http://x', 5, null]), [img(1)]);
eq('add respects the cap', assistImagesAdd([img(1), img(2), img(3)], [img(4), img(5)], 4), { list: [img(1), img(2), img(3), img(4)], added: 1, dropped: 1 });
eq('duplicates are not added', assistImagesAdd([img(1)], [img(1), img(2)]).list, [img(1), img(2)]);
eq('no images keeps a plain string', assistUserContent('hi', []), 'hi');
const c = assistUserContent('hi', [img(1), img(2)]);
eq('images become blocks before the text', c.map(b => b.type), ['image', 'image', 'text']);
eq('block carries media type and data', c[0].source, { type: 'base64', media_type: 'image/png', data: 'AAA1' });
eq('image-only message still has text', assistUserContent('', [img(1)])[1].text, '(see the attached image)');

const turns = assistTurnsForAI([
  { role: 'user', content: 'old', images: [img(1), img(2)] },
  { role: 'assistant', content: 'ok' },
  { role: 'user', content: 'new', images: [img(3)] },
], 2);
eq('newest pictures win the budget', [Array.isArray(turns[0].content) ? turns[0].content.filter(b => b.type === 'image').length : 0, turns[2].content.filter(b => b.type === 'image').length], [1, 1]);
ok('dropped pictures leave a note', /1 earlier image not resent/.test(turns[0].content.find(b => b.type === 'text').text));
eq('plain turns pass through', turns[1], { role: 'assistant', content: 'ok' });

const modals = fs.readFileSync(new URL('../src/hmm-modals.jsx', import.meta.url), 'utf8');
const utils = fs.readFileSync(new URL('../src/hmm-utils.jsx', import.meta.url), 'utf8');
ok('callAI forwards every image block', /const imgs = m\.content\.filter\(c => c\.type === 'image'/.test(utils));
ok('quick generate takes several files', /type="file" accept="image\/\*" multiple/.test(modals) && /loadRefFiles/.test(modals));
ok('chat sends images through the turn builder', /assistTurnsForAI\(base\)/.test(modals));
done();
