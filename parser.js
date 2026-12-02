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
        return parseXmlString(xmlText, file.name, 'PDF');
      }
    }
    return {
      id: `${file.name}-${Math.random().toString(36).slice(2, 8)}`,
      file: file.name,
      format: 'PDF',
      supplier: '',
      vatId: '',
      invoiceNumber: '',
      issueDate: '',
      dueDate: '',
      currency: 'EUR',
      net: null,
      vat: null,
      gross: null,
      flags: ['NO_XML'],
    };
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
      if (!r.supplier || !r.invoiceNumber || !r.issueDate || !r.vatId || r.gross === null) {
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
    parsePdfAttachment,
    parseInvoiceFile,
    auditInvoices,
    getSampleBatchXmls,
  };
})(window);
