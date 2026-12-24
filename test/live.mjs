// Real network check: node test/live.mjs VIDEO_ID [zh-Hans|zh-Hant]
import { runScript } from './sandbox.mjs';
const [vid = 'dQw4w9WgXcQ', tl = 'zh-Hans'] = process.argv.slice(2);
const T = () => ({ signal: AbortSignal.timeout(15000) }), ver = '20.49.5';
const UA = `com.google.ios.youtube/${ver} (iPhone16,2; U; CPU iOS 27_0_1 like Mac OS X;)`;
const page = await (await fetch('https://www.youtube.com/watch?v=' + vid, { ...T(), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36' } })).text();
const visitorData = page.match(/"visitorData":"([^"]+)"/)[1];
const p = await (await fetch('https://youtubei.googleapis.com/youtubei/v1/player', { method: 'POST', ...T(), headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'X-Goog-Visitor-Id': visitorData }, body: JSON.stringify({ context: { client: { clientName: 'IOS', clientVersion: ver, deviceModel: 'iPhone16,2', hl: 'zh-CN', gl: 'US', visitorData } }, videoId: vid }) })).json();
const tracks = p.captions.playerCaptionsTracklistRenderer.captionTracks, tr = tracks.find(t => t.kind === 'asr') || tracks[0];
const url = tr.baseUrl + '&fmt=srv3&tlang=' + tl;
const direct = await fetch(url, { ...T(), headers: { 'User-Agent': UA } });
console.log(`${vid} "${p.videoDetails.title.slice(0, 50)}" ${p.videoDetails.lengthSeconds}s track=${tr.vssId}  YouTube itself: HTTP ${direct.status}`);
const go = m => (o, cb) => fetch(o.url, { method: m, headers: o.headers, body: o.body, ...T() }).then(async r => cb(null, { status: r.status, headers: {} }, await r.text().then(x => { if (m === 'POST' && r.status === 200) (globalThis.__posts ||= []).push([o.body, x]); return x; }))).catch(e => cb(e.message));
const { v, logs } = await runScript({ $request: { url, headers: { 'User-Agent': UA } }, $argument: 'output=auto&debug=true', $httpClient: { get: go('GET'), post: go('POST') } });
logs.forEach(l => console.log('  ' + l));
const zh = /[\u4e00-\u9fff]/, posts = globalThis.__posts || [];
posts.forEach(([q, r]) => { const a = q.split('&').map(x => decodeURIComponent(x.slice(2))), b = JSON.parse(r); const miss = a.filter((x, i) => /[a-z]{3}/i.test(x) && !zh.test(b[i])); console.log(`  batch ${a.length} items ${q.length} bytes, untranslated by server: ${miss.length}`); if (miss.length) console.log('   e.g. ' + JSON.stringify(miss.slice(0, 3)) + ' -> ' + JSON.stringify(b[a.indexOf(miss[0])])); });
const cues = [...(v.response?.body || '').matchAll(/<p t="(\d+)" d="(\d+)">([^<]*)/g)];
cues.slice(0, 14).concat(cues.slice(-2)).forEach(c => console.log('  ' + (c[1] / 1000).toFixed(1).padStart(7) + ' +' + (c[2] / 1000).toFixed(1) + '  ' + c[3]));
