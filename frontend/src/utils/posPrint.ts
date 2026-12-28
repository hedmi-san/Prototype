import type { Sale } from '../types';
import type { PosPrintFormat } from '../stores/pos.store';
import { generateBarcodeSvg, formatTradeBarcode } from './barcode';
import {
  formatInvoiceAmount,
  formatInvoiceDate,
  formatInvoicePrintTimestamp,
  extractInvoiceSequence,
} from './formatters';

export interface PosPrintOptions {
  format: PosPrintFormat;
  companyName: string;
  companyAddress?: string;
  companyPhone?: string;
  amountReceived?: number | null;
  changeDue?: number | null;
  clientBalance?: number | null;
}

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isWalkIn(sale: Sale): boolean {
  const code = (sale.clientCode || '').toUpperCase().trim();
  const name = (sale.clientName || '').toUpperCase().trim();
  return (
    code === 'CLT-COMPTOIR' ||
    name.includes('PASSAGER') ||
    name.includes('COMPTOIR') ||
    Boolean(sale.clientIsDefault) ||
    sale.clientId === 1
  );
}

function getDisplayClientName(sale: Sale): string {
  const custName = sale.customerName?.trim();
  const clName = sale.clientName?.trim();
  if (isWalkIn(sale)) {
    if (
      custName &&
      !['CLIENT PASSAGER / COMPTOIR', 'CLIENT PASSAGER', 'CLIENT COMPTOIR'].includes(custName.toUpperCase())
    ) {
      return custName;
    }
    return clName || custName || 'Client Passager / Comptoir';
  }
  return custName || clName || 'DIVERS';
}

function getPaymentStatusLabel(sale: Sale): string {
  if (sale.status === 'CANCELLED') return 'ANNULÉE';
  if (sale.paymentStatus === 'PAID') return 'PAYÉE COMPTANT';
  if (sale.paymentStatus === 'PARTIALLY_PAID') return 'PARTIELLEMENT RÉGLÉE';
  return 'À CRÉDIT (NON PAYÉE)';
}

function computeCartonCount(sale: Sale): number {
  if (!sale.items || sale.items.length === 0) return 0;
  return sale.items.reduce((total, item) => {
    const boxSize = (item as any).productBoxSize ?? (item as any).boxSize ?? 0;
    if (boxSize > 0 && item.quantity > 0) {
      return total + Math.floor(item.quantity / boxSize);
    }
    return total;
  }, 0);
}

function buildThermal80mmHtml(sale: Sale, options: PosPrintOptions): string {
  const seq = extractInvoiceSequence(sale.invoiceNumber, sale.id);
  const saleDateStr = formatInvoiceDate(sale.saleDate || sale.createdAt);
  const printTimeStr = formatInvoicePrintTimestamp(new Date());
  const clientName = getDisplayClientName(sale);
  const clientCode = !isWalkIn(sale) && sale.clientCode ? ` (${sale.clientCode})` : '';
  const clientPhone = sale.customerPhone && sale.customerPhone !== 'N/A' ? sale.customerPhone.trim() : '';
  const barcodeText = formatTradeBarcode(sale.saleDate || sale.createdAt, sale.invoiceNumber, sale.id);
  const barcodeSvg = generateBarcodeSvg(barcodeText, {
    height: 30,
    moduleWidth: 1.05,
    quietZone: 3,
    barColor: '#000000',
  });

  const advanceDeducted = Number(sale.advanceDeducted || 0);
  const paidAmount = Number(sale.paidAmount || 0);
  const cashPaid = Math.max(0, paidAmount - advanceDeducted);
  const remaining = Math.max(0, sale.remainingAmount ?? sale.totalAmount - paidAmount);
  const cartons = computeCartonCount(sale);
  const resolvedBalance =
    options.clientBalance !== undefined && options.clientBalance !== null
      ? options.clientBalance
      : sale.clientBalance;
  const showSolde = !isWalkIn(sale) && resolvedBalance !== undefined && resolvedBalance !== null;
  const hasCashTender =
    options.amountReceived !== undefined &&
    options.amountReceived !== null &&
    options.amountReceived > 0 &&
    cashPaid > 0;

  const itemsHtml = (sale.items || [])
    .map((item) => {
      const subtotal = item.subtotal || item.quantity * item.unitPrice;
      return `
        <div class="t-item">
          <div class="t-item-name">${escapeHtml(item.productName)}</div>
          <div class="t-item-calc">
            <span class="t-item-ref">${escapeHtml(item.productReference || '')}</span>
            <span class="t-item-math">${escapeHtml(item.quantity)} &times; ${escapeHtml(formatInvoiceAmount(item.unitPrice))} = <strong>${escapeHtml(formatInvoiceAmount(subtotal))}</strong></span>
          </div>
        </div>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>Ticket ${escapeHtml(seq)}</title>
  <style>
    @page {
      size: 80mm auto;
      margin: 2mm;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      background: #fff;
      color: #000;
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
      font-size: 11px;
      line-height: 1.3;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .receipt {
      width: 100%;
      max-width: 74mm;
      margin: 0 auto;
      padding: 1mm 1.5mm;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .mono { font-family: ui-monospace, Consolas, monospace; }
    .company-name { font-size: 13px; font-weight: 800; text-transform: uppercase; margin: 0 0 2px 0; }
    .company-sub { font-size: 10px; margin: 0 0 1px 0; }
    .sep { border-top: 1px dashed #000; margin: 5px 0; }
    .sep-solid { border-top: 1.5px solid #000; margin: 5px 0; }
    .meta-row { display: flex; justify-content: space-between; gap: 4px; font-size: 10.5px; margin-bottom: 2px; }
    .t-item { padding: 3px 0; border-bottom: 1px dotted #999; }
    .t-item:last-child { border-bottom: none; }
    .t-item-name { font-weight: 700; font-size: 10.5px; text-transform: uppercase; word-break: break-word; }
    .t-item-calc { display: flex; justify-content: space-between; align-items: baseline; gap: 4px; font-size: 10px; margin-top: 1px; }
    .t-item-ref { color: #333; font-family: ui-monospace, Consolas, monospace; font-size: 9.5px; }
    .t-item-math { font-family: ui-monospace, Consolas, monospace; white-space: nowrap; }
    .total-row { display: flex; justify-content: space-between; font-size: 13px; font-weight: 800; margin: 4px 0; }
    .sub-row { display: flex; justify-content: space-between; font-size: 10.5px; margin: 2px 0; }
    .barcode-wrap { margin-top: 6px; text-align: center; }
    .barcode-wrap svg { max-width: 100%; height: auto; }
    .barcode-num { font-size: 9px; letter-spacing: 1px; margin-top: 1px; }
    .footer-note { font-size: 9.5px; margin-top: 6px; text-align: center; }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="center">
      <div class="company-name">${escapeHtml(options.companyName || 'Mon Entreprise')}</div>
      ${options.companyAddress ? `<div class="company-sub">${escapeHtml(options.companyAddress)}</div>` : ''}
      ${options.companyPhone ? `<div class="company-sub">Tél: ${escapeHtml(options.companyPhone)}</div>` : ''}
    </div>
    <div class="sep-solid"></div>
    <div class="meta-row"><span><strong>Bon N°:</strong> ${escapeHtml(seq)}</span><span>${escapeHtml(saleDateStr)}</span></div>
    <div class="meta-row"><span><strong>Client:</strong> ${escapeHtml(clientName)}${escapeHtml(clientCode)}</span></div>
    ${clientPhone ? `<div class="meta-row"><span><strong>Tél:</strong> ${escapeHtml(clientPhone)}</span></div>` : ''}
    <div class="meta-row"><span><strong>Statut:</strong> ${escapeHtml(getPaymentStatusLabel(sale))}</span><span>${escapeHtml(sale.items?.length || 0)} art.</span></div>
    <div class="sep"></div>
    <div class="items-list">${itemsHtml}</div>
    <div class="sep-solid"></div>
    <div class="total-row">
      <span>TOTAL</span>
      <span class="mono">${escapeHtml(formatInvoiceAmount(sale.totalAmount))} DA</span>
    </div>
    ${advanceDeducted > 0 ? `<div class="sub-row"><span>Avoir déduit :</span><span class="mono bold">- ${escapeHtml(formatInvoiceAmount(advanceDeducted))} DA</span></div>` : ''}
    ${paidAmount > 0 ? `<div class="sub-row"><span>Total réglé :</span><span class="mono bold">${escapeHtml(formatInvoiceAmount(paidAmount))} DA</span></div>` : ''}
    ${remaining > 0 ? `<div class="sub-row"><span>Reste dû :</span><span class="mono bold">${escapeHtml(formatInvoiceAmount(remaining))} DA</span></div>` : ''}
    ${hasCashTender ? `<div class="sub-row"><span>Reçu espèces :</span><span class="mono">${escapeHtml(formatInvoiceAmount(options.amountReceived!))} DA</span></div>` : ''}
    ${hasCashTender && options.changeDue !== undefined && options.changeDue !== null && options.changeDue >= 0 ? `<div class="sub-row bold"><span>Rendu monnaie :</span><span class="mono">${escapeHtml(formatInvoiceAmount(options.changeDue))} DA</span></div>` : ''}
    ${showSolde ? `<div class="sep"></div><div class="sub-row bold"><span>Solde Client :</span><span class="mono">${escapeHtml(formatInvoiceAmount(resolvedBalance!))} DA</span></div>` : ''}
    <div class="sep"></div>
    <div class="meta-row"><span>Servi par: ${escapeHtml(sale.employeeName || sale.createdByName || sale.userName || 'Caissier')}</span>${cartons > 0 ? `<span>Cartons: ${escapeHtml(cartons)}</span>` : ''}</div>
    <div class="barcode-wrap">
      ${barcodeSvg}
      <div class="barcode-num mono">${escapeHtml(barcodeText)}</div>
    </div>
    <div class="footer-note">Imprimé le ${escapeHtml(printTimeStr)} — Merci de votre visite</div>
  </div>
</body>
</html>`;
}

function buildSheetBonHtml(sale: Sale, options: PosPrintOptions): string {
  const isA5 = options.format === 'A5';
  const isAuto = options.format === 'auto';
  const seq = extractInvoiceSequence(sale.invoiceNumber, sale.id);
  const saleDateStr = formatInvoiceDate(sale.saleDate || sale.createdAt);
  const printTimeStr = formatInvoicePrintTimestamp(new Date());
  const clientName = getDisplayClientName(sale);
  const clientCode = !isWalkIn(sale) && sale.clientCode ? ` (${sale.clientCode})` : '';
  const clientPhone = sale.customerPhone && sale.customerPhone !== 'N/A' ? sale.customerPhone.trim() : '';
  const clientAddress =
    sale.clientAddress && !(isWalkIn(sale) && sale.clientAddress.toLowerCase().includes('comptoir'))
      ? sale.clientAddress.trim()
      : '';
  const cartons = computeCartonCount(sale);
  const barcodeText = formatTradeBarcode(sale.saleDate || sale.createdAt, sale.invoiceNumber, sale.id);
  const barcodeSvg = generateBarcodeSvg(barcodeText, {
    height: isA5 ? 28 : 36,
    moduleWidth: isA5 ? 1.05 : 1.3,
    quietZone: 4,
    barColor: '#000000',
  });

  const advanceDeducted = Number(sale.advanceDeducted || 0);
  const paidAmount = Number(sale.paidAmount || 0);
  const cashPaid = Math.max(0, paidAmount - advanceDeducted);
  const remaining = Math.max(0, sale.remainingAmount ?? sale.totalAmount - paidAmount);
  const resolvedBalance =
    options.clientBalance !== undefined && options.clientBalance !== null
      ? options.clientBalance
      : sale.clientBalance;
  const showSolde = !isWalkIn(sale) && resolvedBalance !== undefined && resolvedBalance !== null;
  const hasCashTender =
    options.amountReceived !== undefined &&
    options.amountReceived !== null &&
    options.amountReceived > 0 &&
    cashPaid > 0;

  const pageRule = isA5
    ? '@page { size: A5 portrait; margin: 6mm; }'
    : isAuto
    ? '@page { margin: 6mm; }'
    : '@page { size: A4 portrait; margin: 10mm; }';

  const baseFontSize = isA5 ? '10.5px' : '12.5px';
  const titleFontSize = isA5 ? '13px' : '15px';
  const tableFontSize = isA5 ? '10px' : '12px';

  const rowsHtml = (sale.items || [])
    .map((item) => {
      const subtotal = item.subtotal || item.quantity * item.unitPrice;
      return `
        <tr>
          <td class="col-check"><div class="picker-box"></div></td>
          <td class="col-code bold">${escapeHtml(item.productReference || '—')}</td>
          <td class="col-name">${escapeHtml(item.productName)}</td>
          <td class="col-qty bold">${escapeHtml(item.quantity)}</td>
          <td class="col-price">${escapeHtml(formatInvoiceAmount(item.unitPrice))}</td>
          <td class="col-total bold">${escapeHtml(formatInvoiceAmount(subtotal))}</td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>Bon de Caisse ${escapeHtml(seq)}</title>
  <style>
    ${pageRule}
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      background: #fff;
      color: #000;
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, Arial, sans-serif;
      font-size: ${baseFontSize};
      line-height: 1.32;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      width: 100%;
      margin: 0 auto;
      padding: 0;
    }
    .header { text-align: center; margin-bottom: 6px; }
    .company-title { font-size: ${titleFontSize}; font-weight: 800; text-transform: uppercase; letter-spacing: 0.4px; margin: 0 0 2px 0; }
    .company-sub { font-size: ${isA5 ? '10px' : '12px'}; font-weight: 600; margin: 0 0 2px 0; }
    .divider { border-top: 1.5px solid #000; margin: 6px 0; }
    .meta-grid { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 6px; }
    .meta-col { flex: 1; min-width: 0; }
    .meta-center { flex: 0 0 auto; text-align: center; }
    .meta-right { text-align: right; }
    .doc-type { font-weight: 700; text-decoration: underline; margin-bottom: 3px; }
    .meta-line { margin-bottom: 2px; }
    .barcode-num { font-family: ui-monospace, Consolas, monospace; font-size: ${isA5 ? '9px' : '10.5px'}; letter-spacing: 0.8px; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; font-size: ${tableFontSize}; }
    thead th { padding: ${isA5 ? '4px 3px' : '6px 4px'}; border-bottom: 1.2px solid #000; font-weight: 700; text-align: left; }
    tbody td { padding: ${isA5 ? '3.5px 3px' : '5px 4px'}; border-bottom: 1px solid #e5e5e5; vertical-align: middle; }
    tr { page-break-inside: avoid; }
    .col-check { width: 22px; text-align: center; }
    .picker-box { width: 11px; height: 11px; border: 1.1px solid #000; margin: 0 auto; }
    .col-code { width: ${isA5 ? '68px' : '90px'}; font-family: ui-monospace, Consolas, monospace; }
    .col-name { text-transform: uppercase; word-break: break-word; }
    .col-qty { width: ${isA5 ? '44px' : '65px'}; text-align: right; padding-right: 8px; }
    .col-price { width: ${isA5 ? '68px' : '92px'}; text-align: right; padding-right: 8px; font-family: ui-monospace, Consolas, monospace; }
    .col-total { width: ${isA5 ? '76px' : '102px'}; text-align: right; font-family: ui-monospace, Consolas, monospace; }
    .footer { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-top: 12px; page-break-inside: avoid; }
    .footer-left { display: flex; flex-direction: column; gap: 4px; }
    .footer-right { display: flex; flex-direction: column; align-items: flex-end; min-width: ${isA5 ? '170px' : '220px'}; gap: 3px; }
    .total-box { display: flex; justify-content: space-between; gap: 12px; width: 100%; font-size: ${isA5 ? '12px' : '14px'}; font-weight: 800; border-top: 1.5px solid #000; padding-top: 4px; }
    .sub-row { display: flex; justify-content: space-between; gap: 12px; width: 100%; font-size: ${isA5 ? '10px' : '11.5px'}; }
    .bold { font-weight: 700; }
    .mono { font-family: ui-monospace, Consolas, monospace; }
    .upper { text-transform: uppercase; }
    .danger { color: #b91c1c; }
  </style>
</head>
<body>
  <div class="sheet">
    <header class="header">
      <h1 class="company-title">${escapeHtml(options.companyName || 'Mon Entreprise')}</h1>
      ${options.companyAddress ? `<div class="company-sub">${escapeHtml(options.companyAddress)}</div>` : ''}
      ${options.companyPhone ? `<div class="company-sub">${escapeHtml(options.companyPhone)}</div>` : ''}
    </header>
    <div class="divider"></div>
    <section class="meta-grid">
      <div class="meta-col">
        <div class="doc-type">Vente</div>
        <div class="meta-line">Bon de Caisse N° <strong class="mono">${escapeHtml(seq)}</strong></div>
        <div class="meta-line">Client : <strong>${escapeHtml(clientName)}${escapeHtml(clientCode)}</strong></div>
        ${clientPhone ? `<div class="meta-line">Tél : ${escapeHtml(clientPhone)}</div>` : ''}
        ${clientAddress ? `<div class="meta-line">Adresse : ${escapeHtml(clientAddress)}</div>` : ''}
      </div>
      <div class="meta-col meta-center">
        <div>${barcodeSvg}</div>
        <div class="barcode-num">${escapeHtml(barcodeText)}</div>
      </div>
      <div class="meta-col meta-right">
        <div class="meta-line bold">Date du Bon : ${escapeHtml(saleDateStr)}</div>
        <div class="meta-line">Imprimé le : ${escapeHtml(printTimeStr)}</div>
        <div class="meta-line bold">Nombre de Produits : ${escapeHtml(sale.items?.length || 0)}</div>
      </div>
    </section>
    <div class="divider"></div>
    <table>
      <thead>
        <tr>
          <th class="col-check"></th>
          <th class="col-code">Code Art.</th>
          <th class="col-name">Désignation</th>
          <th class="col-qty">Qté</th>
          <th class="col-price">Prix</th>
          <th class="col-total">Total</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <footer class="footer">
      <div class="footer-left">
        <div><span class="bold">Statut Règlement :</span> <span class="bold upper">${escapeHtml(getPaymentStatusLabel(sale))}</span></div>
        ${sale.createdByName && sale.employeeName && sale.createdByName !== sale.employeeName ? `<div><span class="bold">Émis Par :</span> <span class="upper">${escapeHtml(sale.createdByName)}</span></div>` : ''}
        <div><span class="bold">Servi Par :</span> <span class="bold upper">${escapeHtml(sale.employeeName || sale.createdByName || sale.userName || 'Caissier')}</span></div>
        <div><span class="bold">Nombre de Cartons :</span> <span class="bold">${escapeHtml(cartons)}</span></div>
        ${showSolde ? `<div><span class="bold">Solde Client :</span> <span class="bold mono">${escapeHtml(formatInvoiceAmount(resolvedBalance!))} DA</span></div>` : ''}
      </div>
      <div class="footer-right">
        <div class="total-box">
          <span>Total Facture :</span>
          <span class="mono">${escapeHtml(formatInvoiceAmount(sale.totalAmount))} DA</span>
        </div>
        ${advanceDeducted > 0 ? `<div class="sub-row"><span>Déduit de l'Avoir :</span><strong class="mono">- ${escapeHtml(formatInvoiceAmount(advanceDeducted))} DA</strong></div>` : ''}
        ${cashPaid > 0 && (advanceDeducted > 0 || sale.paymentStatus !== 'PAID') ? `<div class="sub-row"><span>Versé (Paiement) :</span><strong class="mono">${escapeHtml(formatInvoiceAmount(cashPaid))} DA</strong></div>` : ''}
        ${sale.paymentStatus !== 'PAID' || advanceDeducted > 0 ? `<div class="sub-row"><span>Total Réglé :</span><strong class="mono">${escapeHtml(formatInvoiceAmount(paidAmount))} DA</strong></div>` : ''}
        ${remaining > 0 ? `<div class="sub-row danger"><span>Reste Dû :</span><strong class="mono">${escapeHtml(formatInvoiceAmount(remaining))} DA</strong></div>` : ''}
        ${hasCashTender ? `<div class="sub-row"><span>Reçu Espèces :</span><span class="mono">${escapeHtml(formatInvoiceAmount(options.amountReceived!))} DA</span></div>` : ''}
        ${hasCashTender && options.changeDue !== undefined && options.changeDue !== null && options.changeDue >= 0 ? `<div class="sub-row bold"><span>Rendu Monnaie :</span><span class="mono">${escapeHtml(formatInvoiceAmount(options.changeDue))} DA</span></div>` : ''}
      </div>
    </footer>
  </div>
</body>
</html>`;
}

export function buildPosPrintHtml(sale: Sale, options: PosPrintOptions): string {
  if (options.format === '80mm') {
    return buildThermal80mmHtml(sale, options);
  }
  return buildSheetBonHtml(sale, options);
}

/**
 * Prints a POS sale inside an isolated hidden iframe with dynamic @page sizing
 * so the active POS workspace and its open customer tabs never flicker or hide.
 */
export function printPosSale(sale: Sale, options: PosPrintOptions): void {
  const html = buildPosPrintHtml(sale, options);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';

  document.body.appendChild(iframe);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      iframe.parentNode?.removeChild(iframe);
    } catch {
      // ignore if already removed
    }
  };

  const safetyTimer = window.setTimeout(cleanup, 60000);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    window.clearTimeout(safetyTimer);
    cleanup();
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  win.addEventListener('afterprint', () => {
    window.clearTimeout(safetyTimer);
    window.setTimeout(cleanup, 250);
  });

  // Allow layout & SVG barcode paint before invoking print dialog
  window.setTimeout(() => {
    try {
      win.focus();
      win.print();
    } catch (err) {
      console.error('POS iframe print failed:', err);
      window.clearTimeout(safetyTimer);
      cleanup();
    }
  }, 120);
}
