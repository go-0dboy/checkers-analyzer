import {readBlobBytes} from './file-io.js';
/** Native Android export uses the system document picker, not a blob: download. */
let nativeSavePending = false;
export async function downloadBlob(filename, blob) {
  const bridge = globalThis.CheckersAndroid;
  if (bridge) {
    if (nativeSavePending) throw new Error('Дождитесь завершения сохранения файла');
    nativeSavePending = true;
    try {
      if (!bridge.begin(filename, blob.type.split(';')[0])) throw new Error('Не удалось начать сохранение');
      // Keep JS/JNI allocations bounded even for large endgame databases.
      for (let pos = 0; pos < blob.size; pos += 96 * 1024) {
        const bytes = await readBlobBytes(blob.slice(pos, pos + 96 * 1024));
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        if (!bridge.append(btoa(binary))) throw new Error('Не удалось подготовить файл');
      }
      const result = await new Promise((resolve, reject) => {
        globalThis.__checkersSaveFinished = resolve;
        if (!bridge.finish()) reject(new Error('Не удалось открыть диалог сохранения'));
      });
      if (result === 'error') throw new Error('Не удалось записать файл');
      return result === 'saved' ? 'fs' : null;
    } finally {
      bridge.abort();
      delete globalThis.__checkersSaveFinished;
      nativeSavePending = false;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 800);
  return 'download';
}

