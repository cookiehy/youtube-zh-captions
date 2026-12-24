/*
 * YouTube Chinese captions fix for Shadowrocket.  https://github.com/cookiehy/youtube-zh-captions
 *
 * 1. Player response (protobuf): YouTube's iOS caption menu has no Simplified Chinese. Add it.
 *    The app normally receives this response encrypted, through an address attached to each video
 *    link or through keys in its remote configuration. Hide both and the app asks for the readable
 *    response instead, so no video traffic has to be decrypted.
 * 2. Caption request with tlang=zh-*: YouTube answers most of these with HTTP 429. Answer it here
 *    instead: fetch the original captions, translate them sentence by sentence, and return them
 *    in the format the app asked for. If anything fails the app's own request goes through.
 */
var OPT = { output: 'auto', debug: false };

(function readArgument() {
  if (typeof $argument !== 'string') return;
  $argument.replace(/^"|"$/g, '').split('&').forEach(function (kv) {
    var i = kv.indexOf('=');
    if (i < 0) return;
    var v = kv.slice(i + 1).trim();
    if (v.indexOf('{{{') >= 0) return;
    if (kv.slice(0, i) === 'output') OPT.output = v.toLowerCase();
    if (kv.slice(0, i) === 'debug') OPT.debug = v === 'true';
  });
})();

function log(s) { console.log('[YT-ZH] ' + s); }
function debug(s) { if (OPT.debug) log(s); }

/* ---------- 1. caption menu ---------- */

var CAPTIONS = 51621377; // PlayerCaptionsTracklistRenderer extension number

function readVarint(b, p) {
  var v = 0, m = 1;
  for (var n = 0; n < 10; n++) {
    if (p >= b.length) return null;
    var c = b[p++];
    v += (c & 127) * m;
    if (c < 128) return [v, p];
    m *= 128;
  }
  return null;
}
function varint(v) {
  var o = [];
  while (v > 127) { o.push((v % 128) | 128); v = Math.floor(v / 128); }
  o.push(v);
  return o;
}
// Fields of a message as {no, wt, start, data, end}, or null when the bytes are not a message.
function fields(b, from, to) {
  var out = [], p = from;
  while (p < to) {
    var start = p, k = readVarint(b, p);
    if (!k) return null;
    p = k[1];
    var no = Math.floor(k[0] / 8), wt = k[0] % 8, data = p;
    if (!no) return null;
    if (wt === 0) { var v = readVarint(b, p); if (!v) return null; p = v[1]; }
    else if (wt === 1) p += 8;
    else if (wt === 5) p += 4;
    else if (wt === 2) { var l = readVarint(b, p); if (!l) return null; data = l[1]; p = data + l[0]; }
    else return null;
    if (p > to) return null;
    out.push({ no: no, wt: wt, start: start, data: data, end: p });
  }
  return out;
}
function concat(parts) {
  var n = 0, o = 0;
  parts.forEach(function (x) { n += x.length; });
  var r = new Uint8Array(n);
  parts.forEach(function (x) { r.set(x, o); o += x.length; });
  return r;
}
function lenField(no, bytes) { return concat([varint(no * 8 + 2), varint(bytes.length), bytes]); }
function utf8(s) {
  return Array.prototype.map.call(unescape(encodeURIComponent(s)), function (c) { return c.charCodeAt(0); });
}
function text(b, from, to) {
  var s = '';
  for (var i = from; i < to; i++) s += String.fromCharCode(b[i]);
  try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
}
function languageEntry(code, name) {
  return lenField(3, concat([lenField(1, utf8(code)), lenField(2, lenField(1, lenField(1, utf8(name))))]));
}

function patchRenderer(b, from, to) {
  var fs = fields(b, from, to);
  if (!fs || !fs.some(function (f) { return f.no === 1 && f.wt === 2; })) return null;
  var have = {}, first = -1, names = '';
  fs.forEach(function (f) {
    if (f.no !== 3 || f.wt !== 2) return;
    if (first < 0) first = f.start;
    names += text(b, f.data, f.end);
    (fields(b, f.data, f.end) || []).forEach(function (g) {
      if (g.no === 1 && g.wt === 2) have[text(b, g.data, g.end)] = 1;
    });
  });
  var trad = /繁體/.test(names), cjk = trad || /繁体|中文/.test(names), add = [];
  if (!have['zh-Hans']) add.push(languageEntry('zh-Hans', trad ? '中文（簡體）' : cjk ? '中文（简体）' : 'Chinese (Simplified)'));
  if (!have['zh-Hant']) add.push(languageEntry('zh-Hant', trad ? '中文（繁體）' : cjk ? '中文（繁体）' : 'Chinese (Traditional)'));
  if (!add.length) return null;
  if (first < 0) first = to;
  return concat([b.subarray(from, first)].concat(add, [b.subarray(first, to)]));
}

function indexOfTag(b, no) {
  var tag = varint(no * 8 + 2), hits = [];
  for (var i = b.indexOf(tag[0]); i >= 0; i = b.indexOf(tag[0], i + 1)) {
    var j = 1;
    while (j < tag.length && b[i + j] === tag[j]) j++;
    if (j === tag.length) hits.push(i);
  }
  return hits;
}

// Follow the nesting down to every caption renderer and rebuild only the messages around it.
function patchPlayer(b) {
  var hits = indexOfTag(b, CAPTIONS);
  if (!hits.length) return null;
  function walk(from, to, depth) {
    if (depth > 12 || !hits.some(function (h) { return h >= from && h < to; })) return null;
    var fs = fields(b, from, to), parts = [], last = from;
    if (!fs) return null;
    fs.forEach(function (f) {
      if (f.wt !== 2) return;
      var n = f.no === CAPTIONS ? patchRenderer(b, f.data, f.end) : walk(f.data, f.end, depth + 1);
      if (!n) return;
      parts.push(b.subarray(last, f.start), lenField(f.no, n));
      last = f.end;
    });
    if (!parts.length) return null;
    parts.push(b.subarray(last, to));
    return concat(parts);
  }
  return walk(0, b.length, 0);
}

var ONESIE = 79857908, ONESIE_IOS = 146179543; // watchEndpointSupportedOnesieConfig > iosPlaybackOnesieConfig
var ONESIE_KEYS = 146311580;                   // mediaHotConfig > onesieHotConfig
var UNUSED = varint(536870000 * 8 + 2);        // a field number the app does not know, same length

var KEYS_HIDDEN = 'youtube-zh-captions.keys-hidden';

// Turns the encrypted player address of every video link, and the general keys, into unknown fields.
// Works in place: nothing moves.
function hideEncryptedPlayer(b) {
  var inner = varint(ONESIE_IOS * 8 + 2), n = 0;
  indexOfTag(b, ONESIE).forEach(function (h) {
    var len = readVarint(b, h + UNUSED.length);
    if (!len || !inner.every(function (x, i) { return b[len[1] + i] === x; })) return;
    b.set(UNUSED, h);
    n++;
  });
  indexOfTag(b, ONESIE_KEYS).forEach(function (h) {
    var len = readVarint(b, h + UNUSED.length), end = len && len[1] + len[0];
    if (!len || end > b.length || !(fields(b, len[1], end) || []).some(function (f) { return f.no === 2 && f.wt === 2; })) return;
    b.set(UNUSED, h);
    n++;
    $persistentStore.write(String(Date.now()), KEYS_HIDDEN);
  });
  return n;
}

// The app keeps its configuration until the hash changes. Without the hash the server sends it again,
// so drop the hash now and then in case the app got the keys while the module was off.
function askForConfig() {
  if (Date.now() - Number($persistentStore.read(KEYS_HIDDEN) || 0) < 600000) return $done({});
  var headers = {};
  Object.keys($request.headers || {}).forEach(function (k) {
    if (!/^x-youtube-hot-hash-data$/i.test(k)) headers[k] = $request.headers[k];
  });
  $done({ headers: headers });
}

/* ---------- 2. captions ---------- */

function param(url, k) {
  var m = new RegExp('[?&]' + k + '=([^&#]*)').exec(url);
  return m ? decodeURIComponent(m[1]) : '';
}
function dropParams(url, keys) {
  var i = url.indexOf('?');
  return url.slice(0, i + 1) + url.slice(i + 1).split('&').filter(function (p) {
    return keys.indexOf(p.split('=')[0]) < 0;
  }).join('&');
}

// json3 -> pieces of text with their times. Automatic captions carry a time for every word.
function readPieces(json) {
  var out = [], evs = (json.events || []).filter(function (e) { return e.segs && !e.aAppend; });
  evs.forEach(function (e, n) {
    var t = e.tStartMs || 0, end = t + (e.dDurationMs || 0), next = evs[n + 1];
    if (!e.dDurationMs) end = next ? next.tStartMs : t + 3000;
    if (next && next.tStartMs > t && next.tStartMs < end) end = next.tStartMs;
    var segs = e.segs.filter(function (s) { return s.utf8; });
    segs.forEach(function (s, i) {
      var from = t + (s.tOffsetMs || 0), to = segs[i + 1] ? t + (segs[i + 1].tOffsetMs || 0) : end;
      out.push({ s: s.utf8.replace(/[\s\u200b]+/g, ' '), t: from, e: Math.max(to, from), cue: n });
    });
  });
  return out;
}

var STOP = /[.?!…。？！][\])"'”’」』）]*\s*$/;
var ABBR = /\b(?:mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|no|[a-z])\.\s*$/i;
var SOUND = /^\s*(?:>>\s*)?[\[(（【♪].*[\])）】♪]\s*$/;

// Pieces -> sentences, so the translator sees whole thoughts and not half lines.
function sentences(pieces) {
  var stops = 0, chars = 0;
  pieces.forEach(function (p) { chars += p.s.length; if (STOP.test(p.s)) stops++; });
  var punctuated = stops * 250 > chars, wordTimed = pieces.length > (pieces.length ? pieces[pieces.length - 1].cue + 1 : 0) * 2;
  var out = [], cur = null;
  function flush() {
    if (cur) { cur.text = cur.text.trim(); if (cur.text) out.push(cur); }
    cur = null;
  }
  pieces.forEach(function (p, i) {
    var prev = pieces[i - 1], newCue = prev && prev.cue !== p.cue;
    if (cur) {
      if (p.t - prev.e > 1200 || SOUND.test(p.s) || (newCue && /^\s*(?:-|–|—|>>)/.test(p.s))) flush();
      else if (newCue && !punctuated && (!wordTimed || cur.text.length > 60)) flush();
      else if (newCue && cur.text.length > 220) flush();
    }
    if (!cur) cur = { text: '', at: [] };
    if (newCue && cur.text && !/\s$/.test(cur.text) && !/[\u3040-\u30ff\u4e00-\u9fff]$/.test(cur.text)) cur.text += ' ';
    cur.at.push({ c: cur.text.length, t: p.t, e: p.e, n: p.s.length });
    cur.text += p.s;
    if (SOUND.test(p.s) || (STOP.test(p.s) && !ABBR.test(p.s)) || cur.text.length > 400) flush();
  });
  flush();
  return out;
}

function timeAt(s, frac) {
  var last = s.at[s.at.length - 1], c = frac * (last.c + last.n);
  for (var i = s.at.length - 1; i > 0 && s.at[i].c > c; i--);
  var a = s.at[i];
  return Math.round(a.t + (a.e - a.t) * Math.min(1, Math.max(0, (c - a.c) / (a.n || 1))));
}

var LINE = 24; // Chinese characters per caption

function splitLine(s) {
  if (s.length <= LINE) return [s];
  // break after punctuation first, then join small parts back together up to one line
  var parts = s.match(/[^，。？！；：、,;?!…]+[，。？！；：、,;?!…]*[」』”’）)]*|[，。？！；：、,;?!…]+/g) || [s], out = [], cur = '';
  parts.forEach(function (p) {
    if (cur && cur.length + p.length > LINE) { out.push(cur); cur = ''; }
    cur += p;
    while (cur.length > LINE) {
      var cut = Math.min(LINE, Math.ceil(cur.length / Math.ceil(cur.length / LINE)));
      while (cut > 6 && /[A-Za-z0-9.'%-]/.test(cur[cut - 1]) && /[A-Za-z0-9.'%-]/.test(cur[cut])) cut--; // keep words and numbers whole
      out.push(cur.slice(0, cut)); cur = cur.slice(cut);
    }
  });
  if (cur) out.push(cur);
  return out.reduce(function (a, p) { // no captions of two or three characters
    if (p.length < 5 && a.length) a[a.length - 1] += p; else a.push(p);
    return a;
  }, []);
}

function toCues(list, translated) {
  var cues = [];
  list.forEach(function (s, i) {
    var parts = splitLine((translated[i] || s.text).trim()), total = 0, done = 0;
    parts.forEach(function (p) { total += p.length; });
    parts.forEach(function (p) {
      var t = timeAt(s, done / total);
      done += p.length;
      cues.push({ t: t, e: Math.max(timeAt(s, done / total), t + 1), s: p.trim() });
    });
  });
  cues = cues.filter(function (c) { return c.s; });
  cues.forEach(function (c, i) {
    var next = cues[i + 1];
    c.e = Math.max(c.e, c.t + 900);
    if (next && (c.e > next.t || next.t - c.e < 300)) c.e = Math.max(next.t, c.t + 1);
  });
  return cues;
}

function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function stamp(ms) {
  function z(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
  return z(Math.floor(ms / 3600000), 2) + ':' + z(Math.floor(ms / 60000) % 60, 2) + ':' + z(Math.floor(ms / 1000) % 60, 2) + '.' + z(ms % 1000, 3);
}
function write(cues, fmt) {
  var xml = '<?xml version="1.0" encoding="utf-8" ?>';
  if (fmt === 'json3') return ['application/json; charset=UTF-8', JSON.stringify({ wireMagic: 'pb3', pens: [{}], wsWinStyles: [{}], wpWinPositions: [{}], events: cues.map(function (c) { return { tStartMs: c.t, dDurationMs: c.e - c.t, segs: [{ utf8: c.s }] }; }) })];
  if (fmt === 'vtt') return ['text/vtt; charset=UTF-8', 'WEBVTT\nKind: captions\nLanguage: zh\n\n' + cues.map(function (c) { return stamp(c.t) + ' --> ' + stamp(c.e) + '\n' + esc(c.s) + '\n'; }).join('\n')];
  if (fmt === 'srv3' || fmt === '3') return ['text/xml; charset=UTF-8', xml + '<timedtext format="3">\n<body>\n' + cues.map(function (c) { return '<p t="' + c.t + '" d="' + (c.e - c.t) + '">' + esc(c.s) + '</p>'; }).join('\n') + '\n</body>\n</timedtext>'];
  if (!fmt || fmt === 'srv1' || fmt === '1') return ['text/xml; charset=UTF-8', xml + '<transcript>' + cues.map(function (c) { return '<text start="' + c.t / 1000 + '" dur="' + (c.e - c.t) / 1000 + '">' + esc(c.s) + '</text>'; }).join('') + '</transcript>'];
  return null;
}

/* ---------- translation ---------- */

var HOSTS = ['https://translate.googleapis.com/translate_a/t?client=gtx', 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex'];

function http(method, opt) {
  return new Promise(function (ok, no) {
    $httpClient[method](opt, function (err, resp, data) {
      if (err) return no(new Error(String(err)));
      var st = resp.status || resp.statusCode;
      if (st !== 200) return no(new Error('HTTP ' + st));
      ok(data);
    });
  });
}
function unescapeHtml(s) {
  return s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function translateBatch(items, sl, tl, host) {
  return http('post', {
    url: HOSTS[host] + '&sl=' + sl + '&tl=' + tl,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'User-Agent': 'Mozilla/5.0' },
    body: items.map(function (x) { return 'q=' + encodeURIComponent(x); }).join('&'),
    timeout: 10
  }).then(function (data) {
    var r = JSON.parse(data);
    if (typeof r === 'string') r = [r];
    if (items.length === 1 && r.length === 2 && typeof r[1] === 'string') r = [r[0]]; // sl=auto: [text, language]
    r = r.map(function (x) { return unescapeHtml(Array.isArray(x) ? x[0] : x); });
    if (r.length !== items.length) throw new Error('expected ' + items.length + ' lines, got ' + r.length);
    return r;
  });
}
// Under load the service answers 200 but hands some lines back untranslated, so those count as missing too.
function echoed(src, out) { return src.length > 6 && src.trim() === out.trim(); }

function translateAll(texts, sl, tl) {
  var out = [], ROUNDS = 3;
  function round(todo, n) {
    var batches = [], cur = null, size = 0, next = 0, again = [];
    todo.forEach(function (i) {
      if (!cur || size + texts[i].length > 3000 || cur.length >= 60) { cur = []; size = 0; batches.push(cur); }
      cur.push(i); size += texts[i].length;
    });
    function worker() {
      if (next >= batches.length) return Promise.resolve();
      var b = batches[next++];
      return translateBatch(b.map(function (i) { return texts[i]; }), sl, tl, n % 2).then(function (r) {
        b.forEach(function (i, k) { if (echoed(texts[i], r[k])) again.push(i); else out[i] = r[k]; });
      }, function (e) {
        debug('round ' + (n + 1) + ': ' + e.message);
        again = again.concat(b);
      }).then(worker);
    }
    return Promise.all([1, 2, 3, 4, 5, 6].map(worker)).then(function () {
      if (again.length) debug('round ' + (n + 1) + ': ' + again.length + ' of ' + todo.length + ' lines to retry');
      if (again.length && n + 1 < ROUNDS) return round(again.sort(function (x, y) { return x - y; }), n + 1);
      if (again.length * 2 > texts.length) throw new Error('no translation for ' + again.length + ' of ' + texts.length + ' lines');
      return out;
    });
  }
  return round(texts.map(function (x, i) { return i; }), 0);
}

function targetOf(tlang) {
  if (OPT.output === 'simplified') return 'zh-CN';
  if (OPT.output === 'traditional') return 'zh-TW';
  return /hant|tw|hk|mo/i.test(tlang) ? 'zh-TW' : 'zh-CN';
}
function sourceOf(lang) {
  if (!lang) return 'auto';
  if (/^zh/i.test(lang)) return /hant|tw|hk|mo/i.test(lang) ? 'zh-TW' : 'zh-CN';
  if (/^pt-PT$/i.test(lang)) return 'pt-PT';
  return lang.split('-')[0];
}

function answerCaptions() {
  var url = $request.url, started = Date.now(), tl = targetOf(param(url, 'tlang')), sl = sourceOf(param(url, 'lang'));
  var fmt = param(url, 'fmt') || param(url, 'format');
  debug('request tlang=' + param(url, 'tlang') + ' lang=' + param(url, 'lang') + ' kind=' + param(url, 'kind') + ' fmt=' + fmt);
  if (!write([], fmt)) { log('unsupported caption format ' + fmt); return $done({}); }
  var headers = {};
  Object.keys($request.headers || {}).forEach(function (k) {
    if (!/^(host|content-length|accept-encoding|connection|:.*)$/i.test(k)) headers[k] = $request.headers[k];
  });
  http('get', { url: dropParams(url, ['tlang', 'fmt', 'format']) + '&fmt=json3', headers: headers, timeout: 10 }).then(function (data) {
    var list = sentences(readPieces(JSON.parse(data)));
    if (!list.length) throw new Error('the original captions are empty');
    var same = sl === tl;
    return (same ? Promise.resolve([]) : translateAll(list.map(function (s) { return s.text; }), sl, tl)).then(function (zh) {
      var cues = toCues(list, zh), out = write(cues, fmt);
      log(sl + ' > ' + tl + ': ' + cues.length + ' captions in ' + (Date.now() - started) + ' ms');
      $done({ response: { status: 200, headers: { 'Content-Type': out[0], 'Cache-Control': 'private, max-age=3600' }, body: out[1] } });
    });
  }).catch(function (e) {
    log('left to YouTube: ' + e.message);
    $done({});
  });
}

function patchResponse() {
  var raw = $response.bodyBytes || $response.body, viaBytes = !!$response.bodyBytes, out = null, links = 0;
  var what = (/\/v1\/(\w+)/.exec($request.url) || [])[1];
  try {
    if (raw instanceof ArrayBuffer) raw = new Uint8Array(raw);
    if (raw instanceof Uint8Array) {
      links = hideEncryptedPlayer(raw);
      if (what === 'player' || what === 'get_watch') out = patchPlayer(raw);
      debug(what + ' ' + raw.length + ' bytes, links ' + links + (out ? ', Simplified Chinese added' : ''));
      if (!out && links) out = raw;
    }
  } catch (e) { log(what + ' not patched: ' + e.message); }
  if (!out) return $done({});
  $done(viaBytes ? { bodyBytes: out, body: out } : { body: out });
}

if (typeof $response !== 'undefined' && $response) patchResponse();
else if (/\/youtubei\//.test($request.url)) askForConfig();
else answerCaptions();
