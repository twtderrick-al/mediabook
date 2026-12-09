/*
 * 資料存取層（整個網站只有這一個檔案碰「資料存在哪裡」）。
 * 有 config.js → 連到共用資料庫（所有人看得到）；沒有 → 只存在這台瀏覽器（試用）。
 * 介面：Store.mode / Store.list(page) / Store.createBatch(mode, items)
 */
(function () {
  'use strict';
  const PAGE_SIZE = 15;
  const cfg = window.APP_CONFIG;

  // ---------- 共用資料庫（Supabase） ----------
  function shared() {
    const H = { apikey: cfg.key, Authorization: 'Bearer ' + cfg.key, 'Content-Type': 'application/json' };
    const toItem = r => ({
      id: r.id, mode: r.mode, title: r.title, isbn: r.isbn, publisher: r.publisher, edition: r.edition,
      condition: r.book_condition, price: r.price, area: r.area, group: r.facebook_group, note: r.note,
      time: new Date(r.created_at).getTime()
    });
    return {
      mode: 'shared', PAGE_SIZE,
      async list(page) {
        const get = async p => {
          const from = (p - 1) * PAGE_SIZE;
          const res = await fetch(`${cfg.url}/rest/v1/book_listings?select=*&order=created_at.desc,batch_pos.asc,id.asc`, {
            headers: { ...H, Range: `${from}-${from + PAGE_SIZE - 1}`, 'Range-Unit': 'items', Prefer: 'count=exact' }
          });
          if (!res.ok && res.status !== 416) throw new Error('讀取失敗');
          const total = Number((res.headers.get('Content-Range') || '*/0').split('/')[1]) || 0;
          return { total, items: res.status === 416 ? [] : (await res.json()).map(toItem) };
        };
        let p = Math.max(1, page), r = await get(p);
        const totalPages = Math.max(1, Math.ceil(r.total / PAGE_SIZE));
        if (p > totalPages) { p = totalPages; r = await get(p); }
        return { page: p, totalPages, total: r.total, items: r.items };
      },
      // 現在要不要收費（賣書需不需要月票驗證碼）；讀不到就當作不收費，不擋使用者
      async config() {
        try { const r = await fetch(`${cfg.url}/rest/v1/rpc/public_config`, { method: 'POST', headers: H, body: '{}' }); if (r.ok) return await r.json(); } catch (e) {}
        return { paywall: false };
      },
      async createBatch(mode, items, code) {
        if (!Array.isArray(items) || items.length < 1 || items.length > 5) throw new Error('一次只能送出 1 到 5 本');
        const body = { p_mode: mode, p_items: items };
        if (code) body.p_code = code;
        const res = await fetch(`${cfg.url}/rest/v1/rpc/create_listings`, {
          method: 'POST', headers: H, body: JSON.stringify(body)
        });
        if (!res.ok) {
          // 資料庫的拒絕原因（太頻繁、含網址連結…）是寫給使用者看的中文，直接顯示
          let msg = '', code402 = false;
          try { const j = await res.json(); if (j && (j.code === 'PT429' || j.code === 'PT400' || j.code === 'PT402') && j.message) { msg = j.message; code402 = j.code === 'PT402'; } } catch (e) {}
          const err = new Error(msg || '送出失敗'); err.friendly = !!msg; err.needPass = code402; throw err;
        }
        return { items: (await res.json()).map(toItem), stored: true };
      }
    };
  }

  // ---------- 只存在這個瀏覽器（備用） ----------
  function local() {
    const KEY = 'mediabook-v01-listings';
    let memory = [];
    const load = () => {
      try {
        const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
        if (Array.isArray(raw)) return raw.filter(x => x && typeof x.id === 'string' && (x.mode === 'sell' || x.mode === 'find') && Number.isFinite(x.time));
      } catch (e) {}
      return memory;
    };
    const save = all => { memory = all; try { localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch (e) { return false; } };
    return {
      mode: 'local', PAGE_SIZE,
      async config() { return { paywall: false }; },
      async list(page) {
        const all = load(), totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
        const p = Math.min(Math.max(1, page), totalPages);
        return { page: p, totalPages, total: all.length, items: all.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE) };
      },
      async createBatch(mode, items) {
        if (!Array.isArray(items) || items.length < 1 || items.length > 5) throw new Error('一次只能送出 1 到 5 本');
        const time = Date.now();
        const made = items.map((b, i) => ({ ...b, mode, time, id: (crypto.randomUUID ? crypto.randomUUID() : time + '-' + i + '-' + Math.random().toString(36).slice(2)) }));
        return { items: made, stored: save([...made, ...load()]) };
      }
    };
  }

  window.Store = cfg && cfg.url && cfg.key ? shared() : local();
})();
