import type { Sale } from '../types';
import { generateBarcodeSvg, formatTradeBarcode } from './barcode';
import {
  formatInvoiceAmount,
  formatInvoiceDate,
  formatInvoicePrintTimestamp,
  extractInvoiceSequence,
} from './formatters';

export interface PosPrintOptions {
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

/**
 * Builds a single fluid, print-driver-adaptive HTML document with no hardcoded
 * `@page size`, so the user chooses any paper size (80mm, A5, A4, Letter, etc.)
 * directly in the browser/OS print settings dialog.
 * - On sheet widths (> 95mm: A5, A4, Letter), renders the Bon de Caisse table.
 * - On narrow roll widths (<= 95mm: 80mm / 58mm thermal paper), automatically
 *   switches to the compact single-column thermal receipt layout.
 */
export function buildPosPrintHtml(sale: Sale, options: PosPrintOptions): string {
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
    height: 34,
    moduleWidth: 1.2,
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

  const sheetRowsHtml = (sale.items || [])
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

  const thermalItemsHtml = (sale.items || [])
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
  <title>Bon de Caisse ${escapeHtml(seq)}</title>
  <style>
    @page {
      margin: 5mm;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      background: #fff;
      color: #000;
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, Arial, sans-serif;
      font-size: 12px;
      line-height: 1.32;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .bold { font-weight: 700; }
    .mono { font-family: ui-monospace, Consolas, monospace; }
    .upper { text-transform: uppercase; }
    .danger { color: #b91c1c; }

    /* ===== SHEET MODE (A4 / A5 / Letter / custom sheets) ===== */
    .sheet-layout { display: block; width: 100%; }
    .thermal-layout { display: none; }

    .header { text-align: center; margin-bottom: 6px; }
    .company-title { font-size: 15px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.4px; margin: 0 0 2px 0; }
    .company-sub { font-size: 11.5px; font-weight: 600; margin: 0 0 2px 0; }
    .divider { border-top: 1.5px solid #000; margin: 6px 0; }
    .meta-grid { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 6px; }
    .meta-col { flex: 1; min-width: 0; }
    .meta-center { flex: 0 0 auto; text-align: center; }
    .meta-center svg { max-width: 100%; height: auto; }
    .meta-right { text-align: right; }
    .doc-type { font-weight: 700; text-decoration: underline; margin-bottom: 3px; }
    .meta-line { margin-bottom: 2px; }
    .barcode-num { font-family: ui-monospace, Consolas, monospace; font-size: 10px; letter-spacing: 0.8px; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; font-size: 11.5px; }
    thead th { padding: 5px 4px; border-bottom: 1.2px solid #000; font-weight: 700; text-align: left; }
    tbody td { padding: 4.5px 4px; border-bottom: 1px solid #e5e5e5; vertical-align: middle; }
    tr { page-break-inside: avoid; }
    .col-check { width: 22px; text-align: center; }
    .picker-box { width: 11px; height: 11px; border: 1.1px solid #000; margin: 0 auto; }
    .col-code { width: 82px; font-family: ui-monospace, Consolas, monospace; }
    .col-name { text-transform: uppercase; word-break: break-word; }
    .col-qty { width: 52px; text-align: right; padding-right: 8px; }
    .col-price { width: 84px; text-align: right; padding-right: 8px; font-family: ui-monospace, Consolas, monospace; }
    .col-total { width: 94px; text-align: right; font-family: ui-monospace, Consolas, monospace; }
    .footer { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-top: 12px; page-break-inside: avoid; }
    .footer-left { display: flex; flex-direction: column; gap: 4px; }
    .footer-right { display: flex; flex-direction: column; align-items: flex-end; min-width: 195px; gap: 3px; }
    .total-box { display: flex; justify-content: space-between; gap: 12px; width: 100%; font-size: 13.5px; font-weight: 800; border-top: 1.5px solid #000; padding-top: 4px; }
    .sub-row { display: flex; justify-content: space-between; gap: 12px; width: 100%; font-size: 11px; }

    /* Compact adjustments for A5 (~148mm) */
    @media (max-width: 165mm) {
      html, body { font-size: 10.5px; }
      .company-title { font-size: 13px; }
      table { font-size: 10px; }
      thead th, tbody td { padding: 3.5px 3px; }
      .col-code { width: 64px; }
      .col-qty { width: 40px; }
      .col-price { width: 64px; }
      .col-total { width: 72px; }
      .footer-right { min-width: 165px; }
      .total-box { font-size: 12px; }
    }

    /* ===== THERMAL ROLL MODE (80mm / 58mm) ===== */
    @media (max-width: 95mm) {
      @page { margin: 2mm; }
      .sheet-layout { display: none; }
      .thermal-layout {
        display: block;
        width: 100%;
        font-size: 10.5px;
        line-height: 1.3;
      }
      .t-center { text-align: center; }
      .t-company { font-size: 13px; font-weight: 800; text-transform: uppercase; margin: 0 0 2px 0; }
      .t-sub { font-size: 9.5px; margin: 0 0 1px 0; }
      .t-sep { border-top: 1px dashed #000; margin: 5px 0; }
      .t-sep-solid { border-top: 1.5px solid #000; margin: 5px 0; }
      .t-meta { display: flex; justify-content: space-between; gap: 4px; font-size: 10px; margin-bottom: 2px; }
      .t-item { padding: 3px 0; border-bottom: 1px dotted #999; }
      .t-item:last-child { border-bottom: none; }
      .t-item-name { font-weight: 700; font-size: 10px; text-transform: uppercase; word-break: break-word; }
      .t-item-calc { display: flex; justify-content: space-between; align-items: baseline; gap: 4px; font-size: 9.5px; margin-top: 1px; }
      .t-item-ref { color: #333; font-family: ui-monospace, Consolas, monospace; font-size: 9px; }
      .t-item-math { font-family: ui-monospace, Consolas, monospace; white-space: nowrap; }
      .t-total { display: flex; justify-content: space-between; font-size: 12.5px; font-weight: 800; margin: 4px 0; }
      .t-row { display: flex; justify-content: space-between; font-size: 10px; margin: 2px 0; }
      .t-barcode { margin-top: 6px; text-align: center; }
      .t-barcode svg { max-width: 100%; height: auto; }
      .t-footer-note { font-size: 9px; margin-top: 5px; text-align: center; }
    }
  </style>
</head>
<body>
  <!-- Sheet Layout (A4 / A5 / Letter / custom sheets) -->
  <div class="sheet-layout">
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
      <tbody>${sheetRowsHtml}</tbody>
    </table>
    <footer class="footer">
      <div class="footer-left">
        <div><span class="bold">Statut Règlement :</span> <span class="bold upper">${escapeHtml(getPaymentStatusLabel(sale))}</span></div>
        <div><span class="bold">Émis Par :</span> <span class="bold upper">${escapeHtml(sale.createdByName || sale.userName || 'Caissier')}</span></div>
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

  <!-- Thermal Receipt Layout (auto-activated when print paper width <= 95mm) -->
  <div class="thermal-layout">
    <div class="t-center">
      <div class="t-company">${escapeHtml(options.companyName || 'Mon Entreprise')}</div>
      ${options.companyAddress ? `<div class="t-sub">${escapeHtml(options.companyAddress)}</div>` : ''}
      ${options.companyPhone ? `<div class="t-sub">Tél: ${escapeHtml(options.companyPhone)}</div>` : ''}
    </div>
    <div class="t-sep-solid"></div>
    <div class="t-meta"><span><strong>Bon N°:</strong> ${escapeHtml(seq)}</span><span>${escapeHtml(saleDateStr)}</span></div>
    <div class="t-meta"><span><strong>Client:</strong> ${escapeHtml(clientName)}${escapeHtml(clientCode)}</span></div>
    ${clientPhone ? `<div class="t-meta"><span><strong>Tél:</strong> ${escapeHtml(clientPhone)}</span></div>` : ''}
    <div class="t-meta"><span><strong>Statut:</strong> ${escapeHtml(getPaymentStatusLabel(sale))}</span><span>${escapeHtml(sale.items?.length || 0)} art.</span></div>
    <div class="t-sep"></div>
    <div>${thermalItemsHtml}</div>
    <div class="t-sep-solid"></div>
    <div class="t-total">
      <span>TOTAL</span>
      <span class="mono">${escapeHtml(formatInvoiceAmount(sale.totalAmount))} DA</span>
    </div>
    ${advanceDeducted > 0 ? `<div class="t-row"><span>Avoir déduit :</span><span class="mono bold">- ${escapeHtml(formatInvoiceAmount(advanceDeducted))} DA</span></div>` : ''}
    ${paidAmount > 0 ? `<div class="t-row"><span>Total réglé :</span><span class="mono bold">${escapeHtml(formatInvoiceAmount(paidAmount))} DA</span></div>` : ''}
    ${remaining > 0 ? `<div class="t-row"><span>Reste dû :</span><span class="mono bold">${escapeHtml(formatInvoiceAmount(remaining))} DA</span></div>` : ''}
    ${hasCashTender ? `<div class="t-row"><span>Reçu espèces :</span><span class="mono">${escapeHtml(formatInvoiceAmount(options.amountReceived!))} DA</span></div>` : ''}
    ${hasCashTender && options.changeDue !== undefined && options.changeDue !== null && options.changeDue >= 0 ? `<div class="t-row bold"><span>Rendu monnaie :</span><span class="mono">${escapeHtml(formatInvoiceAmount(options.changeDue))} DA</span></div>` : ''}
    ${showSolde ? `<div class="t-sep"></div><div class="t-row bold"><span>Solde Client :</span><span class="mono">${escapeHtml(formatInvoiceAmount(resolvedBalance!))} DA</span></div>` : ''}
    <div class="t-sep"></div>
    <div class="t-meta"><span>Par: ${escapeHtml(sale.createdByName || sale.userName || 'Caissier')}</span>${cartons > 0 ? `<span>Cartons: ${escapeHtml(cartons)}</span>` : ''}</div>
    <div class="t-barcode">
      ${barcodeSvg}
      <div class="barcode-num mono">${escapeHtml(barcodeText)}</div>
    </div>
    <div class="t-footer-note">Imprimé le ${escapeHtml(printTimeStr)} — Merci de votre visite</div>
  </div>
</body>
</html>`;
}

/**
 * Prints a POS sale inside an isolated hidden iframe with fluid paper-adaptive
 * layout so the user picks any paper size (80mm, A5, A4, etc.) in the browser/OS
 * print settings dialog without hiding or resetting open POS tabs.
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
