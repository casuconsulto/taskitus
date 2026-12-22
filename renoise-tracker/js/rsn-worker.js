// rsn-worker.js — lazy .rsn decoder worker (oz, dec 21 2026).
// spawned only when an .rsn/.rar is opened or dropped, and
// terminated after each decode: the wasm decoder (rardecode,
// bsd-2-clause; docs/rsn-decoder.md) never weighs on normal
// use, and a hostile archive can at worst hang this worker,
// which the main thread times out and kills. classic worker
// because go's wasm_exec.js is a classic script.
importScripts('rsn/wasm_exec.js?v=wave-center-1');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      const go = new Go();
      const resp = await fetch('rsn/rsn.wasm?v=wave-center-1');
      if (!resp.ok) throw new Error(`decoder fetch ${resp.status}`);
      const { instance } = await WebAssembly.instantiate(
        await resp.arrayBuffer(), go.importObject);
      go.run(instance); // never resolves; registers the decoder
      for (let i = 0; i < 200 &&
           typeof self.trackistRsnDecode !== 'function'; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      if (typeof self.trackistRsnDecode !== 'function') {
        throw new Error('decoder did not register');
      }
    })();
  }
  return ready;
}

self.onmessage = async (e) => {
  const { id, bytes, caps } = e.data || {};
  try {
    await init();
    const result = self.trackistRsnDecode(
      new Uint8Array(bytes), caps);
    const transfer = [];
    if (result && result.ok) {
      for (const entry of result.entries) {
        // hand track bytes back zero-copy where possible
        if (entry.data.byteOffset === 0 &&
            entry.data.byteLength === entry.data.buffer.byteLength) {
          transfer.push(entry.data.buffer);
        }
      }
    }
    self.postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    self.postMessage({
      id, ok: false,
      error: {
        code: 'decoder-load',
        message: 'the .rsn decoder could not start in this browser',
      },
    });
  }
};
