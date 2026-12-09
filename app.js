(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const groups = ['台大二手書', '師大二手書', '台科大二手書', '北科大二手書'];
  const conditions = ['全新', '近全新', '良好', '普通', '有瑕疵'];
  const blank = () => ({ title: '', isbn: '', publisher: '', edition: '', condition: '良好', price: '', area: '', group: groups[0], note: '' });
  const defs = [
    ['title', '書名', 'text', '輸入書名'], ['isbn', 'ISBN', 'text', '輸入 ISBN'],
    ['publisher', '出版社', 'text', '輸入出版社'], ['edition', '版本／出版年份', 'text', '例如：第 3 版／2024'],
    ['condition', '書況', 'select', conditions], ['price', '售價', 'text', '例如：300元'],
    ['area', '交易地區', 'text', '例如：台北市'], ['group', '刊登 FB 社團', 'select', groups],
    ['note', '備註', 'textarea', '其他說明']
  ];
  const SELL_TEXT_ONLY = ['publisher', 'edition', 'price', 'area', 'note'];
  let mode = 'sell', page = 1, submitting = false, paywall = false;
  const PASS_KEY = 'mediabook-pass';
  const states = { sell: { books: [blank()], active: 0, mine: [] }, find: { books: [blank()], active: 0, mine: [] } };
  const state = () => states[mode];

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const display = (v, key) => String(v ?? '').trim() ? String(v) : key === 'note' ? '無' : '未填';
  const hasId = b => Boolean(b.title.trim() || b.isbn.trim());
  const fieldsFor = m => m === 'sell' ? defs : defs.slice(0, 2);
  const fmt = ts => new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(ts));
  // ---- 複製出去的文字（貼到 Facebook 用）----
  // 規則：沒填的欄位直接省略（不寫「未填」「無」）；不寫刊登時間（Facebook 貼文自己有發布時間，且複製與貼上的時間可能差很久）。
  // 網站畫面上的卡片仍照規格顯示「未填」與刊登時間，不受影響。
  const filled = (b, skip) => fieldsFor(b.mode).filter(([k]) => !(skip || []).includes(k) && String(b[k] ?? '').trim()).map(([k, l]) => `${l}：${b[k]}`);
  const head = m => m === 'sell' ? '【售書】' : '【找書】';
  const textFor = b => [head(b.mode), ...filled(b)].join('\n');
  // 一次送出的多本，合併成一則貼文；同一批若社團都一樣，只在最後寫一次
  const CIRCLED = ['①', '②', '③', '④', '⑤'];
  function textAll(list) {
    const mode = list[0].mode;
    const sameGroup = mode === 'sell' && list.every(b => b.group === list[0].group);
    const blocks = list.map((b, i) => { const lines = filled(b, sameGroup ? ['group'] : []); lines[0] = `${CIRCLED[i] || i + 1 + '.'} ${lines[0]}`; return lines.join('\n'); });
    const out = [`${head(mode)}共 ${list.length} 本`, '', blocks.join('\n\n')];
    if (sameGroup && String(list[0].group || '').trim()) out.push('', `刊登 FB 社團：${list[0].group}`);
    return out.join('\n');
  }

  function feedback(text, error) { const x = $('feedback'); x.textContent = text; x.hidden = !text; x.classList.toggle('error', !!error); }

  function renderBanner() {
    const b = $('mode-banner');
    if (Store.mode === 'local') {
      b.hidden = false;
      b.textContent = '試用版：目前資料只存在這台電腦的瀏覽器，其他人還看不到你刊登的書。';
      $('public-notice').hidden = true;
    } else {
      b.hidden = false;
      b.textContent = '試用版：請勿填寫姓名、電話、地址等個人資料。刊登內容會公開給所有人看到。';
    }
  }

  function renderTabs() {
    const s = state(), root = $('book-tabs'); root.replaceChildren();
    s.books.forEach((b, i) => {
      const t = el('button', '', `第 ${i + 1} 本`); t.type = 'button';
      t.setAttribute('role', 'tab'); t.setAttribute('aria-selected', String(i === s.active));
      t.addEventListener('click', () => { s.active = i; feedback(''); renderTabs(); renderFields(); });
      root.append(t);
    });
    if (s.books.length < 5) {
      const a = el('button', 'add', '＋'); a.type = 'button'; a.setAttribute('aria-label', '增加一本書');
      a.addEventListener('click', () => { s.books.push(blank()); s.active = s.books.length - 1; feedback(''); renderTabs(); renderFields(); });
      root.append(a);
    }
    $('book-hint').textContent = `點擊書籤切換填寫，最多 5 本（目前 ${s.books.length} 本）。`;
  }

  function renderFields() {
    const s = state(), b = s.books[s.active], root = $('form-fields'); root.replaceChildren();
    fieldsFor(mode).forEach(([key, label, type, opt]) => {
      const wrap = el('label', 'field' + (['title', 'note'].includes(key) ? ' full' : '')); wrap.htmlFor = `field-${key}`;
      wrap.append(el('span', '', label));
      const input = el(type === 'select' ? 'select' : type === 'textarea' ? 'textarea' : 'input');
      input.id = `field-${key}`; input.name = key;
      if (type === 'select') opt.forEach(v => { const o = el('option', '', v); o.value = v; input.append(o); });
      else { if (type === 'text') input.type = 'text'; input.placeholder = opt; }
      input.value = b[key];
      const sync = () => { b[key] = input.value; };
      input.addEventListener('input', sync); input.addEventListener('change', sync);
      wrap.append(input); root.append(wrap);
    });
  }

  function card(b, own) {
    const node = el('article', 'book-card'); node.dataset.id = b.id;
    node.append(el('h4', '', display(b.title, 'title')), el('p', 'kind', b.mode === 'sell' ? '賣書' : '找書'));
    const dl = el('dl');
    fieldsFor(b.mode).map(([k, l]) => [l, display(b[k], k)]).concat([['刊登時間', fmt(b.time)]])
      .forEach(([l, v]) => dl.append(el('dt', '', l), el('dd', '', v)));
    node.append(dl);
    if (own) { const c = el('button', 'secondary', '一鍵複製'); c.type = 'button'; c.addEventListener('click', () => copy(textFor(b))); node.append(c); }
    return node;
  }

  async function copy(text) {
    const out = $('copy-feedback');
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
      else { const a = el('textarea'); a.value = text; a.style.cssText = 'position:fixed;opacity:0'; document.body.append(a); a.select(); const ok = document.execCommand('copy'); a.remove(); if (!ok) throw Error('x'); }
      out.textContent = '已複製，可貼到 Facebook 社團。';
    } catch (e) { out.textContent = '瀏覽器未允許複製，請手動選取上方資料。'; }
    out.hidden = false;
  }

  function renderMine() {
    const s = state();
    $('private-result').hidden = !s.mine.length;
    $('result-count').textContent = `本次共送出 ${s.mine.length} 本。這是自己的送出結果。`;
    $('copy-all').hidden = s.mine.length < 2;
    $('copy-all').textContent = `複製全部（${s.mine.length} 本，合併成一則貼文）`;
    $('result-cards').replaceChildren(...s.mine.map(b => card(b, true)));
    $('copy-feedback').hidden = true;
  }

  async function renderPublic() {
    $('public-section').hidden = mode !== 'find';
    if (mode !== 'find') return;
    const r = await Store.list(page); page = r.page;
    const root = $('public-cards'); root.replaceChildren();
    if (!r.total) root.append(el('div', 'empty', '目前尚無刊登資料。'));
    else root.append(...r.items.map(b => card(b, false)));
    $('pagination').hidden = !r.total;
    $('prev').disabled = page === 1; $('next').disabled = page === r.totalPages;
    $('page-info').textContent = `第 ${page} / ${r.totalPages} 頁`;
  }

  // 月票驗證碼欄位：只有「收費開關打開」且在「賣書」時才出現；找書永遠不需要
  function renderPass() { $('pass-field').hidden = !(paywall && mode === 'sell'); }

  function renderMode() {
    document.querySelectorAll('[data-mode]').forEach(x => x.setAttribute('aria-selected', String(x.dataset.mode === mode)));
    $('mode-panel').setAttribute('aria-labelledby', `mode-${mode}`);
    $('form-title').textContent = mode === 'sell' ? '刊登書籍' : '尋找書籍';
    feedback(''); renderPass(); renderTabs(); renderFields(); renderMine(); renderPublic();
  }

  document.querySelectorAll('[data-mode]').forEach(t => t.addEventListener('click', () => { if (mode === t.dataset.mode) return; mode = t.dataset.mode; renderMode(); }));

  $('book-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (submitting) return;
    const s = state();
    // 有填其他欄位卻沒填書名／ISBN 的書籤：提醒，不默默丟掉
    const lost = s.books.findIndex(b => !hasId(b) && (mode === 'sell') && SELL_TEXT_ONLY.some(k => b[k].trim()));
    if (lost >= 0) { s.active = lost; renderTabs(); renderFields(); feedback(`第 ${lost + 1} 本有填資料但沒有書名或 ISBN，請補上書名或 ISBN。`, true); return; }
    const filled = s.books.filter(hasId);
    if (!filled.length) { feedback('請至少填寫書名或 ISBN。', true); return; }
    const items = filled.map(b => { const o = {}; fieldsFor(mode).forEach(([k]) => o[k] = b[k]); return o; });
    submitting = true; $('submit').disabled = true;
    try {
      const code = paywall && mode === 'sell' ? $('pass-code').value.trim() : '';
      const r = await Store.createBatch(mode, items, code);
      if (code) { try { localStorage.setItem(PASS_KEY, code); } catch (e) {} }
      s.mine = r.items; s.books = [blank()]; s.active = 0; page = 1;
      renderTabs(); renderFields(); renderMine(); renderPublic();
      feedback(`送出成功，共 ${r.items.length} 本書。${r.stored ? '' : '（瀏覽器儲存不可用，資料僅留在本次畫面。）'}`);
    } catch (err) {
      feedback(err && err.friendly ? `${err.message}（資料還在，可修改後再送出）` : '送出失敗，資料還在，請再試一次。', true);
      if (err && err.needPass && !$('pass-field').hidden) $('pass-code').focus();
    } finally { submitting = false; $('submit').disabled = false; }
  });
  $('copy-all').addEventListener('click', () => { const l = state().mine; if (l.length) copy(textAll(l)); });
  $('prev').addEventListener('click', () => { page--; renderPublic(); });
  $('next').addEventListener('click', () => { page++; renderPublic(); });

  // 給掃描功能用：拿到「現在這一本」，掃完把資料填回那一本
  window.App = {
    target() { const s = state(), d = s.books[s.active], m = mode; return { draft: d, mode: m, isActive: () => mode === m && state().books[state().active] === d }; },
    refresh() { renderFields(); }
  };

  try { $('pass-code').value = localStorage.getItem(PASS_KEY) || ''; } catch (e) {}
  renderBanner(); renderMode();
  Store.config().then(c => { paywall = !!(c && c.paywall); renderPass(); });
})();
