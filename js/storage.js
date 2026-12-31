/**
 * @module storage
 * Ввод-вывод, не связанный с игрой: файлы, буфер обмена, локальные настройки.
 */
import {decodePDNFile,readBlobBytes} from './pdn-stream.js';
export function pickAndReadFile(inputEl, accept = '.pdn,.txt') {
  return new Promise((resolve, reject) => {
    inputEl.accept = accept;
    inputEl.value = '';
    const cleanup = () => { inputEl.removeEventListener('change', onChange); inputEl.removeEventListener('cancel', onCancel); };
    const onChange = async () => {
      const file = inputEl.files?.[0];
      cleanup();
      if (!file) return resolve(null);
      try { if(accept.includes('.pdn')){if(file.size>8*1024*1024)throw Error('Для большого файла PDN используйте импорт библиотеки в настройках');resolve(await decodePDNFile(file,'auto'));}else resolve(new TextDecoder('utf-8',{fatal:true}).decode(await readBlobBytes(file))); }
      catch (e) { reject(new Error(`Не удалось прочитать файл: ${e.message}`)); }
    };
    const onCancel = () => { cleanup(); resolve(null); };
    inputEl.addEventListener('change', onChange);
    inputEl.addEventListener('cancel', onCancel);
    inputEl.click();
  });
}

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

export function downloadText(filename, text, mime = 'application/x-draughts-pdn') {
  return downloadBlob(filename, new Blob([text], { type: `${mime};charset=utf-8` }));
}

/**
 * Сохранение файла С ДИАЛОГОМ выбора пути и имени (File System Access API).
 * Если API недоступно (телефон/старый браузер) — фолбэк на скачивание.
 * @returns {'fs'|'download'|null} канал сохранения или null при отмене диалога.
 */
/**
 * Диалог выбора пути и имени (File System Access API).
 * Возвращает handle файла для повторных записей, либо null,
 * если API недоступно (телефон) или пользователь отменил диалог.
 */
export async function pickSaveHandle(filename, mime = 'application/x-draughts-pdn', opts = {}) {
  if (!window.showSaveFilePicker) return null;
  try {
    return await window.showSaveFilePicker({
      suggestedName: filename,
      types: [{ description: opts.description || 'Файл', accept: { [mime]: opts.extensions || ['.txt'] } }],
    });
  } catch (e) {
    return null; // отмена диалога — фолбэки решают сами
  }
}

/** Перезапись файла через handle (для автосохранения). */
export async function writeHandle(handle, text) {
  const w = await handle.createWritable();
  await w.write(text);
  await w.close();
}

/**
 * Сохранение файла С ДИАЛОГОМ выбора пути и имени.
 * Если API недоступно (телефон/старый браузер) — фолбэк на скачивание.
 * @returns {'fs'|'download'|null} канал сохранения или null при отмене диалога.
 */
export async function saveFileWithPicker(filename, text, mime = 'application/x-draughts-pdn', opts = {}) {
  if (!globalThis.CheckersAndroid && window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: opts.description || 'Файл', accept: { [mime]: opts.extensions || ['.txt'] } }],
      });
      await writeHandle(handle, text);
      return 'fs';
    } catch (e) {
      if (e?.name === 'AbortError') return null; // пользователь отменил диалог
      // иначе падаем в фолбэк
    }
  }
  return downloadText(filename, text, mime);
}

export function suggestFilename(headers = {}) {
  const parts = [headers.White, headers.Black, headers.Date].filter((v) => v && v !== '?');
  const base = parts.length ? parts.join('-') : 'partiya';
  return base.replace(/[^\wа-яёА-ЯЁ.-]+/g, '_').slice(0, 80) + '.pdn';
}

export async function copyTextToClipboard(text) {
  if (globalThis.CheckersAndroid) {
    if (!globalThis.CheckersAndroid.copy(text)) throw new Error('Не удалось скопировать PDN. Для большой партии используйте сохранение в файл.');
    return;
  }
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return; } catch { /* фолбэк ниже */ }
  }
  const area = document.createElement('textarea');
  area.value = text; area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;top:-9999px;opacity:0';
  document.body.appendChild(area); area.select(); area.setSelectionRange(0, text.length);
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('Браузер не дал доступа к буферу обмена');
}

export async function readTextFromClipboard() {
  if (globalThis.CheckersAndroid) return globalThis.CheckersAndroid.paste();
  if (!navigator.clipboard?.readText) throw new Error('Нет доступа к буферу обмена — вставьте PDN вручную');
  try { return await navigator.clipboard.readText(); }
  catch { throw new Error('Нет доступа к буферу обмена — вставьте PDN вручную'); }
}

const PREFS_KEY = 'ru-checkers-analyzer:prefs';
export function loadPrefs() {
  try {
    const prefs=JSON.parse(localStorage.getItem(PREFS_KEY)) ?? {};
    if ('aiWeights' in prefs || 'tbDoneK' in prefs || 'aiTablebase' in prefs || 'aiRdgEval' in prefs) {
      delete prefs.aiRdgEval; delete prefs.aiWeights; delete prefs.tbDoneK; delete prefs.aiTablebase;
      localStorage.setItem(PREFS_KEY,JSON.stringify(prefs));
    }
    return prefs;
  }
  catch { return {}; }
}
export function savePrefs(patch) {
  try {
    const merged = { ...loadPrefs(), ...patch };
    localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
    return merged;
  } catch { return {}; }
}