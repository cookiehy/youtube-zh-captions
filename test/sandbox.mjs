// Runs the real script in a sandbox that imitates Shadowrocket.
import fs from 'node:fs'; import vm from 'node:vm';
const src = fs.readFileSync(new URL('../youtube-zh-captions.js', import.meta.url), 'utf8');
export function runScript(env) {
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error('no $done')), 55000), logs = [];
    const ctx = { console: { log: s => logs.push(s) }, Uint8Array, ArrayBuffer, $persistentStore: { read: () => null, write: () => true }, $done: v => { clearTimeout(t); ok({ v, logs, ctx }); }, ...env };
    vm.createContext(ctx); vm.runInContext(src, ctx);
  });
}
