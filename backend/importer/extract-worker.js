// Worker-thread entry: extract one supplier file without blocking the web server's event loop.
const { parentPort, workerData } = require('worker_threads');
const { extractFile } = require('./extract');

(async () => {
  const logs = [];
  try {
    const res = await extractFile(workerData.filePath, workerData.imagesDir, workerData.opts || {}, m => logs.push(m));
    try { await require('./ocr').terminate(); } catch (e) { /* no OCR worker */ }
    parentPort.postMessage({ ok: true, result: res, logs });
  } catch (e) {
    parentPort.postMessage({ ok: false, error: e.message, logs });
  }
})();
