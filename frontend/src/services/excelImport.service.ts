import { read, utils } from 'xlsx';

export interface ExcelProductItem {
  code: string;
  name: string;
  brand: string;
  stock: number;
  purchasePrice: number;
  salePrice: number;
  retailPrice: number;
  repairerPrice: number;
  tva: number;
  boxSize: number;
  minStockAlert: number;
  rawRowIndex: number;
}

export interface ImportParseAnomaly {
  row: number;
  code: string;
  field: string;
  originalValue: string;
  adjustedValue: string | number;
  message: string;
}

export interface ExcelParseResult {
  fileName: string;
  totalRows: number;
  validItems: ExcelProductItem[];
  previewRows: ExcelProductItem[];
  anomalies: ImportParseAnomaly[];
  detectedColumns: string[];
}

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export async function parseStockExcel(file: File, defaultBrand = ''): Promise<ExcelParseResult> {
  const buffer = await file.arrayBuffer();
  const workbook = read(buffer, { type: 'array' });

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('Le fichier Excel ne contient aucune feuille.');
  }

  const sheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[sheetName];
  const rawRows = utils.sheet_to_json<Record<string, any>>(worksheet, { defval: '' });

  if (rawRows.length === 0) {
    throw new Error('La feuille Excel est vide.');
  }

  const firstRow = rawRows[0];
  const detectedColumns = Object.keys(firstRow);

  let codeKey = '';
  let nameKey = '';
  let stockKey = '';
  let purchasePriceKey = '';
  let salePriceKey = '';
  let retailPriceKey = '';
  let repairerPriceKey = '';
  let tvaKey = '';
  let boxSizeKey = '';
  let minStockAlertKey = '';

  for (const col of detectedColumns) {
    const norm = normalizeHeader(col);
    if (!codeKey && norm === 'code') {
      codeKey = col;
    } else if (!nameKey && (norm.includes('designation') || norm === 'nom' || norm === 'libelle')) {
      nameKey = col;
    } else if (!stockKey && (norm === 'stock' || (norm.startsWith('qte') && !norm.includes('cart')))) {
      stockKey = col;
    } else if (!purchasePriceKey && (norm.includes('pu achat') || norm.includes('prix achat') || norm.includes('achat'))) {
      purchasePriceKey = col;
    } else if (!retailPriceKey && (norm.includes('detail') || norm.includes('prix det') || norm.includes('vente det'))) {
      retailPriceKey = col;
    } else if (!repairerPriceKey && (norm.includes('reparateur') || norm.includes('prix rep') || norm.includes('vente rep'))) {
      repairerPriceKey = col;
    } else if (!salePriceKey && (norm.includes('prix vente gros') || norm.includes('vente gros') || norm.includes('prix gros') || norm.includes('prix vente'))) {
      salePriceKey = col;
    } else if (!tvaKey && norm === 'tva') {
      tvaKey = col;
    } else if (!boxSizeKey && (norm.includes('cart') || norm.includes('colisage'))) {
      boxSizeKey = col;
    } else if (!minStockAlertKey && (norm.includes('alerte') || norm.includes('seuil') || norm.includes('min'))) {
      minStockAlertKey = col;
    }
  }

  if (!codeKey) {
    throw new Error("Colonne 'Code' introuvable dans le fichier Excel. Veuillez vérifier les en-têtes.");
  }

  const anomalies: ImportParseAnomaly[] = [];
  const validItems: ExcelProductItem[] = [];

  for (let idx = 0; idx < rawRows.length; idx++) {
    const row = rawRows[idx];
    const rowNum = idx + 2;

    const rawCode = String(row[codeKey] || '').trim();
    if (!rawCode) {
      anomalies.push({
        row: rowNum,
        code: 'N/A',
        field: 'Code',
        originalValue: '',
        adjustedValue: 'Ignoré',
        message: 'Ligne ignorée : Code manquant ou vide.',
      });
      continue;
    }

    const code = rawCode.toUpperCase();
    const name = nameKey && row[nameKey] ? String(row[nameKey]).trim() : `Produit ${code}`;

    let stock = 0;
    const rawStock = stockKey ? row[stockKey] : 0;
    if (rawStock !== undefined && rawStock !== null && rawStock !== '') {
      const stockStr = String(rawStock).trim().replace(',', '.');
      const parsedStock = parseFloat(stockStr);
      if (isNaN(parsedStock)) {
        anomalies.push({
          row: rowNum,
          code,
          field: 'Stock',
          originalValue: String(rawStock),
          adjustedValue: 0,
          message: `Stock non numérique ('${rawStock}') ajusté à 0.`,
        });
        stock = 0;
      } else if (parsedStock < 0) {
        anomalies.push({
          row: rowNum,
          code,
          field: 'Stock',
          originalValue: String(rawStock),
          adjustedValue: 0,
          message: `Stock négatif (${parsedStock}) ajusté à 0.`,
        });
        stock = 0;
      } else {
        stock = Math.floor(parsedStock);
      }
    }

    let purchasePrice = 0.0;
    const rawPurchase = purchasePriceKey ? row[purchasePriceKey] : 0;
    if (rawPurchase !== undefined && rawPurchase !== null && rawPurchase !== '') {
      const purchaseStr = String(rawPurchase).trim().replace(',', '.');
      const parsed = parseFloat(purchaseStr);
      if (isNaN(parsed) || parsed < 0) {
        anomalies.push({
          row: rowNum,
          code,
          field: 'Pu Achat',
          originalValue: String(rawPurchase),
          adjustedValue: 0,
          message: `Prix d'achat invalide ('${rawPurchase}') ajusté à 0.00 DZD.`,
        });
        purchasePrice = 0.0;
      } else {
        purchasePrice = Number(parsed.toFixed(2));
      }
    }

    let salePrice = 0.0;
    const rawSale = salePriceKey ? row[salePriceKey] : 0;
    if (rawSale !== undefined && rawSale !== null && rawSale !== '') {
      const saleStr = String(rawSale).trim().replace(',', '.');
      const parsed = parseFloat(saleStr);
      if (isNaN(parsed) || parsed < 0) {
        anomalies.push({
          row: rowNum,
          code,
          field: 'Prix Vente Gros',
          originalValue: String(rawSale),
          adjustedValue: 0,
          message: `Prix de vente gros invalide ('${rawSale}') ajusté à 0.00 DZD.`,
        });
        salePrice = 0.0;
      } else {
        salePrice = Number(parsed.toFixed(2));
      }
    }

    let retailPrice = 0.0;
    const rawRetail = retailPriceKey ? row[retailPriceKey] : 0;
    if (rawRetail !== undefined && rawRetail !== null && rawRetail !== '') {
      const retailStr = String(rawRetail).trim().replace(',', '.');
      const parsed = parseFloat(retailStr);
      if (isNaN(parsed) || parsed < 0) {
        anomalies.push({
          row: rowNum,
          code,
          field: 'Prix Vente Détail',
          originalValue: String(rawRetail),
          adjustedValue: 0,
          message: `Prix de vente détail invalide ('${rawRetail}') ajusté à 0.00 DZD.`,
        });
        retailPrice = 0.0;
      } else {
        retailPrice = Number(parsed.toFixed(2));
      }
    }

    let repairerPrice = 0.0;
    const rawRepairer = repairerPriceKey ? row[repairerPriceKey] : 0;
    if (rawRepairer !== undefined && rawRepairer !== null && rawRepairer !== '') {
      const repStr = String(rawRepairer).trim().replace(',', '.');
      const parsed = parseFloat(repStr);
      if (isNaN(parsed) || parsed < 0) {
        anomalies.push({
          row: rowNum,
          code,
          field: 'Prix Réparateur',
          originalValue: String(rawRepairer),
          adjustedValue: 0,
          message: `Prix réparateur invalide ('${rawRepairer}') ajusté à 0.00 DZD.`,
        });
        repairerPrice = 0.0;
      } else {
        repairerPrice = Number(parsed.toFixed(2));
      }
    }

    let tva = 19.0;
    const rawTva = tvaKey ? row[tvaKey] : 19;
    if (rawTva !== undefined && rawTva !== null && rawTva !== '') {
      const tvaStr = String(rawTva).trim().replace(',', '.').replace('%', '');
      const parsed = parseFloat(tvaStr);
      if (!isNaN(parsed) && parsed >= 0) {
        tva = Number(parsed.toFixed(2));
      }
    }

    let boxSize = 0;
    const rawBox = boxSizeKey ? row[boxSizeKey] : 0;
    if (rawBox !== undefined && rawBox !== null && rawBox !== '') {
      const parsed = parseInt(String(rawBox).trim(), 10);
      if (!isNaN(parsed) && parsed >= 0) {
        boxSize = parsed;
      }
    }

    let minStockAlert = 1;
    const rawAlert = minStockAlertKey ? row[minStockAlertKey] : 1;
    if (rawAlert !== undefined && rawAlert !== null && rawAlert !== '') {
      const parsed = parseInt(String(rawAlert).trim(), 10);
      if (!isNaN(parsed) && parsed >= 0) {
        minStockAlert = parsed;
      }
    }

    validItems.push({
      code,
      name,
      brand: defaultBrand.trim(),
      stock,
      purchasePrice,
      salePrice,
      retailPrice,
      repairerPrice,
      tva,
      boxSize,
      minStockAlert,
      rawRowIndex: rowNum,
    });
  }

  return {
    fileName: file.name,
    totalRows: rawRows.length,
    validItems,
    previewRows: validItems.slice(0, 5),
    anomalies,
    detectedColumns,
  };
}

export interface ImportExecutionResult {
  totalProcessed: number;
  totalCreated: number;
  totalExisting: number;
  totalStockUpdated: number;
}

export async function executeChunkedImport(
  items: ExcelProductItem[],
  chunkSize: number = 1000,
  onProgress?: (progress: { currentBatch: number; totalBatches: number; percentage: number; processedCount: number }) => void
): Promise<ImportExecutionResult> {
  const { productService } = await import('./catalog.service');
  const totalItems = items.length;
  const totalBatches = Math.ceil(totalItems / chunkSize) || 1;

  let totalCreated = 0;
  let totalExisting = 0;
  let totalStockUpdated = 0;

  for (let b = 0; b < totalBatches; b++) {
    const start = b * chunkSize;
    const end = Math.min(start + chunkSize, totalItems);
    const chunk = items.slice(start, end);

    const res = await productService.importBatch(chunk);
    totalCreated += res.created;
    totalExisting += res.existing;
    totalStockUpdated += res.stockUpdated;

    if (onProgress) {
      const processedCount = end;
      const percentage = Math.round((processedCount / totalItems) * 100);
      onProgress({
        currentBatch: b + 1,
        totalBatches,
        percentage,
        processedCount,
      });
    }
  }

  return {
    totalProcessed: totalItems,
    totalCreated,
    totalExisting,
    totalStockUpdated,
  };
}
