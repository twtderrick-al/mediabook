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

  // 掃到的不是 ISBN 時，告訴使用者「讀到了什麼、為什麼不行」，而不是默默沒反應
  function explain(raw) {
    const d = String(raw || '').replace(/\D/g, '');
    if (/^97[89]\d{10}$/.test(d)) return `讀到 ${d}，但檢查碼不對，可能沒掃清楚，請再掃一次。`;
    if (d.length === 13) return `讀到條碼 ${d}，但它不是 ISBN（ISBN 是 978 或 979 開頭）。請改掃書背面標示「ISBN」的那一條。`;
    return `讀到 ${String(raw).slice(0, 30)}，這不是 ISBN 條碼。請改掃書背面 978 開頭、13 位數的那一條。`;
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

  const IN_APP = /Line\/|FBAN|FBAV|Instagram|MicroMessenger|; wv\)/i.test(navigator.userAgent);
  const VIDEO_CONSTRAINTS = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false };

  async function start() {
    say('');
    const t = App.target();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      say('這個瀏覽器無法使用相機' + (IN_APP ? '（你可能是在 LINE／Facebook 裡開啟的，請改用 Safari 或 Chrome 開啟）' : '') + '。請改按「改用拍照辨識」，或手動輸入 ISBN。', true); return;
    }
    overlay = document.createElement('div'); overlay.className = 'scan-overlay';
    overlay.innerHTML = '<div class="scan-box"><p class="scan-tip">把書背面「978 開頭」的條碼放進框內，距離約 10–15 公分，光線要足</p><div class="scan-view"><video playsinline muted autoplay></video><div class="scan-line"></div></div><p class="scan-status small">正在開啟相機…</p><label class="secondary scan-photo-in" for="scan-photo">🖼 掃不到？改用拍照辨識</label><button type="button" class="secondary scan-cancel">取消</button></div>';
    document.body.append(overlay);
    overlay.querySelector('.scan-cancel').addEventListener('click', stop);
    const video = overlay.querySelector('video'); video.muted = true; video.setAttribute('playsinline', '');
    const status = overlay.querySelector('.scan-status');
    let done = false, hintTimer = null, frames = 0, lastErr = '', lastSeen = '';
    const got = raw => {
      if (done) return;
      const code = String(raw || '').replace(/\D/g, '');
      if (!isIsbn13(code)) { lastSeen = explain(raw); if (status.isConnected) status.textContent = lastSeen; return; }
      done = true; clearTimeout(hintTimer); stop(); onCode(code, t);
    };
    // 相機開起來後：顯示實際解析度、嘗試連續對焦；10 秒讀不到就提示改用拍照
    const afterOpen = () => {
      setTimeout(() => {
        const tr = video.srcObject && video.srcObject.getVideoTracks && video.srcObject.getVideoTracks()[0];
        if (!tr || !status.isConnected) return;
        try { tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {}); } catch (e) {}
        const st = tr.getSettings ? tr.getSettings() : {};
        status.textContent = '相機已開啟' + (st.width ? `（${st.width}×${st.height}）` : '') + '，掃描中…';
      }, 900);
      const tick = setInterval(() => {
        if (!status.isConnected || done) { clearInterval(tick); return; }
        if (lastSeen) return;
        const tr = video.srcObject && video.srcObject.getVideoTracks && video.srcObject.getVideoTracks()[0];
        const st = tr && tr.getSettings ? tr.getSettings() : {};
        status.textContent = '相機已開啟' + (st.width ? `（${st.width}×${st.height}）` : '') + `，已分析 ${frames} 張畫面，還沒讀到 ISBN` + (lastErr ? `（${lastErr}）` : '') + (frames === 0 ? '。畫面沒有送進來分析，請改用拍照辨識' : '');
      }, 1000);
      hintTimer = setTimeout(() => { if (status.isConnected) status.textContent = '還是讀不到？請把條碼拉近或調整角度，或按「取消」後改用「改用拍照辨識」。'; }, 10000);
    };
    try {
      const native = 'BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats().catch(() => [])).includes('ean_13');
      if (native) {
        stream = await navigator.mediaDevices.getUserMedia(VIDEO_CONSTRAINTS);
        video.srcObject = stream; await video.play().catch(() => {});
        const supported = await BarcodeDetector.getSupportedFormats().catch(() => ['ean_13']);
        const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'].filter(f => supported.includes(f)) });
        timer = setInterval(async () => {
          if (video.readyState < 2) return;
          frames++;
          try { const r = await det.detect(video); if (r.length) { const hit = r.find(b => isIsbn13(String(b.rawValue).replace(/\D/g, ''))) || r[0]; got(hit.rawValue); } } catch (e) { lastErr = (e && (e.name + ': ' + e.message)) || 'error'; }
        }, 250);
      } else {
        await loadZxing();
        const hints = new Map(); hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.EAN_13, ZXing.BarcodeFormat.EAN_8, ZXing.BarcodeFormat.UPC_A, ZXing.BarcodeFormat.CODE_128, ZXing.BarcodeFormat.CODE_39, ZXing.BarcodeFormat.QR_CODE]);
        // 注意：即時鏡頭不可加 TRY_HARDER，實測會讓連續畫面全部讀不到（靜態照片則沒問題）
        zxReader = new ZXing.BrowserMultiFormatReader(hints, 250);
        await zxReader.decodeFromConstraints(VIDEO_CONSTRAINTS, video, (r, err) => { frames++; if (r) got(r.getText()); else if (err && err.name && !/NotFound|Checksum|Format/.test(err.name)) lastErr = err.name + ': ' + (err.message || ''); });
      }
      afterOpen();
    } catch (e) {
      stop();
      const inApp = IN_APP ? '（你可能是在 LINE／Facebook 裡開啟的，請改用 Safari 或 Chrome 開啟）' : '';
      say((e && e.name === 'NotAllowedError' ? '沒有取得相機權限，請在瀏覽器允許使用相機' : '無法開啟相機') + inApp + '。也可以改按「改用拍照辨識」，或手動輸入 ISBN。', true);
    }
  }

  // ---------- 改用拍照辨識：用手機內建相機拍一張，再從照片裡找條碼 ----------
  const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('img')); i.src = src; });
  async function decodeFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImg(url);
      const tries = []; window.__scanSeen = null;
      // 原圖與縮小版（照片太大時，縮小反而更容易讀）
      for (const w of [Math.min(img.naturalWidth, 2000), 1400, 900]) {
        const sc = Math.min(1, w / img.naturalWidth), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * sc); c.height = Math.round(img.naturalHeight * sc);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); tries.push(c);
      }
      if ('BarcodeDetector' in window) {
        const supported = await BarcodeDetector.getSupportedFormats().catch(() => ['ean_13']);
        const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'].filter(f => supported.includes(f)) });
        for (const c of tries) { try { const r = await det.detect(c); const hit = r.find(b => isIsbn13(String(b.rawValue))); if (hit) return hit.rawValue; if (r[0]) window.__scanSeen = r[0].rawValue; } catch (e) {} }
      }
      await loadZxing();
      const hints = new Map(); hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.EAN_13, ZXing.BarcodeFormat.EAN_8, ZXing.BarcodeFormat.UPC_A, ZXing.BarcodeFormat.CODE_128, ZXing.BarcodeFormat.CODE_39, ZXing.BarcodeFormat.QR_CODE]); hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
      const rd = new ZXing.BrowserMultiFormatReader(hints);
      for (const c of tries) {
        try { const r = await rd.decodeFromImageElement(await loadImg(c.toDataURL('image/png'))); const code = r.getText(); if (isIsbn13(code)) return code; window.__scanSeen = code; } catch (e) {}
      }
      return null;
    } finally { URL.revokeObjectURL(url); }
  }
  async function onPhoto(ev) {
    const f = ev.target.files && ev.target.files[0]; ev.target.value = '';
    stop();
    if (!f) return;
    const t = App.target();
    say('正在從照片找條碼…');
    const code = await decodeFile(f).catch(() => null);
    if (code) onCode(code, t);
    else if (window.__scanSeen) say(explain(window.__scanSeen), true);
    else say('照片裡讀不到任何條碼。請拍清楚一點（條碼填滿畫面、不反光、對焦清楚），或手動輸入 ISBN。', true);
  }

  window.Scan = { isIsbn13, lookup, onCode, decodeFile };
  $('scan-btn').addEventListener('click', start);
  $('scan-photo').addEventListener('change', onPhoto);
})();
