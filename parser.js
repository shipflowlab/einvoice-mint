(function (global) {
  'use strict';

  function allTags(parent, localName) {
    if (!parent) return [];
    if (parent.getElementsByTagNameNS) {
      return Array.from(parent.getElementsByTagNameNS('*', localName) || []);
    }
    return Array.from(parent.getElementsByTagName(localName) || []);
  }

  function firstText(parent, localName) {
    const els = allTags(parent, localName);
    return els.length > 0 ? String(els[0].textContent || '').trim() : '';
  }

  function directChildText(parent, localName) {
    if (!parent || !parent.children) return '';
    for (const child of Array.from(parent.children)) {
      const name = child.localName || child.tagName || '';
      if (name === localName || name.endsWith(`:${localName}`)) {
        return String(child.textContent || '').trim();
      }
    }
    return '';
  }

  function toNum(str) {
    const s = String(str || '').trim().replace(/\s+/g, '').replace(',', '.');
    const n = parseFloat(s);
    return Number.isNaN(n) ? null : Number(n.toFixed(2));
  }

  function normDate(raw) {
    const s = String(raw || '').trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    return s;
  }

  function parseUBL(doc, fileName, sourceHint) {
    const root = doc.documentElement;
    const rootName = root.localName || root.tagName || '';
    const isCreditNote = rootName.includes('CreditNote');
    const sign = isCreditNote ? -1 : 1;

    const invoiceNumber = directChildText(root, 'ID') || firstText(root, 'ID');
    const issueDate = normDate(directChildText(root, 'IssueDate') || firstText(root, 'IssueDate'));
    const dueDate = normDate(directChildText(root, 'DueDate') || firstText(root, 'DueDate'));
    const currency = directChildText(root, 'DocumentCurrencyCode') || firstText(root, 'DocumentCurrencyCode') || 'EUR';

    const supplierParty = allTags(root, 'AccountingSupplierParty')[0];
    const supplierName =
      firstText(allTags(supplierParty, 'PartyLegalEntity')[0], 'RegistrationName') ||
      firstText(allTags(supplierParty, 'PartyName')[0], 'Name') ||
      firstText(supplierParty, 'Name');
    const vatId = firstText(allTags(supplierParty, 'PartyTaxScheme')[0], 'CompanyID');

    const taxTotalEl = allTags(root, 'TaxTotal')[0];
    const vatRaw = toNum(directChildText(taxTotalEl, 'TaxAmount') || firstText(taxTotalEl, 'TaxAmount'));

    const monetary = allTags(root, 'LegalMonetaryTotal')[0];
    const netRaw = toNum(firstText(monetary, 'TaxExclusiveAmount') || firstText(monetary, 'LineExtensionAmount'));
    const grossRaw = toNum(firstText(monetary, 'TaxInclusiveAmount') || firstText(monetary, 'PayableAmount'));

    const net = netRaw !== null ? Number((sign * netRaw).toFixed(2)) : null;
    const vat = vatRaw !== null ? Number((sign * vatRaw).toFixed(2)) : null;
    const gross = grossRaw !== null ? Number((sign * grossRaw).toFixed(2)) : null;

    return {
      id: `${fileName}-${Math.random().toString(36).slice(2, 8)}`,
      file: fileName,
      format: sourceHint || 'UBL',
      supplier: supplierName,
      vatId,
      invoiceNumber,
      issueDate,
      dueDate,
      currency,
      net,
      vat,
      gross,
      flags: [],
    };
  }

  function parseCII(doc, fileName, sourceHint) {
    const root = doc.documentElement;
    const exhDoc = allTags(root, 'ExchangedDocument')[0];
    const invoiceNumber = firstText(exhDoc, 'ID');
    const issueDate = normDate(firstText(allTags(exhDoc, 'IssueDateTime')[0], 'DateTimeString'));

    const trade = allTags(root, 'SupplyChainTradeTransaction')[0] || root;
    const seller = allTags(trade, 'SellerTradeParty')[0];
    const supplierName = directChildText(seller, 'Name') || firstText(seller, 'Name');
    const vatId = firstText(allTags(seller, 'SpecifiedTaxRegistration')[0], 'ID');

    const settlement = allTags(trade, 'ApplicableHeaderTradeSettlement')[0] || trade;
    const currency = firstText(settlement, 'InvoiceCurrencyCode') || 'EUR';
    const dueDate = normDate(firstText(allTags(settlement, 'DueDateDateTime')[0], 'DateTimeString'));

    const summation = allTags(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation')[0] || settlement;
    const net = toNum(firstText(summation, 'TaxBasisTotalAmount') || firstText(summation, 'LineTotalAmount'));
    const vat = toNum(firstText(summation, 'TaxTotalAmount'));
    const gross = toNum(firstText(summation, 'GrandTotalAmount') || firstText(summation, 'DuePayableAmount'));

    return {
      id: `${fileName}-${Math.random().toString(36).slice(2, 8)}`,
      file: fileName,
      format: sourceHint || 'CII',
      supplier: supplierName,
      vatId,
      invoiceNumber,
      issueDate,
      dueDate,
      currency,
      net,
      vat,
      gross,
      flags: [],
    };
  }

  function parseXmlString(xmlText, fileName, sourceHint) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(xmlText || ''), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) {
      throw new Error(`Invalid XML in ${fileName}`);
    }
    const rootName = doc.documentElement ? (doc.documentElement.localName || doc.documentElement.tagName || '') : '';
    if (rootName.includes('CrossIndustryInvoice')) {
      return parseCII(doc, fileName, sourceHint || 'CII');
    }
    if (rootName.includes('Invoice') || rootName.includes('CreditNote')) {
      return parseUBL(doc, fileName, sourceHint || 'UBL');
    }
    throw new Error(`Unsupported XML schema (${rootName || 'unknown'})`);
  }

  async function extractPdfTextLines(pdf) {
    const lines = [];
    const maxPages = Math.min(pdf.numPages || 1, 3);
    for (let p = 1; p <= maxPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const rows = [];
      for (const item of tc.items || []) {
        const str = String(item.str || '').trim();
        if (!str) continue;
        const tr = item.transform || [1, 0, 0, 1, 0, 0];
        const x = Number(tr[4] || 0);
        const y = Number(tr[5] || 0);
        let row = rows.find((r) => Math.abs(r.y - y) <= 3.0);
        if (!row) {
          row = { y, items: [] };
          rows.push(row);
        }
        row.items.push({ x, str });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const row of rows) {
        row.items.sort((a, b) => a.x - b.x);
        const joined = row.items.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim();
        if (joined) lines.push(joined);
      }
    }
    return lines;
  }

  function parseMoneyToken(raw) {
    let s = String(raw || '').trim().replace(/[^\d.,\s-]/g, '').replace(/\s+/g, '');
    if (!s) return null;
    const neg = s.startsWith('-');
    s = s.replace(/-/g, '');
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > -1 && lastDot > -1) {
      if (lastComma > lastDot) {
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else if (lastComma > -1) {
      const decLen = s.length - lastComma - 1;
      if (decLen === 2 || decLen === 3) {
        s = s.replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else if (lastDot > -1) {
      const decLen = s.length - lastDot - 1;
      if (decLen !== 2 && decLen !== 3 && decLen !== 1) {
        s = s.replace(/\./g, '');
      }
    }
    const n = parseFloat(s);
    if (Number.isNaN(n)) return null;
    return Number(((neg ? -1 : 1) * n).toFixed(2));
  }

  function extractAmountsFromLine(line) {
    const cleaned = String(line || '').replace(/\b\d+(?:[.,]\d+)?\s*%/g, ' ');
    const matches = cleaned.match(/(?:-?\d{1,3}(?:[\s.,]\d{3})+(?:[.,]\d{2,3})|-?\d+[.,]\d{2,3})/g) || [];
    const nums = [];
    for (const m of matches) {
      const n = parseMoneyToken(m);
      if (n !== null && Math.abs(n) < 100000000) {
        nums.push(n);
      }
    }
    return nums;
  }

  function parseFlexibleDate(str) {
    const s = String(str || '');
    let m = s.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;

    m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
    if (m) {
      const a = parseInt(m[1], 10);
      const b = parseInt(m[2], 10);
      const day = b > 12 ? b : a;
      const mon = b > 12 ? a : b;
      if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
        return `${m[3]}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }

    const months = {
      jan: '01', january: '01', janvier: '01', janv: '01', januar: '01',
      feb: '02', february: '02', fevrier: '02', 'février': '02', 'fév': '02', februar: '02',
      mar: '03', march: '03', mars: '03', 'märz': '03', marz: '03',
      apr: '04', april: '04', avril: '04',
      may: '05', mai: '05',
      jun: '06', june: '06', juin: '06', juni: '06',
      jul: '07', july: '07', juillet: '07', juil: '07', juli: '07',
      aug: '08', august: '08', aout: '08', 'août': '08',
      sep: '09', sept: '09', september: '09', septembre: '09',
      oct: '10', october: '10', octobre: '10', oktober: '10',
      nov: '11', november: '11', novembre: '11',
      dec: '12', december: '12', decembre: '12', 'décembre': '12', 'déc': '12', dezember: '12',
    };

    m = s.match(/\b(\d{1,2})\s+([a-zA-Z\u00C0-\u017F]{3,10})\.?\s+(20\d{2})\b/i);
    if (m && months[m[2].toLowerCase()]) {
      return `${m[3]}-${months[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
    }
    m = s.match(/\b([a-zA-Z\u00C0-\u017F]{3,10})\.?\s+(\d{1,2}),?\s+(20\d{2})\b/i);
    if (m && months[m[1].toLowerCase()]) {
      return `${m[3]}-${months[m[1].toLowerCase()]}-${m[2].padStart(2, '0')}`;
    }
    return '';
  }

  function parsePdfInvoiceText(lines, fileName) {
    const cleanLines = (lines || []).map((l) => String(l || '').trim()).filter(Boolean);
    const fullText = cleanLines.join('\n');

    // Currency
    let currency = 'EUR';
    if (/\bAED\b|د\.إ|\bUAE\b|\bDubai\b|\bAbu\s*Dhabi\b/i.test(fullText)) currency = 'AED';
    else if (/\bSAR\b|ر\.س|\bZATCA\b|\bSaudi\b|\bRiyadh\b|\bJeddah\b/i.test(fullText)) currency = 'SAR';
    else if (/\bCAD\b|\bTPS\b|\bTVQ\b|\bGST\/HST\b|\bQuebec\b|\bMontr[eé]al\b/i.test(fullText)) currency = 'CAD';
    else if (/\bAUD\b|\bA\$|\bABN\b/i.test(fullText)) currency = 'AUD';
    else if (/\bUSD\b|\bUS\$/i.test(fullText)) currency = 'USD';
    else if (/\bGBP\b|£/i.test(fullText)) currency = 'GBP';
    else if (/\bCHF\b/i.test(fullText)) currency = 'CHF';
    else if (/\bEUR\b|€/i.test(fullText)) currency = 'EUR';
    else if (/\$/.test(fullText)) currency = 'USD';

    // Invoice Number
    let invoiceNumber = '';
    for (const line of cleanLines) {
      const m = line.match(
        /\b(?:facture\s*(?:n[°o]?|#)|invoice\s*(?:no\.?|number|n[°o]?|#)|rechnungs?(?:nummer|nr\.?)|numero\s+de\s+facture|n[°o]\s*(?:facture)?)\s*[:#]?\s*([A-Z0-9][A-Z0-9\-\/_]{2,24})/i
      );
      if (m && /\d/.test(m[1]) && !/^(date|du|of|the|page|total|client)$/i.test(m[1])) {
        invoiceNumber = m[1].trim();
        break;
      }
    }
    if (!invoiceNumber) {
      const fnMatch = String(fileName || '').match(/(FAC[\s\-_]*\d+|FA[\s\-_]*\d+|INV[\s\-_]*\d+|N\d{2,})/i);
      if (fnMatch) invoiceNumber = fnMatch[1].replace(/\s*-\s*/g, '-').replace(/\s+/g, '-');
    }

    // Dates
    let issueDate = '';
    let dueDate = '';
    for (const line of cleanLines) {
      const d = parseFlexibleDate(line);
      if (!d) continue;
      if (!dueDate && /(due\s*date|[eé]ch[eé]ance|payable\s*(?:le|avant|by)|f[aä]llig|vencimiento)/i.test(line)) {
        dueDate = d;
      } else if (!issueDate && /(date\s*(?:d['’]?\s*[eé]mission|facture|invoice)|issue\s*date|rechnungsdatum|fecha|date\b)/i.test(line)) {
        issueDate = d;
      } else if (!issueDate) {
        issueDate = d;
      }
    }

    // VAT / Tax ID
    let vatId = '';
    const euVat = fullText.match(/\b((?:DE|FR|BE|NL|ES|IT|AT|PT|LU|IE|PL|SE|DK|FI|GB)[A-Z0-9]{7,13})\b/);
    const trnMatch = fullText.match(/\b(?:TRN|VAT\s*(?:No\.?|Number|#)|الرقم\s*الضريبي)\s*[:#]?\s*(\d{15})\b/i);
    const tpsMatch = fullText.match(/\b(?:TPS|GST|HST|TVQ|QST|NEQ)\s*(?:N[°o]?|#|:)?\s*([0-9]{6,12}(?:\s*(?:RT|TQ)\s*[0-9]{4})?)/i);
    if (euVat) vatId = euVat[1];
    else if (trnMatch) vatId = trnMatch[1];
    else if (tpsMatch) vatId = tpsMatch[1].replace(/\s+/g, '');

    // Supplier (first clean company header line)
    let supplier = '';
    const skipRe = /^(facture|invoice|rechnung|date|page\s*\d|bill\s*to|ship\s*to|sold\s*to|vendu|client|destinataire|adresse|livraison|facturation|billing|shipping|exp[eé]di[eé]|num[eé]ro|t[eé]l[eé]phone|courriel|tps\b|tvq\b|gst\b|hst\b|vat\b|total|sous-total|subtotal|description|qty|quantit|http|www\.|tel[:\s]|phone|email|@)/i;
    for (const line of cleanLines.slice(0, 14)) {
      if (line.length < 3 || line.length > 70) continue;
      if (skipRe.test(line)) continue;
      if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/.test(line)) continue;
      if (/^\d+[-\s\d]*(?:rue|av\.?|avenue|boul\.?|blvd\.?|street|st\.?|road|rd\.?|ch\.?|chemin)\b/i.test(line)) continue;
      if (/^(?:FA|FAC|INV|RE|N)[\s\-_]*\d+$/i.test(line)) continue;
      if (/^[\d\s.,€$£+-]+$/.test(line)) continue;
      if (/@/.test(line)) continue;
      supplier = line.replace(/\s{2,}/g, ' ').trim();
      break;
    }

    // Net, VAT, Gross
    let net = null;
    let vat = null;
    let gross = null;
    let taxSum = 0;
    let hasTaxLine = false;

    for (const line of cleanLines) {
      const amounts = extractAmountsFromLine(line);
      if (amounts.length === 0) continue;
      const val = amounts[amounts.length - 1];

      if (/(grand\s*total|total\s*(?:ttc|due|payable|brutto|inkl|general|invoice|amount)|montant\s*(?:total|ttc|[aà]\s*payer)|net\s*[aà]\s*payer|balance\s*due|gesamtbetrag|rechnungsbetrag|importe\s*total)/i.test(line)) {
        if (gross === null || val >= gross) gross = val;
      } else if (/(sous[\s-]*total|subtotal|total\s*(?:ht|net|hors\s*taxe|netto)|nettobetrag|base\s*imponible|tax[\s-]*exclusive)/i.test(line)) {
        if (net === null) net = val;
      } else if (/(?:\btva\b|\bmwst\b|\bvat\b|\btps\b|\btvq\b|\bgst\b|\bhst\b|\bi\.?v\.?a\.?\b|umsatzsteuer|taxe?s?\b)/i.test(line) && !/(?:total\s*ttc|hors\s*taxe|tax[\s-]*exclusive|vat\s*id|tva\s*intra)/i.test(line)) {
        taxSum += val;
        hasTaxLine = true;
      }
    }

    if (hasTaxLine) {
      vat = Number(taxSum.toFixed(2));
    }

    if (gross === null && net !== null && vat !== null) {
      gross = Number((net + vat).toFixed(2));
    } else if (net === null && gross !== null && vat !== null) {
      net = Number((gross - vat).toFixed(2));
    } else if (vat === null && gross !== null && net !== null && gross >= net) {
      vat = Number((gross - net).toFixed(2));
    }

    if (gross === null) {
      let maxAmt = null;
      for (const line of cleanLines) {
        if (/\btotal\b/i.test(line) && !/(?:sous[\s-]*total|subtotal|total\s*(?:ht|hors\s*taxe|net|netto))/i.test(line)) {
          const amounts = extractAmountsFromLine(line);
          if (amounts.length > 0) {
            const v = amounts[amounts.length - 1];
            if (maxAmt === null || v > maxAmt) maxAmt = v;
          }
        }
      }
      if (maxAmt !== null) gross = maxAmt;
      else if (net !== null && vat === null) gross = net;
    }

    return {
      id: `${fileName}-${Math.random().toString(36).slice(2, 8)}`,
      file: fileName,
      format: 'PDF (Text)',
      supplier,
      vatId,
      invoiceNumber,
      issueDate,
      dueDate,
      currency,
      net,
      vat,
      gross,
      flags: (gross === null && !supplier) ? ['NO_XML'] : [],
    };
  }

  async function parsePdfAttachment(file) {
    if (!global.pdfjsLib) {
      throw new Error('pdf.js library not loaded');
    }
    const buf = await file.arrayBuffer();
    const pdf = await global.pdfjsLib.getDocument({ data: buf }).promise;
    const attachments = await pdf.getAttachments();
    if (attachments) {
      const keys = Object.keys(attachments);
      const xmlKey =
        keys.find((k) => /factur-x|zugferd|xrechnung/i.test(k) && /\.xml$/i.test(k)) ||
        keys.find((k) => /\.xml$/i.test(k));
      if (xmlKey && attachments[xmlKey]?.content) {
        const xmlText = new TextDecoder('utf-8').decode(attachments[xmlKey].content);
        return parseXmlString(xmlText, file.name, 'PDF (XML)');
      }
    }
    const lines = await extractPdfTextLines(pdf);
    return parsePdfInvoiceText(lines, file.name);
  }

  async function parseInvoiceFile(file) {
    const lower = String(file.name || '').toLowerCase();
    if (lower.endsWith('.pdf')) {
      return parsePdfAttachment(file);
    }
    const text = await file.text();
    return parseXmlString(text, file.name);
  }

  function auditInvoices(rows) {
    const seen = new Set();
    for (const r of rows) {
      const flags = [];
      if (r.flags && r.flags.includes('NO_XML')) {
        flags.push('NO_XML');
      }
      const isPdfText = r.format === 'PDF (Text)';
      const missingCore = !r.supplier || !r.invoiceNumber || r.gross === null;
      if (missingCore || (!isPdfText && (!r.issueDate || !r.vatId))) {
        flags.push('MISSING');
      }
      if (r.net !== null && r.vat !== null && r.gross !== null) {
        if (Math.abs(r.net + r.vat - r.gross) > 0.02) {
          flags.push('MATH');
        }
      }
      const key = `${(r.supplier || '').trim().toLowerCase()}|${(r.invoiceNumber || '').trim().toLowerCase()}`;
      if (r.invoiceNumber && seen.has(key)) {
        flags.push('DUPLICATE');
      } else if (r.invoiceNumber) {
        seen.add(key);
      }
      r.flags = flags;
    }
    return rows;
  }

  function getSampleBatchXmls() {
    return [
      {
        name: 'RE-2026-1041_XRechnung.xml',
        xml: `<?xml version="1.0" encoding="UTF-8"?>
<ubl:Invoice xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
  <cbc:ID>RE-2026-1041</cbc:ID>
  <cbc:IssueDate>2026-11-04</cbc:IssueDate>
  <cbc:DueDate>2026-12-04</cbc:DueDate>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyName><cbc:Name>Hetzner Online GmbH</cbc:Name></cac:PartyName><cac:PartyTaxScheme><cbc:CompanyID>DE812871812</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">38.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="EUR">200.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="EUR">238.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="EUR">238.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
</ubl:Invoice>`,
      },
      {
        name: 'FAC-2026-889_FacturX.xml',
        xml: `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocument><ram:ID>FAC-2026-889</ram:ID><ram:IssueDateTime><udt:DateTimeString format="102">20261110</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement><ram:SellerTradeParty><ram:Name>OVHcloud SAS</ram:Name><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">FR22424761419</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty></ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode><ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime><udt:DateTimeString format="102">20261210</udt:DateTimeString></ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms><ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:TaxBasisTotalAmount>450.00</ram:TaxBasisTotalAmount><ram:TaxTotalAmount>90.00</ram:TaxTotalAmount><ram:GrandTotalAmount>540.00</ram:GrandTotalAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation></ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`,
      },
      {
        name: 'RE-2026-1041_Duplicate.xml',
        xml: `<?xml version="1.0" encoding="UTF-8"?>
<ubl:Invoice xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
  <cbc:ID>RE-2026-1041</cbc:ID>
  <cbc:IssueDate>2026-11-04</cbc:IssueDate>
  <cbc:DueDate>2026-12-04</cbc:DueDate>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyName><cbc:Name>Hetzner Online GmbH</cbc:Name></cac:PartyName><cac:PartyTaxScheme><cbc:CompanyID>DE812871812</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">38.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="EUR">200.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="EUR">238.00</cbc:TaxInclusiveAmount></cac:LegalMonetaryTotal>
</ubl:Invoice>`,
      },
      {
        name: 'INV-2026-302_VAT_Mismatch.xml',
        xml: `<?xml version="1.0" encoding="UTF-8"?>
<ubl:Invoice xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
  <cbc:ID>INV-2026-302</cbc:ID>
  <cbc:IssueDate>2026-11-18</cbc:IssueDate>
  <cbc:DueDate>2026-12-18</cbc:DueDate>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyName><cbc:Name>Nordic Freight Logistics AB</cbc:Name></cac:PartyName><cac:PartyTaxScheme><cbc:CompanyID>SE556012345601</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">25.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="EUR">100.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="EUR">135.00</cbc:TaxInclusiveAmount></cac:LegalMonetaryTotal>
</ubl:Invoice>`,
      },
    ];
  }

  global.EInvoiceParser = {
    parseUBL,
    parseCII,
    parseXmlString,
    parsePdfInvoiceText,
    parsePdfAttachment,
    parseInvoiceFile,
    auditInvoices,
    getSampleBatchXmls,
  };
})(window);
