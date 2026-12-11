// «Вопросы для встречи» (11.12.2026): PDF на белом и чёрном фоне — только фасилитаторам, скачиванием, нужный файл.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-facq-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');

let server; let base;
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
const demo = async (as) => (await fetch(base + '/api/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ as }) })).headers.get('set-cookie').split(';')[0];
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

test('вопросы для встречи: без входа и участнику — нет, фасилитатору — нужный PDF', async () => {
  assert.equal((await fetch(base + '/guide/questions-white.pdf')).status, 401);
  const guest = await demo('guest');
  assert.equal((await fetch(base + '/guide/questions-black.pdf', { headers: { Cookie: guest } })).status, 403);
  const fac = await demo('facilitator');
  for (const bg of ['white', 'black']) {
    const r = await fetch(base + `/guide/questions-${bg}.pdf`, { headers: { Cookie: fac } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /application\/pdf/);
    assert.match(r.headers.get('content-disposition'), /^attachment; filename="Dialogue_Flow_Questions_/);
    assert.equal(sha(Buffer.from(await r.arrayBuffer())), sha(fs.readFileSync(path.join(__dirname, '..', 'server', 'data', `questions-${bg}.pdf`))));
  }
});
