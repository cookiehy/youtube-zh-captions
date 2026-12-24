// Offline tests: node test/run.mjs
import fs from 'node:fs'; import assert from 'node:assert/strict'; import { runScript as run } from './sandbox.mjs';
const dir = new URL('.', import.meta.url);
const req = q => ({ url: 'https://www.youtube.com/api/timedtext?v=x&lang=en' + q, headers: { 'User-Agent': 'yt', Host: 'www.youtube.com' } });
const J = o => JSON.stringify(o), fx = n => fs.readFileSync(new URL('fixtures/' + n, dir));
const PLAYER = { url: 'https://youtubei.googleapis.com/youtubei/v1/player?key=1' }, calls = [];
const client = (json, tr = xs => J(xs.map(x => x + ' 译。'))) => ({
  get: (o, cb) => { calls.push(o); cb(null, { status: 200 }, json); },
  post: (o, cb) => { calls.push(o); const xs = o.body.split('&').map(x => decodeURIComponent(x.slice(2))); const r = tr(xs, o); setTimeout(() => r === null ? cb(null, { status: 429 }, '') : cb(null, { status: 200 }, r)); } });
const tests = {
  async 'menu: Simplified added to a real player response, all else unchanged'() {
    const b = new Uint8Array(fx('player.pb')); const { v } = await run({ $request: PLAYER, $response: { body: b } });
    const s = Buffer.from(v.body).toString(); assert(s.includes('zh-Hans') && s.includes('中文（简体）') && !Buffer.from(b).includes('zh-Hans'));
    const again = await run({ $request: PLAYER, $response: { body: v.body } }); assert.deepEqual(Object.keys(again.v), [], 'second pass must not add it twice');
    const { ctx } = await run({ $request: PLAYER, $response: { body: b } });
    const top = x => ctx.fields(x, 0, x.length), A = top(b), B = top(v.body); assert.equal(A.length, B.length);
    A.forEach((f, i) => { if (f.no !== 10) assert(Buffer.from(b.subarray(f.start, f.end)).equals(Buffer.from(v.body.subarray(B[i].start, B[i].end)))); });
  },
  async 'menu: get_watch style nesting'() {
    const b = fx('player.pb'), vi = n => { const o = []; while (n > 127) { o.push(n & 127 | 128); n >>>= 7; } o.push(n); return Buffer.from(o); };
    const wrap = (no, x) => Buffer.concat([vi(no * 8 + 2), vi(x.length), x]); const w = new Uint8Array(wrap(1, Buffer.concat([wrap(2, b), wrap(3, Buffer.from('tail'))])));
    const { v } = await run({ $request: PLAYER, $response: { bodyBytes: w } }); assert(Buffer.from(v.bodyBytes).includes('zh-Hans')); assert(Buffer.from(v.bodyBytes).includes('tail'));
  },
  async 'links: the encrypted player address is hidden, size unchanged, lookalikes kept'() {
    const vi = n => { const o = []; while (n > 127) { o.push(n % 128 | 128); n = Math.floor(n / 128); } o.push(n); return Buffer.from(o); }, L = (no, x) => Buffer.concat([vi(no * 8 + 2), vi(x.length), Buffer.from(x)]);
    const link = id => L(48687757, Buffer.concat([L(1, id), L(79857908, L(146179543, L(1, L(1, 'https://r1.googlevideo.com/initplayback?id=' + id))))])), fake = L(79857908, 'something else');
    const b = Buffer.concat([L(9, link('AAAAAAAAAAA')), L(10, link('BBBBBBBBBBB')), fake]);
    const { v, ctx } = await run({ $request: { url: PLAYER.url.replace('player', 'browse') }, $response: { body: new Uint8Array(b) } });
    assert.equal(v.body.length, b.length); const tag = Buffer.from(vi(79857908 * 8 + 2)), out = Buffer.from(v.body);
    assert.equal(out.indexOf(tag), b.length - fake.length); assert(ctx.fields(v.body, 0, v.body.length)); assert(out.includes('AAAAAAAAAAA'));
  },
  async 'config: general keys hidden, hash header dropped, other headers kept'() {
    const vi = n => { const o = []; while (n > 127) { o.push(n % 128 | 128); n = Math.floor(n / 128); } o.push(n); return Buffer.from(o); }, L = (no, x) => Buffer.concat([vi(no * 8 + 2), vi(x.length), Buffer.from(x)]);
    const keys = L(146311580, Buffer.concat([L(1, 'k'.repeat(32)), L(2, 'e'.repeat(53)), L(25, '/initplayback?source=youtube')])), b = L(1, L(16, L(7, L(138536474, keys))));
    const { v, ctx } = await run({ $request: { url: PLAYER.url.replace('player', 'guide') }, $response: { body: new Uint8Array(b) } });
    assert.equal(v.body.length, b.length); assert.equal(ctx.indexOfTag(v.body, 146311580).length, 0); assert(ctx.fields(v.body, 0, v.body.length));
    const q = await run({ $request: { url: PLAYER.url.replace('player', 'guide'), headers: { 'X-Youtube-Hot-Hash-Data': 'abc', Authorization: 'keep' } } });
    assert.deepEqual({ ...q.v.headers }, { Authorization: 'keep' });
    const r = await run({ $persistentStore: { read: () => String(Date.now() - 60000), write() {} }, $request: { url: PLAYER.url.replace('player', 'log_event'), headers: { 'x-youtube-hot-hash-data': 'abc' } } });
    assert.deepEqual(Object.keys(r.v), [], 'not again within ten minutes');
  },
  async 'menu: garbage and missing bodies are left alone'() {
    for (const body of [undefined, '', new Uint8Array([1, 2, 3]), new Uint8Array(5000).fill(0x8a)]) assert.deepEqual(Object.keys((await run({ $request: PLAYER, $response: { body } })).v), []);
  },
  async 'captions: every format, times in order, no overlap'() {
    for (const f of ['asr.json', 'manual.json']) for (const fmt of ['srv3', '', 'vtt', 'json3']) {
      calls.length = 0; const { v } = await run({ $request: req('&tlang=zh-Hans&fmt=' + fmt), $httpClient: client(fx(f).toString()) });
      assert.equal(v.response.status, 200); assert(!/tlang/.test(calls[0].url) && /fmt=json3/.test(calls[0].url) && !calls[0].headers.Host); assert(/tl=zh-CN/.test(calls[1].url));
      if (fmt === 'srv3') { const c = [...v.response.body.matchAll(/<p t="(\d+)" d="(\d+)">/g)].map(m => [+m[1], +m[2]]); assert(c.length > 5); c.forEach(([t, d], i) => { assert(d > 0); if (i) assert(t >= c[i - 1][0] + c[i - 1][1], 'overlap at ' + t); }); }
    }
  },
  async 'captions: Traditional, output override, escaping, retry'() {
    const j = J({ events: [{ tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'A & B.' }] }] }); let n = 0;
    const r = await run({ $request: req('&tlang=zh-Hant&fmt=srv3'), $httpClient: client(j, (xs, o) => (calls.push(o), n++ ? J(['甲 & <乙>']) : null)) });
    assert(/甲 &amp; &lt;乙&gt;/.test(r.v.response.body)); assert(/tl=zh-TW/.test(calls.at(-1).url)); assert(/clients5/.test(calls.at(-1).url));
    await run({ $request: req('&tlang=zh-Hant&fmt=srv3'), $argument: '"output=simplified&debug=false"', $httpClient: client(j) }); assert(/tl=zh-CN/.test(calls.at(-1).url));
  },
  async 'captions: lines the service echoes back are retried'() {
    let n = 0; const c = client(fx('manual.json').toString(), xs => J(n++ ? xs.map(() => '第二次') : xs.map((x, i) => i % 2 ? x : '第一次')));
    const { v } = await run({ $request: req('&tlang=zh-Hans&fmt=srv3'), $httpClient: c });
    assert.equal(n, 2); assert(!/[a-z]{4}/i.test(v.response.body.split('<body>')[1].replace(/<[^>]+>/g, '')));
  },
  async 'captions: failures fall through to YouTube'() {
    const j = fx('manual.json').toString();
    for (const [q, c] of [['&tlang=zh-Hans', client(j, () => null)], ['&tlang=zh-Hans', client('<html>')], ['&tlang=zh-Hans', client('{}')], ['&tlang=zh-Hans&fmt=ttml', client(j)]])
      assert.deepEqual(Object.keys((await run({ $request: req(q), $httpClient: c })).v), []);
  },
};
let bad = 0;
for (const [n, f] of Object.entries(tests)) try { await f(); console.log('ok   ' + n); } catch (e) { bad++; console.log('FAIL ' + n + '\n     ' + e.stack.split('\n').slice(0, 4).join('\n     ')); }
process.exitCode = bad ? 1 : 0;
