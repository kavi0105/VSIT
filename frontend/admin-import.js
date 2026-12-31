// Admin panel: Bulk Product Import (upload → dry-run preview → edit/select → import as drafts → publish).
// Uses globals from admin.html: API, token, toast(), esc(), CATEGORIES, loadProducts(), loadDashboard().
(function () {
  const S = { job: null, offset: 0, limit: 50, total: 0, poll: null, files: [], cats: [], items: [] };
  const auth = () => ({ Authorization: 'Bearer ' + token });
  const FLAG_TEXT = {
    'model-missing': 'No model / part no.', 'brand-unknown': 'Brand unknown', 'category-uncertain': 'Category uncertain', 'category-from-context': 'Category from file context',
    'conflicting-prices': 'Conflicting prices', 'possible-duplicate': 'Possible duplicate', 'possible-duplicate-row-different-price': 'Repeated row, different price',
    'possible-existing-match': 'May match existing product', 'ocr-extracted-verify': 'OCR – verify', 'no-price-in-source': 'No price in list',
    'suspicious-price': 'Suspicious price', 'model-may-be-truncated': 'Model may be truncated', 'supplier-unknown': 'Supplier unknown',
    'missing-image': 'No image', 'web-image-verify-rights': 'Web image – check rights', 'low-resolution-image': 'Low-res image',
    'model-derived-from-name': 'Model taken from name', 'same-model-different-part-number': 'Same model, other part no.',
    'price-list-date-unknown': 'Price-list date unknown', 'currency-not-lkr': 'Currency not LKR', 'supplier-inferred-from-related-file': 'Supplier inferred',
    'missing-specifications': 'Few specs', 'vat-status-not-stated': 'VAT not stated', 'price-changed': 'Price changed', 'generic-image-removed': 'Generic image removed',
  };
  const INFO_FLAGS = new Set(['missing-specifications', 'vat-status-not-stated', 'category-from-context', 'generic-image-removed', 'price-changed']);
  const TIER = { dealer: 'Dealer', wholesale: 'Wholesale', mrp: 'MRP', list: 'List', selling: 'Selling' };
  const VAT = { excl: '+VAT', incl: 'incl. VAT', unstated: 'VAT ?' };
  const rs = v => 'Rs ' + Number(v).toLocaleString('en-LK', { maximumFractionDigits: 2 });
  const $ = id => document.getElementById(id);

  async function api(path, opts = {}) {
    const r = await fetch(API + '/admin/import' + path, { ...opts, headers: { ...auth(), ...(opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) } });
    const ct = r.headers.get('content-type') || '';
    const d = ct.includes('json') ? await r.json() : await r.blob();
    if (!r.ok) throw new Error((d && d.error) || `HTTP ${r.status}`);
    return d;
  }

  function tab(name) {
    document.querySelectorAll('.bi-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.bi-panel').forEach(p => { p.style.display = p.id === 'bi-' + name ? '' : 'none'; });
    if (name === 'history') loadHistory();
    if (name === 'settings') loadSettings();
    if (name === 'new') loadFolder();
  }

  let opened = false;
  function open() {
    if (opened) return; opened = true;
    if (window.CATEGORIES && CATEGORIES.length) setCategories(CATEGORIES); else api('/categories').then(setCategories).catch(() => {});
    initDrop();
    loadFolder();
  }

  function setCategories(cats) {
    S.cats = cats;
    const o = cats.map(c => `<option value="${c.slug}">${c.icon} ${esc(c.name)}</option>`).join('');
    $('biCat').innerHTML = '<option value="">All categories</option>' + o;
    $('biECat').innerHTML = o;
  }
  function fillSubs(selId, cat, value) {
    const c = S.cats.find(x => x.slug === cat);
    $(selId).innerHTML = (c ? c.subs : []).map(s => `<option ${s === value ? 'selected' : ''}>${esc(s)}</option>`).join('');
  }

  // ── upload ────────────────────────────────────────
  function initDrop() {
    const dz = $('biDrop'), inp = $('biFiles');
    ['dragenter', 'dragover'].forEach(e => dz.addEventListener(e, ev => { ev.preventDefault(); dz.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(e => dz.addEventListener(e, ev => { ev.preventDefault(); dz.classList.remove('over'); }));
    dz.addEventListener('drop', ev => addFiles(ev.dataTransfer.files));
    inp.addEventListener('change', () => { addFiles(inp.files); inp.value = ''; });
  }
  const OK_EXT = /\.(pdf|xlsx|xlsm|xls|csv|jpe?g|png|webp)$/i;
  function addFiles(list) {
    for (const f of list) {
      if (!OK_EXT.test(f.name)) { toast(`⚠️ Skipped ${f.name} (unsupported type)`); continue; }
      if (f.size > 60 * 1024 * 1024) { toast(`⚠️ Skipped ${f.name} (over 60 MB)`); continue; }
      if (!S.files.some(x => x.name === f.name && x.size === f.size)) S.files.push(f);
    }
    renderFiles();
  }
  function renderFiles() {
    $('biFileList').innerHTML = S.files.map((f, i) => `<tr><td>📄 ${esc(f.name)}</td><td>${(f.size / 1024 / 1024).toFixed(2)} MB</td>
      <td><input class="bi-inp" style="width:220px" placeholder="Supplier (optional override)" data-i="${i}" id="biSup${i}"></td>
      <td><button class="btn-sm btn-del" onclick="BulkImport.removeFile(${i})">✕</button></td></tr>`).join('');
  }
  function removeFile(i) { S.files.splice(i, 1); renderFiles(); }
  async function upload() {
    if (!S.files.length) { toast('⚠️ Add files first'); return; }
    const fd = new FormData();
    const overrides = {};
    S.files.forEach((f, i) => { fd.append('files', f, f.name); const v = ($('biSup' + i) || {}).value; if (v) overrides[f.name.replace(/[^\w.\- ()&]+/g, '_')] = v.trim(); });
    fd.append('supplierOverrides', JSON.stringify(overrides));
    try {
      toast('⬆️ Uploading…');
      const job = await api('/jobs/upload', { method: 'POST', body: fd });
      S.files = []; renderFiles();
      openJob(job.id);
    } catch (e) { toast('❌ ' + e.message); }
  }

  // ── /price-lists folder ───────────────────────────
  async function loadFolder() {
    try {
      const files = await api('/price-lists');
      $('biFolder').innerHTML = files.length ? files.map(f => `<tr><td><input type="checkbox" class="bi-folder-cb" value="${esc(f.name)}" checked></td>
        <td>${esc(f.name)}</td><td>${(f.size / 1024 / 1024).toFixed(2)} MB</td><td>${new Date(f.modified).toLocaleDateString()}</td>
        <td><input class="bi-inp bi-folder-sup" style="width:200px" data-name="${esc(f.name)}" placeholder="auto-detect"></td></tr>`).join('')
        : '<tr><td colspan="5" style="color:#64748b">No files in /price-lists</td></tr>';
    } catch (e) { $('biFolder').innerHTML = `<tr><td colspan="5" style="color:#f87171">${esc(e.message)}</td></tr>`; }
  }
  async function scan() {
    const files = [...document.querySelectorAll('.bi-folder-cb')].filter(c => c.checked).map(c => c.value);
    if (!files.length) { toast('⚠️ Select at least one file'); return; }
    const supplierOverrides = {};
    document.querySelectorAll('.bi-folder-sup').forEach(i => { if (i.value.trim()) supplierOverrides[i.dataset.name] = i.value.trim(); });
    try { const job = await api('/jobs/scan', { method: 'POST', body: JSON.stringify({ files, supplierOverrides }) }); openJob(job.id); }
    catch (e) { toast('❌ ' + e.message); }
  }

  // ── job view ──────────────────────────────────────
  async function openJob(id) {
    tab('job');
    $('biJobEmpty').style.display = 'none'; $('biJob').style.display = '';
    S.offset = 0;
    clearInterval(S.poll);
    await refreshJob(id);
  }
  async function refreshJob(id) {
    let job;
    try { job = await api('/jobs/' + id); } catch (e) { toast('❌ ' + e.message); return; }
    const prevStatus = S.job && S.job.id === id ? S.job.status : null;
    S.job = job;
    renderJob(job);
    const running = ['queued', 'extracting', 'committing'].includes(job.status) || (job.imageRetry && job.imageRetry.status === 'running');
    clearInterval(S.poll);
    if (running) S.poll = setInterval(() => refreshJob(id), 1500);
    if (!running && (prevStatus !== job.status || !S.items.length) && ['preview', 'committed', 'rolled-back'].includes(job.status)) items(S.offset);
    if (prevStatus === 'committing' && job.status === 'committed') { toast('✅ Imported as drafts — review and publish them in Products'); loadProducts(); loadDashboard(); }
  }
  function renderJob(job) {
    $('biJobTitle').textContent = `Import ${job.id}`;
    const st = $('biJobStatus');
    st.textContent = job.status;
    st.className = 'badge ' + ({ preview: 'confirmed', committed: 'delivered', failed: 'cancelled', 'rolled-back': 'cancelled' }[job.status] || 'pending');
    $('biJobMeta').textContent = `${job.source === 'upload' ? 'Uploaded' : '/price-lists folder'} · ${job.files.length} file(s) · started ${new Date(job.createdAt).toLocaleString()} by ${job.createdBy || '—'}${job.committedAt ? ' · imported ' + new Date(job.committedAt).toLocaleString() : ''}`;
    const p = job.progress || {};
    const pct = job.status === 'preview' || job.status === 'committed' ? 100 : p.total ? Math.round((p.done / p.total) * 100) : 5;
    $('biProgressBar').style.width = pct + '%';
    $('biProgressMsg').textContent = (p.message || '') + (job.imageRetry ? ` · image retry: ${job.imageRetry.status}${job.imageRetry.fixed !== undefined ? ` (${job.imageRetry.fixed}/${job.imageRetry.attempted} fixed)` : ''}${job.imageRetry.note ? ' — ' + job.imageRetry.note : ''}` : '') + (job.error ? ' · ERROR: ' + job.error : '');
    const A = [];
    A.push(`<button class="btn-sm btn-edit" onclick="BulkImport.exportJob('csv')">⬇️ CSV</button>`, `<button class="btn-sm btn-edit" onclick="BulkImport.exportJob('xlsx')">⬇️ Excel</button>`);
    if (job.status === 'preview') {
      A.push(`<button class="btn-sm btn-edit" onclick="BulkImport.recalc()">🧮 Recalculate prices</button>`);
      A.push(`<button class="btn-sm btn-del" onclick="BulkImport.discard()">🗑 Discard preview</button>`);
      A.push(`<button class="btn-add" onclick="BulkImport.commit()">📥 Import ${job.selectedCount} selected as drafts</button>`);
    }
    if (job.status === 'committed') {
      A.push(`<button class="btn-sm btn-edit" onclick="BulkImport.retryImages()">🖼️ Retry images</button>`);
      A.push(`<button class="btn-sm btn-del" onclick="BulkImport.rollback()">↩️ Roll back import</button>`);
    }
    $('biJobActions').innerHTML = A.join('');
    // report
    const r = job.report || {};
    const card = (label, v, sub) => `<div class="stat-card"><div class="label">${label}</div><div class="value small">${v ?? '—'}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
    $('biReport').innerHTML = job.report ? [
      card('Files processed', `${r.filesProcessed}/${r.totalFiles}`, `${r.filesFailed} failed · ${r.ocrFiles} via OCR`),
      card('Products identified', r.productsIdentified, `${r.uniqueProducts} unique · ${r.duplicatesMerged} duplicates merged`),
      card('New / existing', `${r.newProducts} / ${r.existingProducts}`, `${r.productsWithPriceChanges} with price changes`),
      card('Images', r.productsWithEmbeddedImages, `${r.imagesExtracted} extracted · ${r.missingImages} products without${r.imagesDownloaded ? ` · ${r.imagesDownloaded} downloaded` : ''}${r.placeholders ? ` · ${r.placeholders} placeholders` : ''}`),
      card('Needs review', r.needsReview, `${r.conflictingPrices} price conflicts · ${r.possibleDuplicates} possible duplicates`),
      card('Missing data', r.missingSpecifications, `few specs · ${r.noPrice} without price`),
      card('Suppliers compared', r.multiSupplier, 'products offered by 2+ suppliers'),
      r.created !== undefined ? card('Imported (drafts)', r.created + r.updated, `${r.created} new · ${r.updated} updated · ${r.failedImports} failed`) : '',
    ].join('') : '';
    $('biJobFiles').innerHTML = job.files.map(f => `<tr><td>${esc(f.originalName)}</td>
      <td><span class="badge ${f.status === 'done' ? 'in' : f.status === 'failed' ? 'out' : 'pending'}">${f.status}</span></td>
      <td>${esc(f.meta ? f.meta.supplier : '')}${f.meta && f.meta.supplierSource ? `<br><small style="color:#64748b">${esc(f.meta.supplierSource)}</small>` : ''}</td>
      <td>${esc(f.meta ? (f.meta.priceListDate || f.meta.priceListDateText || '?') : '')}${f.meta && f.meta.priceListDateConfidence && f.meta.priceListDateConfidence !== 'stated' ? `<br><small style="color:#64748b">${esc(f.meta.priceListDateConfidence)}</small>` : ''}</td>
      <td>${f.stats ? f.stats.records : ''}${f.stats && f.stats.ocrPages ? `<br><small style="color:#fbbf24">OCR${f.stats.ocrConfidence ? ' ' + Math.round(f.stats.ocrConfidence) + '%' : ''}</small>` : ''}</td>
      <td>${f.stats ? f.stats.imagesExtracted : ''}</td>
      <td style="font-size:.72rem;color:#94a3b8;max-width:380px">${esc(f.error || '')}${f.stats ? esc((f.stats.warnings || []).slice(0, 4).join(' · ')) : ''}${f.meta && f.meta.flags.length ? `<br>${f.meta.flags.map(x => `<span class="bi-flag">${esc(FLAG_TEXT[x] || x)}</span>`).join('')}` : ''}</td></tr>`).join('');
    const sel = $('biSupplier'); const cur = sel.value;
    sel.innerHTML = '<option value="">All suppliers</option>' + (job.suppliers || []).map(s => `<option ${s === cur ? 'selected' : ''}>${esc(s)}</option>`).join('');
    $('biSelCount').textContent = `${job.selectedCount} of ${job.itemCount} selected`;
  }

  async function items(offset) {
    if (!S.job) return;
    S.offset = Math.max(0, offset || 0);
    const q = new URLSearchParams({ offset: S.offset, limit: S.limit, filter: $('biFilter').value, cat: $('biCat').value, supplier: $('biSupplier').value, search: $('biSearch').value });
    try {
      const d = await api(`/jobs/${S.job.id}/items?${q}`);
      S.total = d.total; S.items = d.items;
      renderItems();
    } catch (e) { toast('❌ ' + e.message); }
  }
  function page(dir) { const n = S.offset + dir * S.limit; if (n < 0 || n >= S.total) return; items(n); }

  function pricesHtml(x) {
    const act = x.offers.filter(o => o.status === 'active' || o.status === 'duplicate');
    if (!act.length) return '<span style="color:#f87171">no price</span>';
    return act.map(o => {
      const parts = [];
      for (const [t, v] of Object.entries(o.prices)) for (const [vat, val] of Object.entries(v)) parts.push(`${TIER[t] || t} <b>${rs(val)}</b> <small>${VAT[vat]}</small>`);
      return `<div class="bi-prices" title="${esc(o.sourceFile + (o.alsoIn && o.alsoIn.length ? ' (also in ' + o.alsoIn.join(', ') + ')' : ''))}"><u>${esc(o.supplier)}</u> ${esc(o.priceListDate || o.priceListDateText || '')}<br>${parts.join('<br>') || '—'}</div>`;
    }).join('<hr style="border-color:#1e2130;margin:4px 0">')
      + (x.offers.some(o => o.status === 'superseded') ? `<div class="bi-prices" style="opacity:.6">${x.offers.filter(o => o.status === 'superseded').length} older list(s) superseded</div>` : '')
      + ((x.priceChanges || []).length ? `<div class="bi-prices" style="color:#fbbf24">${x.priceChanges.map(c => `${TIER[c.tier] || c.tier}: ${rs(c.old)} → ${rs(c.new)}`).join('<br>')}</div>` : '')
      + ((x.priceConflicts || []).length ? `<div class="bi-prices" style="color:#f87171">⚠ ${x.priceConflicts.map(c => `${TIER[c.tier] || c.tier}: ${c.values.map(rs).join(' vs ')}`).join('<br>')}</div>` : '');
  }

  function renderItems() {
    const editable = S.job.status === 'preview';
    $('biPageInfo').textContent = S.total ? `${S.offset + 1}–${Math.min(S.offset + S.limit, S.total)} of ${S.total}` : 'No items';
    $('biItems').innerHTML = S.items.map(x => {
      const img = x.images[0] ? `<img src="${esc(x.images[0].url)}" alt="" loading="lazy">${x.images.length > 1 ? `<br><small style="color:#64748b">+${x.images.length - 1}</small>` : ''}` : '<span style="color:#64748b;font-size:.7rem">no image</span>';
      const cp = x.computedPrice || {};
      const sell = x.manualPrice ? `<b>${rs(x.manualPrice)}</b><br><small style="color:#4ade80">manual (approved)</small>`
        : cp.price ? `<b>${rs(cp.price)}</b><br><small style="color:#818cf8">${esc(cp.rule || '')}</small>` : `<small style="color:#64748b">${esc(cp.reason || 'Contact for Price')}</small>`;
      const existing = x.existingProductId ? `<br><small style="color:#818cf8">matches #${x.existingProductId} ${esc(x.existingName || '')} (by ${esc(x.matchedBy)})${x.existingPriceConfirmed ? ' · its confirmed price is kept' : ''}</small>` : x.possibleExisting ? `<br><small style="color:#fbbf24">similar to #${x.possibleExisting.id} ${esc(x.possibleExisting.name)}</small>` : '';
      return `<tr style="${x.selected && x.action !== 'skip' ? '' : 'opacity:.55'}">
        <td><input type="checkbox" ${x.selected ? 'checked' : ''} ${editable ? '' : 'disabled'} onchange="BulkImport.patch('${x.id}',{selected:this.checked})"></td>
        <td>${img}</td>
        <td style="max-width:320px"><b>${esc(x.title)}</b><br><small style="color:#94a3b8">${esc([x.brand, x.model, x.partNumber, x.sku].filter(Boolean).join(' · '))}</small>
          ${Object.keys(x.variant || {}).length ? `<br><small style="color:#64748b">${esc(Object.entries(x.variant).map(([k, v]) => `${k}: ${v}`).join(' · '))}</small>` : ''}${existing}
          ${x.commitError ? `<br><small style="color:#f87171">❌ ${esc(x.commitError)}</small>` : ''}${x.committedProductId ? `<br><small style="color:#4ade80">→ product #${x.committedProductId}</small>` : ''}</td>
        <td>${editable ? `<select class="bi-inp" style="width:150px" onchange="BulkImport.patch('${x.id}',{cat:this.value})">${S.cats.map(c => `<option value="${c.slug}" ${c.slug === x.cat ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>` : esc(x.cat)}
          <br><small style="color:#64748b">${esc(x.subcategory)}</small></td>
        <td>${pricesHtml(x)}</td>
        <td>${sell}${editable ? `<br><input class="bi-inp" type="number" min="0" placeholder="manual price" value="${x.manualPrice || ''}" onchange="BulkImport.patch('${x.id}',{manualPrice:this.value})">` : ''}</td>
        <td>${editable ? `<select class="bi-inp" style="width:95px" onchange="BulkImport.patch('${x.id}',{action:this.value})">
            <option value="new" ${x.action === 'new' ? 'selected' : ''}>New</option>
            ${x.existingProductId ? `<option value="update" ${x.action === 'update' ? 'selected' : ''}>Update</option>` : ''}
            <option value="skip" ${x.action === 'skip' ? 'selected' : ''}>Skip</option></select>` : esc(x.action)}</td>
        <td style="max-width:200px">${x.flags.map(f => `<span class="bi-flag ${INFO_FLAGS.has(f) ? 'info' : ''}">${esc(FLAG_TEXT[f] || f)}</span>`).join('')}</td>
        <td>${editable ? `<button class="btn-sm btn-edit" onclick="BulkImport.editItem('${x.id}')">✏️</button>` : ''}</td></tr>`;
    }).join('');
  }

  async function patch(itemId, p) {
    try {
      const d = await api(`/jobs/${S.job.id}/items`, { method: 'PATCH', body: JSON.stringify({ patches: [{ itemId, ...p }] }) });
      const i = S.items.findIndex(x => x.id === itemId);
      if (i >= 0 && d.items[0]) S.items[i] = d.items[0];
      S.job.selectedCount = d.selectedCount;
      $('biSelCount').textContent = `${d.selectedCount} of ${S.job.itemCount} selected`;
      renderItems(); renderJob(S.job);
    } catch (e) { toast('❌ ' + e.message); }
  }
  async function selectAll(on) {
    try {
      const body = { selected: on, filter: $('biFilter').value, cat: $('biCat').value, supplier: $('biSupplier').value, search: $('biSearch').value };
      const d = await api(`/jobs/${S.job.id}/select`, { method: 'POST', body: JSON.stringify(body) });
      S.job.selectedCount = d.selectedCount;
      toast(`${on ? '☑' : '☐'} ${d.changed} items`);
      renderJob(S.job); items(S.offset);
    } catch (e) { toast('❌ ' + e.message); }
  }

  function editItem(id) {
    const x = S.items.find(i => i.id === id);
    if (!x) return;
    $('biEId').value = id;
    $('biETitle').value = x.title || '';
    $('biEBrand').value = x.brand || ''; $('biEModel').value = x.model || ''; $('biEPart').value = x.partNumber || ''; $('biESku').value = x.sku || '';
    $('biECat').value = x.cat; fillSubs('biESub', x.cat, x.subcategory);
    $('biEWarranty').value = x.warranty || ''; $('biEStock').value = x.stockStatus || '';
    $('biEPrice').value = x.manualPrice || '';
    const sups = [...new Set(x.offers.map(o => o.supplier))];
    $('biEPrefSup').innerHTML = '<option value="">(use settings)</option>' + sups.map(s => `<option ${s === x.preferredSupplier ? 'selected' : ''}>${esc(s)}</option>`).join('');
    $('biEShort').value = x.shortDescription || '';
    $('biESpecs').value = (x.specs || []).map(s => `${s.key}: ${s.value}`).join('\n');
    $('biEPage').value = x.officialPageUrl || '';
    $('biEInfo').innerHTML = `Sources: ${x.sourceRefs.map(s => esc(`${s.file}${s.sheet ? ' [' + s.sheet + ']' : ''}${s.page ? ' p.' + s.page : ''}${s.row ? ' row ' + s.row : ''}`)).join('; ')}`
      + (x.features.length ? `<br>Supplier description: ${esc(x.features.join(' | ')).slice(0, 600)}` : '')
      + ((x.specConflicts || []).length ? `<br><span style="color:#fbbf24">Spec conflicts: ${esc(x.specConflicts.map(c => `${c.key}: ${c.values.join(' vs ')}`).join('; '))}</span>` : '')
      + ((x.possibleDuplicates || []).length ? `<br><span style="color:#fbbf24">Possible duplicates: ${esc(x.possibleDuplicates.join(', '))}</span>` : '');
    $('biModalBg').classList.add('open');
  }
  async function saveItem() {
    const id = $('biEId').value;
    const specs = $('biESpecs').value.split('\n').map(l => l.match(/^\s*([^:]{1,60}):\s*(.+)$/)).filter(Boolean).map(m => ({ key: m[1].trim(), value: m[2].trim() }));
    await patch(id, {
      title: $('biETitle').value.trim(), brand: $('biEBrand').value.trim(), model: $('biEModel').value.trim() || null, partNumber: $('biEPart').value.trim() || null, sku: $('biESku').value.trim() || null,
      cat: $('biECat').value, subcategory: $('biESub').value, warranty: $('biEWarranty').value.trim() || null, stockStatus: $('biEStock').value.trim() || null,
      manualPrice: $('biEPrice').value, preferredSupplier: $('biEPrefSup').value, shortDescription: $('biEShort').value.trim(), specs, officialPageUrl: $('biEPage').value.trim() || null,
    });
    $('biModalBg').classList.remove('open');
  }

  async function commit() {
    if (!confirm(`Import ${S.job.selectedCount} selected items as DRAFT products?\n\nA backup is made first. Nothing is visible to customers until you publish it in Products.`)) return;
    try { await api(`/jobs/${S.job.id}/commit`, { method: 'POST', body: JSON.stringify({}) }); refreshJob(S.job.id); }
    catch (e) { toast('❌ ' + e.message); }
  }
  async function rollback() {
    if (!confirm('Roll back this import? Products it created are removed and products it updated are restored to their previous state.')) return;
    try { await api(`/jobs/${S.job.id}/rollback`, { method: 'POST', body: JSON.stringify({}) }); toast('↩️ Import rolled back'); refreshJob(S.job.id); loadProducts(); loadDashboard(); }
    catch (e) { toast('❌ ' + e.message); }
  }
  async function retryImages() {
    try { await api(`/jobs/${S.job.id}/retry-images`, { method: 'POST', body: JSON.stringify({}) }); refreshJob(S.job.id); }
    catch (e) { toast('❌ ' + e.message); }
  }
  async function recalc() {
    try { await api(`/jobs/${S.job.id}/recalc`, { method: 'POST', body: JSON.stringify({}) }); toast('🧮 Prices recalculated'); items(S.offset); }
    catch (e) { toast('❌ ' + e.message); }
  }
  async function discard() {
    if (!confirm('Discard this preview? (Uploaded supplier files are kept.)')) return;
    try { await api(`/jobs/${S.job.id}`, { method: 'DELETE' }); S.job = null; $('biJob').style.display = 'none'; $('biJobEmpty').style.display = ''; tab('history'); }
    catch (e) { toast('❌ ' + e.message); }
  }
  async function exportJob(fmt, id) {
    try {
      const blob = await api(`/jobs/${id || S.job.id}/export?format=${fmt}`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `import-${id || S.job.id}.${fmt}`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { toast('❌ ' + e.message); }
  }

  // ── history ───────────────────────────────────────
  async function loadHistory() {
    try {
      const h = await api('/jobs');
      $('biHistory').innerHTML = h.length ? h.map(j => {
        const r = j.report || {};
        return `<tr><td>${new Date(j.createdAt).toLocaleString()}</td><td>${j.source === 'upload' ? 'Upload' : 'Folder'}</td>
          <td title="${esc((j.files || []).join('\n'))}">${(j.files || []).length} file(s)</td>
          <td><span class="badge ${{ preview: 'confirmed', committed: 'delivered', failed: 'cancelled', 'rolled-back': 'cancelled' }[j.status] || 'pending'}">${esc(j.status)}</span></td>
          <td>${r.uniqueProducts ?? '—'}</td><td>${r.newProducts ?? '—'} / ${r.existingProducts ?? '—'}${r.created !== undefined ? `<br><small style="color:#4ade80">${r.created} created · ${r.updated} updated</small>` : ''}</td>
          <td>${r.needsReview ?? '—'}</td><td>${esc(j.createdBy || '')}</td>
          <td style="white-space:nowrap"><button class="btn-sm btn-edit" onclick="BulkImport.openJob('${j.id}')">Open</button>
            <button class="btn-sm btn-edit" onclick="BulkImport.exportJob('xlsx','${j.id}')">⬇️</button></td></tr>`;
      }).join('') : '<tr><td colspan="9" style="color:#64748b">No imports yet</td></tr>';
    } catch (e) { toast('❌ ' + e.message); }
  }

  // ── settings ──────────────────────────────────────
  async function loadSettings() {
    try {
      const { settings: s } = await api('/settings');
      const p = s.pricing;
      $('bsMode').value = p.mode; $('bsBasis').value = p.basis; $('bsBasisVat').value = p.basisVat; $('bsMrpVat').value = p.mrpVat;
      $('bsMarkup').value = p.markupPercent; $('bsMargin').value = p.marginPercent; $('bsVat').value = p.vatPercent; $('bsAddVat').checked = !!p.addVatWhenExcluded;
      $('bsRound').value = p.rounding; $('bsPrefSupplier').value = p.preferredSupplier || '';
      $('bsHidden').checked = !!s.includeHiddenSheets; $('bsMaxImg').value = s.maxImagesPerProduct || 3;
      $('bsAliases').value = (s.supplierAliases || []).map(a => `${a.match} = ${a.name}`).join('\n');
      $('bsRules').value = (s.categoryRules || []).map(r => `${r.pattern} => ${r.cat} / ${r.sub}`).join('\n');
      $('bsProvider').value = s.imageSearch.provider; $('bsCx').value = s.imageSearch.cx || ''; $('bsKey').value = s.imageSearch.apiKey || '';
      $('bsDomains').value = Object.entries(s.imageSearch.officialDomains || {}).map(([b, d]) => `${b}: ${d.join(', ')}`).join('\n');
    } catch (e) { toast('❌ ' + e.message); }
  }
  async function saveSettings() {
    const lines = id => $(id).value.split('\n').map(l => l.trim()).filter(Boolean);
    const body = {
      pricing: { mode: $('bsMode').value, basis: $('bsBasis').value, basisVat: $('bsBasisVat').value, mrpVat: $('bsMrpVat').value, markupPercent: $('bsMarkup').value, marginPercent: $('bsMargin').value, vatPercent: $('bsVat').value, addVatWhenExcluded: $('bsAddVat').checked, rounding: $('bsRound').value, preferredSupplier: $('bsPrefSupplier').value },
      includeHiddenSheets: $('bsHidden').checked, maxImagesPerProduct: $('bsMaxImg').value,
      supplierAliases: lines('bsAliases').map(l => l.split('=')).filter(a => a.length >= 2).map(a => ({ match: a[0].trim(), name: a.slice(1).join('=').trim() })),
      categoryRules: lines('bsRules').map(l => l.match(/^(.+?)\s*=>\s*([a-z-]+)\s*(?:\/\s*(.+))?$/)).filter(Boolean).map(m => ({ pattern: m[1], cat: m[2], sub: m[3] || '' })),
      imageSearch: { provider: $('bsProvider').value, cx: $('bsCx').value, apiKey: $('bsKey').value, officialDomains: Object.fromEntries(lines('bsDomains').map(l => l.split(':')).filter(a => a.length >= 2).map(a => [a[0].trim(), a.slice(1).join(':')])) },
    };
    try { await api('/settings', { method: 'PUT', body: JSON.stringify(body) }); toast('💾 Settings saved — use “Recalculate prices” on an open preview'); loadSettings(); }
    catch (e) { toast('❌ ' + e.message); }
  }

  window.BulkImport = { open, tab, setCategories, fillSubs, removeFile, upload, loadFolder, scan, openJob, items, page, patch, selectAll, editItem, saveItem, commit, rollback, retryImages, recalc, discard, exportJob, saveSettings };
})();
