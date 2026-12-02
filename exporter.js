(function (global) {
  'use strict';

  function csvEscape(val) {
    const s = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function fmtNum(n) {
    return n !== null && n !== undefined ? Number(n).toFixed(2) : '';
  }

  function exportCleanCSV(rows) {
    const headers = ['Status', 'File', 'Format', 'Supplier', 'VAT ID', 'Invoice Number', 'Issue Date', 'Due Date', 'Currency', 'Net', 'VAT', 'Gross', 'Audit Flags'];
    const lines = [headers.join(',')];
    for (const r of rows) {
      lines.push([
        csvEscape(r.flags.length ? 'FLAGGED' : 'OK'),
        csvEscape(r.file),
        csvEscape(r.format),
        csvEscape(r.supplier),
        csvEscape(r.vatId),
        csvEscape(r.invoiceNumber),
        csvEscape(r.issueDate),
        csvEscape(r.dueDate),
        csvEscape(r.currency),
        fmtNum(r.net),
        fmtNum(r.vat),
        fmtNum(r.gross),
        csvEscape(r.flags.join('; ')),
      ].join(','));
    }
    const bom = '\uFEFF';
    downloadBlob(new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' }), 'einvoice_mint_invoices.csv');
  }

  function exportAccountingCSV(rows) {
    const headers = ['Booking Date', 'Due Date', 'Invoice Number', 'Supplier', 'VAT ID', 'Currency', 'Net', 'VAT', 'Gross', 'Audit Status'];
    const lines = [headers.join(',')];
    for (const r of rows) {
      lines.push([
        csvEscape(r.issueDate),
        csvEscape(r.dueDate),
        csvEscape(r.invoiceNumber),
        csvEscape(r.supplier),
        csvEscape(r.vatId),
        csvEscape(r.currency),
        fmtNum(r.net),
        fmtNum(r.vat),
        fmtNum(r.gross),
        csvEscape(r.flags.length ? r.flags.join('; ') : 'OK'),
      ].join(','));
    }
    const bom = '\uFEFF';
    downloadBlob(new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' }), 'einvoice_mint_accounting.csv');
  }

  function exportJSON(rows) {
    const payload = {
      exportedAt: new Date().toISOString(),
      count: rows.length,
      flaggedCount: rows.filter((r) => r.flags.length > 0).length,
      invoices: rows.map((r) => ({
        status: r.flags.length ? 'FLAGGED' : 'OK',
        file: r.file,
        format: r.format,
        supplier: r.supplier,
        vatId: r.vatId,
        invoiceNumber: r.invoiceNumber,
        issueDate: r.issueDate,
        dueDate: r.dueDate,
        currency: r.currency,
        net: r.net,
        vat: r.vat,
        gross: r.gross,
        flags: r.flags,
      })),
    };
    downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' }),
      'einvoice_mint_invoices.json'
    );
  }

  function exportExcelXLSX(rows) {
    if (!global.XLSX) {
      throw new Error('SheetJS library failed to load.');
    }
    const wb = global.XLSX.utils.book_new();

    const mainData = rows.map((r) => ({
      Status: r.flags.length ? 'FLAGGED' : 'OK',
      File: r.file,
      Format: r.format,
      Supplier: r.supplier,
      'VAT ID': r.vatId,
      'Invoice #': r.invoiceNumber,
      'Issue Date': r.issueDate,
      'Due Date': r.dueDate,
      Currency: r.currency,
      Net: r.net,
      VAT: r.vat,
      Gross: r.gross,
      'Audit Flags': r.flags.join(', '),
    }));
    const ws1 = global.XLSX.utils.json_to_sheet(mainData);
    global.XLSX.utils.book_append_sheet(wb, ws1, 'Invoices');

    const flagged = rows.filter((r) => r.flags.length > 0).map((r) => ({
      File: r.file,
      Supplier: r.supplier,
      'Invoice #': r.invoiceNumber,
      'Issue Date': r.issueDate,
      Net: r.net,
      VAT: r.vat,
      Gross: r.gross,
      'Audit Flags': r.flags.join(', '),
    }));
    const ws2 = global.XLSX.utils.json_to_sheet(flagged.length ? flagged : [{ Message: 'No audit issues detected' }]);
    global.XLSX.utils.book_append_sheet(wb, ws2, 'Audit Issues');

    const bySupplier = {};
    for (const r of rows) {
      const key = r.supplier || 'Unknown Supplier';
      if (!bySupplier[key]) {
        bySupplier[key] = { Supplier: key, 'VAT ID': r.vatId || '', Invoices: 0, Net: 0, VAT: 0, Gross: 0 };
      }
      bySupplier[key].Invoices += 1;
      bySupplier[key].Net = Number((bySupplier[key].Net + (r.net || 0)).toFixed(2));
      bySupplier[key].VAT = Number((bySupplier[key].VAT + (r.vat || 0)).toFixed(2));
      bySupplier[key].Gross = Number((bySupplier[key].Gross + (r.gross || 0)).toFixed(2));
    }
    const ws3 = global.XLSX.utils.json_to_sheet(Object.values(bySupplier));
    global.XLSX.utils.book_append_sheet(wb, ws3, 'Supplier Summary');

    global.XLSX.writeFile(wb, 'einvoice_mint_batch.xlsx');
  }

  global.EInvoiceExporter = {
    exportExcelXLSX,
    exportCleanCSV,
    exportAccountingCSV,
    exportJSON,
  };
})(window);
