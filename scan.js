/*
 * 掃描書背面 ISBN 條碼，自動填入表單。
 * Android／電腦 Chrome：用瀏覽器內建的條碼辨識（BarcodeDetector）。
 * iPhone Safari 等沒有內建的：臨時載入 vendor/zxing.min.js。
 * 鏡頭畫面只在本機處理，不會上傳；只有 ISBN 數字會送去書目查詢。
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const LOOKUP_TIMEOUT = 6000;

  // ISBN-13 驗證：978／979 開頭＋檢查碼
  function isIsbn13(s) {
    if (!/^97[89]\d{10}$/.test(s)) return false;
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(s[i]) * (i % 2 ? 3 : 1);
    return (10 - (sum % 10)) % 10 === Number(s[12]);
  }

  async function getJson(url) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), LOOKUP_TIMEOUT);
    try { const r = await fetch(url, { signal: c.signal }); if (!r.ok) return null; return await r.json(); }
    catch (e) { return null; } finally { clearTimeout(t); }
  }
  const year = s => (String(s || '').match(/\d{4}/) || [''])[0];

  // 書目查詢：依序試，查到書名就停；全部失敗回傳空物件（只填 ISBN）
  const sources = [
    async isbn => {
      const gk = window.APP_CONFIG && window.APP_CONFIG.googleKey;
      const d = await getJson('https://www.googleapis.com/books/v1/volumes?q=isbn:' + isbn + (gk ? '&key=' + encodeURIComponent(gk) : ''));
      const v = d && d.items && d.items[0] && d.items[0].volumeInfo;
      return v && v.title ? { title: v.title, publisher: v.publisher || '', edition: year(v.publishedDate) } : null;
    },
    async isbn => {
      const d = await getJson('https://openlibrary.org/api/books?bibkeys=ISBN:' + isbn + '&format=json&jscmd=data');
      const v = d && d['ISBN:' + isbn];
      return v && v.title ? { title: v.title, publisher: (v.publishers && v.publishers[0] && v.publishers[0].name) || '', edition: year(v.publish_date) } : null;
    }
  ];
  async function lookup(isbn) {
    for (const s of sources) { const r = await s(isbn).catch(() => null); if (r) return r; }
    return {};
  }

  function say(text, error) { const m = $('scan-msg'); m.textContent = text; m.hidden = !text; m.classList.toggle('error', !!error); }

  // 把掃到的資料填進「按下掃描當下」的那一本；ISBN 一律填入，其他欄位只補空的，不蓋掉已經打的字
  function fill(t, info, overwriteIsbn) {
    if (overwriteIsbn && info.isbn) t.draft.isbn = info.isbn;
    ['title', 'publisher', 'edition'].forEach(k => {
      if (info[k] && (k === 'title' || t.mode === 'sell') && !String(t.draft[k]).trim()) t.draft[k] = info[k];
    });
    if (t.isActive()) App.refresh();
  }

  async function onCode(isbn, t) {
    if (navigator.vibrate) navigator.vibrate(80);
    fill(t, { isbn }, true);
    say(`已掃到 ISBN ${isbn}，正在查書名…`);
    const info = await lookup(isbn);
    if (info.title) { fill(t, info, false); say(`已填入：${info.title}。請確認內容，其他欄位請自行填寫。`); }
    else say(`已填入 ISBN ${isbn}。這本書查不到書名，請自行填寫。`);
  }

  let stream = null, timer = null, zxReader = null, overlay = null;
  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
    if (zxReader) { try { zxReader.reset(); } catch (e) {} zxReader = null; }
    if (stream) { stream.getTracks().forEach(x => x.stop()); stream = null; }
    if (overlay) { overlay.remove(); overlay = null; }
  }

  function loadZxing() {
    return new Promise((ok, no) => {
      if (window.ZXing) return ok();
      const s = document.createElement('script'); s.src = 'vendor/zxing.min.js'; s.onload = ok; s.onerror = () => no(new Error('load'));
      document.head.append(s);
    });
  }

  async function start() {
    say('');
    const t = App.target();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { say('這個瀏覽器無法使用相機，請手動輸入 ISBN。', true); return; }
    overlay = document.createElement('div'); overlay.className = 'scan-overlay';
    overlay.innerHTML = '<div class="scan-box"><p class="scan-tip">把書背面的條碼放進框內（978 開頭的那一條）</p><div class="scan-view"><video playsinline muted autoplay></video><div class="scan-line"></div></div><button type="button" class="secondary scan-cancel">取消</button></div>';
    document.body.append(overlay);
    overlay.querySelector('.scan-cancel').addEventListener('click', stop);
    const video = overlay.querySelector('video');
    let done = false;
    const got = raw => {
      const code = String(raw || '').replace(/\D/g, '');
      if (done || !isIsbn13(code)) return;
      done = true; stop(); onCode(code, t);
    };
    try {
      const native = 'BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats().catch(() => [])).includes('ean_13');
      if (native) {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        video.srcObject = stream; await video.play().catch(() => {});
        const det = new BarcodeDetector({ formats: ['ean_13'] });
        timer = setInterval(async () => {
          if (video.readyState < 2) return;
          try { const r = await det.detect(video); if (r[0]) got(r[0].rawValue); } catch (e) {}
        }, 250);
      } else {
        await loadZxing();
        const hints = new Map(); hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.EAN_13]); hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
        zxReader = new ZXing.BrowserMultiFormatReader(hints);
        await zxReader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } }, audio: false }, video, (r) => { if (r) got(r.getText()); });
      }
    } catch (e) {
      stop();
      say(e && e.name === 'NotAllowedError' ? '沒有取得相機權限。請在瀏覽器允許使用相機，或手動輸入 ISBN。' : '無法開啟相機，請手動輸入 ISBN。', true);
    }
  }

  window.Scan = { isIsbn13, lookup, onCode };
  $('scan-btn').addEventListener('click', start);
})();
