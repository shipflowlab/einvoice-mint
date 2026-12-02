(function () {
  'use strict';

  const FREE_MAX_FILES = 10;
  let allInvoices = [];
  let loadedFiles = [];
  let lastStatus = null;

  const $ = (id) => document.getElementById(id);
  const dropzone = $('dropzone');
  const fileInput = $('fileInput');
  const browseBtn = $('browseBtn');
  const demoBtn = $('demoBtn');
  const fileChips = $('fileChips');
  const parseStatus = $('parseStatus');
  const searchInput = $('searchInput');
  const formatFilter = $('formatFilter');
  const statusFilter = $('statusFilter');
  const langSelect = $('langSelect');
  const txBody = $('txBody');

  const planPill = $('planPill');
  const openLicenseBtn = $('openLicenseBtn');
  const licenseModal = $('licenseModal');
  const licenseKeyInput = $('licenseKeyInput');
  const verifyKeyBtn = $('verifyKeyBtn');
  const licenseMsg = $('licenseMsg');
  const deactivateBtn = $('deactivateBtn');
  const privacyModal = $('privacyModal');

  function setStatusKey(key, params = {}, isError = false) {
    lastStatus = { key, params, isError };
    let msg = window.EInvoiceI18n.t(key);
    for (const [k, v] of Object.entries(params)) {
      msg = msg.replace(`{${k}}`, String(v));
    }
    parseStatus.textContent = msg;
    parseStatus.classList.toggle('status-error', Boolean(isError));
  }

  function refreshStatus() {
    if (lastStatus) {
      setStatusKey(lastStatus.key, lastStatus.params, lastStatus.isError);
    }
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderCell(text) {
    const val = String(text || '').trim();
    if (!val) return '—';
    const esc = escapeHtml(val);
    return `<span class="cell-wrap"><span class="cell-text">${esc}</span><span class="cell-popover">${esc}</span></span>`;
  }

  function formatMoney(n, curr = 'EUR') {
    if (n === null || n === undefined) return '—';
    const map = { USD: '$', CAD: '$', AUD: '$', GBP: '£', CHF: 'CHF ', AED: 'AED ', SAR: 'SAR ', EUR: '€' };
    const sym = map[curr] || '€';
    const abs = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return n < 0 ? `-${sym}${abs}` : `${sym}${abs}`;
  }

  function flagLabel(code) {
    if (code === 'DUPLICATE') return window.EInvoiceI18n.t('flag_dup');
    if (code === 'MISSING') return window.EInvoiceI18n.t('flag_missing');
    if (code === 'MATH') return window.EInvoiceI18n.t('flag_math');
    if (code === 'NO_XML') return window.EInvoiceI18n.t('flag_parse');
    return code;
  }

  function refreshPlanUI() {
    const pro = window.EInvoiceLicense.isPro();
    planPill.textContent = window.EInvoiceI18n.t(pro ? 'plan_pro' : 'plan_free');
    planPill.className = `plan-pill ${pro ? 'plan-pro' : 'plan-free'}`;
    openLicenseBtn.textContent = window.EInvoiceI18n.t(pro ? 'pro_active' : 'unlock_pro');
    deactivateBtn.classList.toggle('hidden', !pro);
  }

  function getFilteredRows() {
    const q = searchInput.value.trim().toLowerCase();
    const fmt = formatFilter.value;
    const st = statusFilter.value;
    return allInvoices.filter((r) => {
      if (fmt !== 'ALL' && !String(r.format || '').startsWith(fmt)) return false;
      if (st === 'OK' && r.flags.length > 0) return false;
      if (st === 'FLAGGED' && r.flags.length === 0) return false;
      if (q) {
        const hay = `${r.supplier} ${r.invoiceNumber} ${r.vatId} ${r.file}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function render() {
    dropzone.classList.toggle('compact', loadedFiles.length > 0 || allInvoices.length > 0);
    fileChips.innerHTML = '';
    loadedFiles.slice(0, 8).forEach((name) => {
      const chip = document.createElement('span');
      chip.className = 'file-chip';
      chip.textContent = name;
      fileChips.appendChild(chip);
    });
    if (loadedFiles.length > 8) {
      const more = document.createElement('span');
      more.className = 'file-chip';
      more.textContent = `+${loadedFiles.length - 8}`;
      fileChips.appendChild(more);
    }

    const rows = getFilteredRows();
    let net = 0;
    let vat = 0;
    let gross = 0;
    let flagged = 0;
    const currCounts = {};
    for (const r of rows) {
      net += r.net || 0;
      vat += r.vat || 0;
      gross += r.gross || 0;
      if (r.flags.length > 0) flagged += 1;
      const c = r.currency || 'EUR';
      currCounts[c] = (currCounts[c] || 0) + 1;
    }
    const kpiCurr = Object.keys(currCounts).sort((a, b) => currCounts[b] - currCounts[a])[0] || 'EUR';

    $('kpiCount').textContent = String(rows.length);
    $('kpiFiles').textContent = window.EInvoiceI18n.t('files_loaded').replace('{n}', String(loadedFiles.length));
    $('kpiNet').textContent = formatMoney(net, kpiCurr);
    $('kpiVat').textContent = formatMoney(vat, kpiCurr);
    $('kpiGross').textContent = formatMoney(gross, kpiCurr);
    $('kpiFlags').textContent = String(flagged);

    txBody.innerHTML = '';
    if (rows.length === 0) {
      txBody.innerHTML = `<tr class="empty-row"><td colspan="14">${window.EInvoiceI18n.t('empty_msg')}</td></tr>`;
      return;
    }

    for (const r of rows) {
      const tr = document.createElement('tr');
      const isFlagged = r.flags.length > 0;
      const statusBadge = `<span class="badge ${isFlagged ? 'badge-err' : 'badge-ok'}">${window.EInvoiceI18n.t(isFlagged ? 'status_flagged' : 'status_ok')}</span>`;
      const flagsHtml = r.flags.map((f) => `<span class="badge badge-warn">${flagLabel(f)}</span>`).join(' ') || '—';

      tr.innerHTML = `
        <td>${statusBadge}</td>
        <td>${renderCell(r.file)}</td>
        <td>${escapeHtml(r.format)}</td>
        <td>${renderCell(r.supplier)}</td>
        <td>${renderCell(r.vatId)}</td>
        <td>${renderCell(r.invoiceNumber)}</td>
        <td>${r.issueDate || '—'}</td>
        <td>${r.dueDate || '—'}</td>
        <td>${r.currency || 'EUR'}</td>
        <td class="num">${formatMoney(r.net, r.currency)}</td>
        <td class="num">${formatMoney(r.vat, r.currency)}</td>
        <td class="num"><strong>${formatMoney(r.gross, r.currency)}</strong></td>
        <td>${flagsHtml}</td>
        <td></td>
      `;

      const delBtn = document.createElement('button');
      delBtn.className = 'del-btn';
      delBtn.innerHTML = '&times;';
      delBtn.addEventListener('click', () => {
        allInvoices = allInvoices.filter((x) => x.id !== r.id);
        window.EInvoiceParser.auditInvoices(allInvoices);
        render();
      });
      tr.lastElementChild.appendChild(delBtn);
      txBody.appendChild(tr);
    }
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => /\.(xml|pdf)$/i.test(f.name));
    if (files.length === 0) return;

    const pro = window.EInvoiceLicense.isPro();
    if (!pro && loadedFiles.length + files.length > FREE_MAX_FILES) {
      setStatusKey('free_limit_msg', { n: FREE_MAX_FILES }, true);
      licenseModal.classList.remove('hidden');
      return;
    }

    setStatusKey('parsing_msg', { n: files.length }, false);
    let parsedCount = 0;

    for (const file of files) {
      try {
        const inv = await window.EInvoiceParser.parseInvoiceFile(file);
        allInvoices.push(inv);
        if (!loadedFiles.includes(file.name)) loadedFiles.push(file.name);
        parsedCount += 1;
      } catch (err) {
        allInvoices.push({
          id: `${file.name}-${Date.now()}`,
          file: file.name,
          format: file.name.toLowerCase().endsWith('.pdf') ? 'PDF' : 'XML',
          supplier: err.message,
          vatId: '',
          invoiceNumber: '',
          issueDate: '',
          dueDate: '',
          currency: 'EUR',
          net: null,
          vat: null,
          gross: null,
          flags: ['MISSING'],
        });
      }
    }

    fileInput.value = '';
    window.EInvoiceParser.auditInvoices(allInvoices);
    setStatusKey('parsed_msg', { n: parsedCount }, false);
    render();
  }

  function loadSampleBatch() {
    const samples = window.EInvoiceParser.getSampleBatchXmls();
    allInvoices = samples.map((s) => window.EInvoiceParser.parseXmlString(s.xml, s.name));
    loadedFiles = samples.map((s) => s.name);
    window.EInvoiceParser.auditInvoices(allInvoices);
    setStatusKey('sample_msg', { n: allInvoices.length }, false);
    render();
  }

  function runExport(fn) {
    const rows = getFilteredRows();
    if (rows.length === 0) {
      setStatusKey('load_first_msg', {}, true);
      return;
    }
    fn(rows);
  }

  browseBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => handleFiles(e.target.files));
  demoBtn.addEventListener('click', loadSampleBatch);

  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    handleFiles(e.dataTransfer.files);
  });

  [searchInput, formatFilter, statusFilter].forEach((el) => {
    el.addEventListener('input', render);
    el.addEventListener('change', render);
  });

  $('clearAllBtn').addEventListener('click', () => {
    allInvoices = [];
    loadedFiles = [];
    fileInput.value = '';
    setStatusKey('wiped_msg', {}, false);
    render();
  });

  $('exportXlsxBtn').addEventListener('click', () => runExport(window.EInvoiceExporter.exportExcelXLSX));
  $('exportCsvBtn').addEventListener('click', () => runExport(window.EInvoiceExporter.exportCleanCSV));
  $('exportAccCsvBtn').addEventListener('click', () => runExport(window.EInvoiceExporter.exportAccountingCSV));
  $('exportJsonBtn').addEventListener('click', () => runExport(window.EInvoiceExporter.exportJSON));

  $('openPrivacyBtn').addEventListener('click', () => privacyModal.classList.remove('hidden'));
  $('closePrivacyBtn').addEventListener('click', () => privacyModal.classList.add('hidden'));
  $('privacyOkBtn').addEventListener('click', () => privacyModal.classList.add('hidden'));

  openLicenseBtn.addEventListener('click', () => {
    licenseMsg.textContent = '';
    licenseModal.classList.remove('hidden');
  });
  $('closeModalBtn').addEventListener('click', () => licenseModal.classList.add('hidden'));

  verifyKeyBtn.addEventListener('click', async () => {
    licenseMsg.textContent = window.EInvoiceI18n.t('verifying_msg');
    licenseMsg.className = 'license-msg';
    const res = await window.EInvoiceLicense.verifyGumroadKey(licenseKeyInput.value);
    licenseMsg.textContent = res.message;
    licenseMsg.className = `license-msg ${res.ok ? 'ok' : 'err'}`;
    if (res.ok) refreshPlanUI();
  });

  deactivateBtn.addEventListener('click', () => {
    window.EInvoiceLicense.clearLicense();
    refreshPlanUI();
    licenseModal.classList.add('hidden');
  });

  const initialLang = window.EInvoiceI18n.getLang();
  langSelect.value = initialLang;
  window.EInvoiceI18n.applyTranslations(initialLang);

  langSelect.addEventListener('change', (e) => {
    window.EInvoiceI18n.setLang(e.target.value);
    refreshPlanUI();
    refreshStatus();
    render();
  });

  refreshPlanUI();
  render();
})();
