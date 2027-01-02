import { Router } from 'express';
import type { PoolClient } from 'pg';
import { query, runTransaction } from '../db/database.js';
import { sendSuccess, sendError } from '../common/response.js';
import { generateCsv, sendCsv, CsvColumn } from '../common/csv.js';
import { authenticate, requireRole, AuthRequest, logAudit } from '../middleware/auth.js';
import type { UserContext } from '../types/index.js';

const router = Router();

const PRE_RECEPTION_STATUSES = new Set(['PENDING', 'CONFIRMED']);

function isPreReceptionStatus(status?: string | null): boolean {
  return Boolean(status && PRE_RECEPTION_STATUSES.has(status));
}

function mapPurchaseRow(p: any, items: any[]) {
  const isPreReception = isPreReceptionStatus(p.status);
  return {
    id: p.id,
    purchaseNumber: p.purchase_number,
    supplierInvoiceNumber: p.supplier_invoice_number || '',
    userId: p.user_id,
    userName: p.user_name,
    createdById: p.user_id,
    createdByName: p.user_name,
    supplierId: p.supplier_id,
    supplierName: p.supplier_record_name || p.supplier_name || 'Fournisseur Divers / Comptant',
    supplierCode: p.supplier_code || '',
    supplierIsDefault: Boolean(p.supplier_is_default || p.supplier_code === 'FRN-DIVERS'),
    supplierPhone: p.supplier_phone || p.supplier_record_phone || '',
    supplierAddress: p.supplier_address || '',
    supplierRc: p.supplier_rc || '',
    supplierNif: p.supplier_nif || '',
    supplierArt: p.supplier_art || '',
    supplierNis: p.supplier_nis || '',
    totalAmount: Number(p.total_amount),
    paidAmount: Number(p.paid_amount || 0),
    advanceDeducted: Number(p.advance_deducted || 0),
    remainingAmount: isPreReception ? 0 : Math.max(0, Number(p.total_amount) - Number(p.paid_amount || 0)),
    paymentStatus:
      p.payment_status ||
      (isPreReception ? 'NOT_DUE' : (Number(p.paid_amount) >= Number(p.total_amount) ? 'PAID' : 'UNPAID')),
    status: p.status,
    notes: p.notes || '',
    purchaseDate: p.purchase_date || p.created_at,
    confirmedAt: p.confirmed_at || null,
    receivedAt: p.received_at || null,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    items,
  };
}

async function fetchFullPurchaseById(id: number) {
  const purRes = await query(`
    SELECT pur.id, pur.purchase_number, pur.supplier_invoice_number,
           pur.user_id, u.full_name as user_name,
           pur.supplier_id, sup.name as supplier_record_name, sup.code as supplier_code,
           sup.phone as supplier_record_phone, sup.address as supplier_address,
           sup.rc as supplier_rc, sup.nif as supplier_nif, sup.art as supplier_art, sup.nis as supplier_nis,
           sup.is_default as supplier_is_default,
           pur.supplier_name, pur.supplier_phone,
           pur.total_amount, pur.paid_amount, pur.advance_deducted, pur.payment_status, pur.status,
           pur.notes, COALESCE(pur.purchase_date, pur.created_at) as purchase_date,
           pur.confirmed_at, pur.received_at, pur.created_at, pur.updated_at
    FROM purchases pur
    JOIN users u ON pur.user_id = u.id
    LEFT JOIN suppliers sup ON pur.supplier_id = sup.id
    WHERE pur.id = $1
  `, [id]);

  const p = purRes.rows[0];
  if (!p) return null;

  const itemsRes = await query(`
    SELECT pi.id, pi.product_id, prod.name as product_name, prod.reference as product_reference,
           prod.brand as product_brand, prod.unit as product_unit, prod.box_size as product_box_size,
           prod.purchase_price as current_product_purchase_price,
           (pimg.product_id IS NOT NULL) as product_has_image,
           pimg.updated_at as product_image_updated_at,
           lp.unit_price as last_purchase_price,
           lp.purchase_date as last_purchase_date,
           lp.supplier_name as last_supplier_name,
           pi.quantity, pi.unit_price, pi.subtotal, pi.update_product_price
    FROM purchase_items pi
    JOIN products prod ON pi.product_id = prod.id
    LEFT JOIN product_images pimg ON pimg.product_id = prod.id
    LEFT JOIN LATERAL (
      SELECT pi2.unit_price,
             COALESCE(pu2.purchase_date, pu2.created_at) as purchase_date,
             COALESCE(s2.name, pu2.supplier_name) as supplier_name
      FROM purchase_items pi2
      JOIN purchases pu2 ON pu2.id = pi2.purchase_id
      LEFT JOIN suppliers s2 ON s2.id = pu2.supplier_id
      WHERE pi2.product_id = pi.product_id
        AND pu2.status = 'COMPLETED'
        AND pu2.id != pi.purchase_id
      ORDER BY COALESCE(pu2.purchase_date, pu2.created_at) DESC, pi2.id DESC
      LIMIT 1
    ) lp ON TRUE
    WHERE pi.purchase_id = $1
    ORDER BY pi.id ASC
  `, [p.id]);

  const items = itemsRes.rows.map((i: any) => {
    const hasPurchaseHistory = i.last_purchase_price !== null && i.last_purchase_price !== undefined;
    const currentCatalogPrice = Number(i.current_product_purchase_price || 0);
    return {
      id: i.id,
      productId: i.product_id,
      productName: i.product_name,
      productReference: i.product_reference,
      productBrand: i.product_brand || '',
      productUnit: i.product_unit || 'PIECE',
      productBoxSize: Number(i.product_box_size || 0),
      productHasImage: Boolean(i.product_has_image),
      productImageUpdatedAt: i.product_image_updated_at ? new Date(i.product_image_updated_at).toISOString() : null,
      currentProductPurchasePrice: currentCatalogPrice,
      lastPurchasePrice: hasPurchaseHistory ? Number(i.last_purchase_price) : currentCatalogPrice,
      lastPurchaseDate: i.last_purchase_date || null,
      lastSupplierName: i.last_supplier_name || null,
      hasPurchaseHistory,
      quantity: Number(i.quantity),
      unitPrice: Number(i.unit_price),
      subtotal: Number(i.subtotal),
      updateProductPrice: Boolean(i.update_product_price),
    };
  });

  return mapPurchaseRow(p, items);
}

interface PurchaseReceptionInput {
  supplierId?: number | string | null;
  supplierInvoiceNumber?: string | null;
  supplierName?: string | null;
  supplierPhone?: string | null;
  purchaseDate?: string | null;
  notes?: string | null;
  items: any[];
  paymentCondition?: string;
  downpaymentAmount?: number | string | null;
  paymentMethod?: string;
  useAdvanceCredit?: boolean;
}

interface PurchaseReceptionOptions {
  existingPurchaseId?: number;
  purchaseNumber?: string;
}

interface PurchaseReceptionResult {
  id: number;
  purchaseNumber: string;
  totalAmount: number;
  paidAmount: number;
  advanceDeducted: number;
  paymentStatus: string;
  purchaseDate: string | null;
  supplierId: number | null;
  supplierName: string;
  isOptedOut: boolean;
  availableAdvance: number;
  priceUpdates: Array<{ productId: number; productName: string; oldPrice: number; newPrice: number }>;
}

async function applyPurchaseReception(
  dbClient: PoolClient,
  user: UserContext | undefined,
  input: PurchaseReceptionInput,
  options: PurchaseReceptionOptions = {}
): Promise<PurchaseReceptionResult> {
  const {
    supplierId,
    supplierInvoiceNumber,
    supplierName,
    supplierPhone,
    purchaseDate,
    notes,
    items,
    paymentCondition,
    downpaymentAmount,
    paymentMethod,
    useAdvanceCredit,
  } = input;

  const purchaseNumber = options.purchaseNumber || generatePurchaseNumber();

  // 1. Resolve and lock supplier record (defaulting to FRN-DIVERS if omitted)
  let targetSupplierId: number | null = supplierId ? Number(supplierId) : null;
  let supplierRecord: any = null;

  if (targetSupplierId) {
    const supRes = await dbClient.query(
      'SELECT id, name, code, phone, current_balance, is_default, active FROM suppliers WHERE id = $1 FOR UPDATE',
      [targetSupplierId]
    );
    supplierRecord = supRes.rows[0];
    if (!supplierRecord) {
      throw new Error(`Fournisseur introuvable avec l'id ${targetSupplierId}`);
    }
    if (!supplierRecord.active) {
      throw new Error(`Le fournisseur ${supplierRecord.name} est inactif`);
    }
  } else {
    const defSupRes = await dbClient.query(
      'SELECT id, name, code, phone, current_balance, is_default, active FROM suppliers WHERE is_default = TRUE LIMIT 1 FOR UPDATE'
    );
    if (!defSupRes.rowCount || defSupRes.rowCount === 0) {
      throw new Error('Aucun fournisseur par défaut (FRN-DIVERS) trouvé. Veuillez sélectionner un fournisseur.');
    }
    supplierRecord = defSupRes.rows[0];
    targetSupplierId = supplierRecord.id;
  }

  // 2. Validate line items & fetch products in deterministic product_id order
  const uniqueProductIds = Array.from(
    new Set(items.map((it: any) => Number(it.productId)).filter((pid) => !isNaN(pid) && pid > 0))
  ).sort((a, b) => a - b);

  if (uniqueProductIds.length === 0) {
    throw new Error('Produits invalides dans la liste des articles');
  }

  const productMap = new Map<number, any>();
  for (const pid of uniqueProductIds) {
    const prodRes = await dbClient.query(
      'SELECT id, name, reference, purchase_price, active FROM products WHERE id = $1 FOR UPDATE',
      [pid]
    );
    const prod = prodRes.rows[0];
    if (!prod) {
      throw new Error(`Produit introuvable avec l'identifiant ${pid}`);
    }
    if (!prod.active) {
      throw new Error(`Le produit "${prod.name}" est archivé et ne peut pas être acheté.`);
    }
    productMap.set(pid, prod);
  }

  interface NormalizedLine {
    productId: number;
    quantity: number;
    unitPrice: number;
    subtotal: number;
    updateProductPrice: boolean;
  }

  const normalizedLines: NormalizedLine[] = [];
  const qtyByProductId = new Map<number, number>();
  let totalAmount = 0;

  for (const item of items) {
    const pid = Number(item.productId);
    const prod = productMap.get(pid);
    if (!prod) {
      throw new Error(`Produit introuvable avec l'identifiant ${item.productId}`);
    }
    const qty = Number(item.quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw new Error(`Quantité invalide pour ${prod.name} : doit être un entier strictement positif`);
    }
    const unitPrice = item.unitPrice !== undefined && item.unitPrice !== null && item.unitPrice !== ''
      ? Number(item.unitPrice)
      : Number(prod.purchase_price || 0);
    if (isNaN(unitPrice) || unitPrice < 0) {
      throw new Error(`Prix d'achat unitaire invalide pour ${prod.name}`);
    }

    const subtotal = Math.round(qty * unitPrice * 100) / 100;
    const updateProductPrice = Boolean(item.updateProductPrice);
    normalizedLines.push({ productId: pid, quantity: qty, unitPrice, subtotal, updateProductPrice });
    qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + qty);
    totalAmount += subtotal;
  }

  totalAmount = Math.round(totalAmount * 100) / 100;

  // 3. Payment & advance credit calculation (with strict FRN-DIVERS backend enforcement)
  const isDefaultSupplier = Boolean(supplierRecord.is_default);
  const prevBal = Number(supplierRecord.current_balance || 0);

  let advanceDeducted = 0;
  let isOptedOut = false;
  let availableAdvance = 0;
  let cashPaid = 0;

  if (isDefaultSupplier) {
    if (paymentCondition && paymentCondition !== 'FULL_CASH') {
      throw new Error('Les achats auprès du Fournisseur Divers / Comptant (FRN-DIVERS) doivent être obligatoirement réglés au comptant (FULL_CASH). Aucun crédit, acompte ou avance n\'est autorisé.');
    }
    if (downpaymentAmount !== undefined && downpaymentAmount !== null && downpaymentAmount !== '') {
      const numDown = Number(downpaymentAmount);
      if (isNaN(numDown) || Math.abs(numDown - totalAmount) > 0.01) {
        throw new Error(`Pour le Fournisseur Divers / Comptant (FRN-DIVERS), le montant payé doit correspondre exactement au total (${totalAmount.toFixed(2)} DA) sans crédit ni trop-perçu.`);
      }
    }
    advanceDeducted = 0;
    cashPaid = totalAmount;
  } else {
    availableAdvance = prevBal < 0 ? Math.abs(prevBal) : 0;

    if (availableAdvance > 0) {
      if (useAdvanceCredit === false) {
        isOptedOut = true;
        advanceDeducted = 0;
      } else {
        advanceDeducted = Math.min(totalAmount, availableAdvance);
      }
    }

    const netRemaining = Math.max(0, Math.round((totalAmount - advanceDeducted) * 100) / 100);

    if (advanceDeducted > 0 && netRemaining === 0) {
      cashPaid = 0;
    } else if (paymentCondition === 'CREDIT') {
      cashPaid = 0;
    } else if (paymentCondition === 'PARTIAL_DOWNPAYMENT') {
      const reqDown = Number(downpaymentAmount);
      if (isNaN(reqDown) || reqDown < 0) {
        throw new Error("Le montant de l'acompte doit être supérieur ou égal à 0");
      }
      cashPaid = Math.max(0, Math.min(netRemaining, reqDown));
    } else {
      cashPaid = netRemaining;
    }
  }

  const paidAmount = Math.round((advanceDeducted + cashPaid) * 100) / 100;
  let paymentStatus = 'PAID';
  if (paidAmount <= 0 && totalAmount > 0) {
    paymentStatus = 'UNPAID';
  } else if (paidAmount < totalAmount - 0.001) {
    paymentStatus = 'PARTIALLY_PAID';
  }

  // 4. Lock/upsert stock and increment physical_quantity in ascending product_id order
  const finalSupplierName = (supplierName && !isDefaultSupplier ? String(supplierName).trim() : '') || supplierRecord.name;
  const finalSupplierPhone = supplierPhone !== undefined && supplierPhone !== null && String(supplierPhone).trim()
    ? String(supplierPhone).trim()
    : (supplierRecord.phone || '');
  const cleanExternalRef = supplierInvoiceNumber ? String(supplierInvoiceNumber).trim() : null;
  const cleanNotes = notes ? String(notes).trim() : null;

  for (const pid of uniqueProductIds) {
    const addedQty = qtyByProductId.get(pid) || 0;
    const stockRes = await dbClient.query('SELECT id, physical_quantity FROM stock WHERE product_id = $1 FOR UPDATE', [pid]);
    if (stockRes.rows[0]) {
      await dbClient.query(
        'UPDATE stock SET physical_quantity = physical_quantity + $1, updated_at = NOW() WHERE id = $2',
        [addedQty, stockRes.rows[0].id]
      );
    } else {
      await dbClient.query(
        'INSERT INTO stock (product_id, physical_quantity) VALUES ($1, $2)',
        [pid, addedQty]
      );
    }

    const movNote = cleanExternalRef
      ? `Achat fournisseur ${finalSupplierName} (Réf BL/Fact: ${cleanExternalRef})`
      : `Achat fournisseur ${finalSupplierName}`;
    await dbClient.query(`
      INSERT INTO stock_movements (product_id, movement_type, quantity_change, reference, notes)
      VALUES ($1, 'PURCHASE', $2, $3, $4)
    `, [pid, addedQty, purchaseNumber, movNote]);
  }

  // 5. Create or update Purchase record & Purchase Items
  const formattedPurchaseDate = normalizePurchaseDate(purchaseDate);
  let purchaseId: number;

  if (options.existingPurchaseId) {
    purchaseId = options.existingPurchaseId;
    await dbClient.query(`
      UPDATE purchases
      SET supplier_invoice_number = $1,
          supplier_id = $2,
          supplier_name = $3,
          supplier_phone = $4,
          total_amount = $5,
          paid_amount = $6,
          advance_deducted = $7,
          payment_status = $8,
          status = 'COMPLETED',
          notes = $9,
          purchase_date = COALESCE($10::timestamptz, NOW()),
          received_at = NOW(),
          updated_at = NOW()
      WHERE id = $11
    `, [
      cleanExternalRef,
      targetSupplierId,
      finalSupplierName,
      finalSupplierPhone,
      totalAmount,
      paidAmount,
      advanceDeducted,
      paymentStatus,
      cleanNotes,
      formattedPurchaseDate,
      purchaseId,
    ]);
    await dbClient.query('DELETE FROM purchase_items WHERE purchase_id = $1', [purchaseId]);
  } else {
    const purInsertRes = await dbClient.query(`
      INSERT INTO purchases (
        purchase_number, supplier_invoice_number, user_id, supplier_id,
        supplier_name, supplier_phone, total_amount, paid_amount, advance_deducted, payment_status,
        status, notes, purchase_date, received_at, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'COMPLETED', $11, COALESCE($12::timestamptz, NOW()), NOW(), NOW(), NOW())
      RETURNING id
    `, [
      purchaseNumber,
      cleanExternalRef,
      user ? user.id : 1,
      targetSupplierId,
      finalSupplierName,
      finalSupplierPhone,
      totalAmount,
      paidAmount,
      advanceDeducted,
      paymentStatus,
      cleanNotes,
      formattedPurchaseDate,
    ]);
    purchaseId = purInsertRes.rows[0].id;
  }

  const priceUpdates: Array<{ productId: number; productName: string; oldPrice: number; newPrice: number }> = [];
  for (const line of normalizedLines) {
    await dbClient.query(`
      INSERT INTO purchase_items (purchase_id, product_id, quantity, unit_price, subtotal, update_product_price)
      VALUES ($1, $2, $3, $4, $5, $6)
    `, [purchaseId, line.productId, line.quantity, line.unitPrice, line.subtotal, line.updateProductPrice]);

    if (line.updateProductPrice) {
      const prod = productMap.get(line.productId);
      const oldPrice = Number(prod.purchase_price || 0);
      if (Math.abs(line.unitPrice - oldPrice) > 0.0001) {
        await dbClient.query(
          'UPDATE products SET purchase_price = $1, updated_at = NOW() WHERE id = $2',
          [line.unitPrice, line.productId]
        );
        prod.purchase_price = line.unitPrice;
        priceUpdates.push({
          productId: line.productId,
          productName: prod.name,
          oldPrice,
          newPrice: line.unitPrice,
        });
      }
    }
  }

  // 6. Account 401 Supplier Ledger Entries
  if (targetSupplierId) {
    const afterCreditBal = Math.round((prevBal + totalAmount) * 100) / 100;
    let purchaseDesc = `Bon d'achat ${purchaseNumber}`;
    if (cleanExternalRef) {
      purchaseDesc += ` (Réf: ${cleanExternalRef})`;
    }
    if (advanceDeducted > 0) {
      purchaseDesc += ` (Imputation avance: ${advanceDeducted.toFixed(2)} DA)`;
    }

    await dbClient.query(`
      INSERT INTO supplier_transactions (
        supplier_id, type, reference_type, reference_id,
        debit, credit, running_balance, description, transaction_date, created_by, created_at
      ) VALUES ($1, 'PURCHASE', 'PURCHASE', $2, 0, $3, $4, $5, COALESCE($6::timestamptz, NOW()), $7, NOW())
    `, [
      targetSupplierId,
      purchaseId,
      totalAmount,
      afterCreditBal,
      purchaseDesc,
      formattedPurchaseDate,
      user?.id || 1,
    ]);

    let finalSupplierBalance = afterCreditBal;

    if (cashPaid > 0) {
      finalSupplierBalance = Math.round((afterCreditBal - cashPaid) * 100) / 100;
      const payNumber = generatePaymentNumber();

      const payInsertRes = await dbClient.query(`
        INSERT INTO supplier_payments (
          payment_number, supplier_id, amount, payment_method,
          reference_number, payment_date, notes, created_by, created_at
        ) VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamptz, NOW()), $7, $8, NOW())
        RETURNING id
      `, [
        payNumber,
        targetSupplierId,
        cashPaid,
        paymentMethod || 'CASH',
        purchaseNumber,
        formattedPurchaseDate,
        `Règlement achat ${purchaseNumber}`,
        user?.id || 1,
      ]);
      const paymentId = payInsertRes.rows[0].id;

      const payTxRes = await dbClient.query(`
        INSERT INTO supplier_transactions (
          supplier_id, type, reference_type, reference_id,
          debit, credit, running_balance, description, transaction_date, created_by, created_at
        ) VALUES ($1, 'PAYMENT', 'SUPPLIER_PAYMENT', $2, $3, 0, $4, $5, COALESCE($6::timestamptz, NOW()), $7, NOW())
        RETURNING id
      `, [
        targetSupplierId,
        paymentId,
        cashPaid,
        finalSupplierBalance,
        `Règlement ${paymentMethod || 'CASH'} achat ${purchaseNumber}`,
        formattedPurchaseDate,
        user?.id || 1,
      ]);
      const payTxId = payTxRes.rows[0].id;

      await dbClient.query('UPDATE supplier_payments SET transaction_id = $1 WHERE id = $2', [payTxId, paymentId]);
      await dbClient.query(`
        INSERT INTO supplier_payment_allocations (payment_id, purchase_id, allocated_amount)
        VALUES ($1, $2, $3)
      `, [paymentId, purchaseId, cashPaid]);
    }

    await dbClient.query('UPDATE suppliers SET current_balance = $1, updated_at = NOW() WHERE id = $2', [
      isDefaultSupplier ? 0 : finalSupplierBalance,
      targetSupplierId,
    ]);
  }

  return {
    id: purchaseId,
    purchaseNumber,
    totalAmount,
    paidAmount,
    advanceDeducted,
    paymentStatus,
    purchaseDate: formattedPurchaseDate,
    supplierId: targetSupplierId,
    supplierName: finalSupplierName,
    isOptedOut,
    availableAdvance,
    priceUpdates,
  };
}

function normalizePurchaseDate(input?: string | null): string | null {
  if (!input || typeof input !== 'string') return null;
  let str = input.trim();
  if (!str) return null;
  str = str.replace('T', ' ');
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(str)) {
    str += ':00';
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    str += ' 00:00:00';
  }
  if (str.length > 19) {
    str = str.slice(0, 19);
  }
  return str;
}

function generatePurchaseNumber(): string {
  const rand = Math.floor(10 + Math.random() * 90);
  return `ACH-${Date.now().toString().slice(-8)}${rand}`;
}

function generatePaymentNumber(): string {
  const rand = Math.floor(10 + Math.random() * 90);
  return `FPAY-${Date.now().toString().slice(-8)}-${rand}`;
}

// GET /api/purchases - List purchases with filters & pagination
router.get('/', authenticate, async (req: AuthRequest, res) => {
  try {
    const supplierId = req.query.supplierId ? Number(req.query.supplierId) : undefined;
    const paymentStatus = req.query.paymentStatus as string | undefined;
    const status = req.query.status as string | undefined;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;
    const includeOpenOrders = req.query.includeOpenOrders === 'true';
    const search = (req.query.search as string | undefined)?.trim();
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 25));
    const offset = (page - 1) * limit;

    const baseJoin = `
      FROM purchases pur
      JOIN users u ON pur.user_id = u.id
      LEFT JOIN suppliers sup ON pur.supplier_id = sup.id
    `;

    const appendCommonFilters = (clauses: string[], p: any[]) => {
      if (supplierId) {
        p.push(supplierId);
        clauses.push(`pur.supplier_id = $${p.length}`);
      }

      if (search) {
        const p1 = p.length + 1;
        const p2 = p.length + 2;
        const p3 = p.length + 3;
        const p4 = p.length + 4;
        const p5 = p.length + 5;
        const p6 = p.length + 6;
        const p7 = p.length + 7;
        clauses.push(
          `(pur.purchase_number ILIKE $${p1} OR COALESCE(pur.supplier_invoice_number, '') ILIKE $${p2} OR pur.supplier_name ILIKE $${p3} OR sup.name ILIKE $${p4} OR sup.code ILIKE $${p5} OR EXISTS (SELECT 1 FROM purchase_items pi_s JOIN products pr_s ON pr_s.id = pi_s.product_id WHERE pi_s.purchase_id = pur.id AND (pr_s.name ILIKE $${p6} OR pr_s.reference ILIKE $${p7})))`
        );
        const pattern = `%${search}%`;
        p.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
      }
    };

    const appendDateExpr = (p: any[]): string | null => {
      const dateParts: string[] = [];
      if (startDate) {
        const formattedStart = startDate.length === 10 ? `${startDate} 00:00:00` : startDate;
        p.push(formattedStart);
        dateParts.push(`COALESCE(pur.purchase_date, pur.created_at) >= $${p.length}`);
      }
      if (endDate) {
        const formattedEnd = endDate.length === 10 ? `${endDate} 23:59:59` : endDate;
        p.push(formattedEnd);
        dateParts.push(`COALESCE(pur.purchase_date, pur.created_at) <= $${p.length}`);
      }
      return dateParts.length > 0 ? dateParts.join(' AND ') : null;
    };

    // List filter clauses: pre-reception open orders (PENDING / CONFIRMED) are never hidden by period filters
    const listClauses: string[] = [];
    const params: any[] = [];
    appendCommonFilters(listClauses, params);

    if (paymentStatus) {
      params.push(paymentStatus);
      listClauses.push(`pur.payment_status = $${params.length}`);
      if (paymentStatus === 'PAID' || paymentStatus === 'PARTIALLY_PAID' || paymentStatus === 'UNPAID') {
        listClauses.push(`pur.status = 'COMPLETED'`);
      }
    }

    if (status) {
      params.push(status);
      listClauses.push(`pur.status = $${params.length}`);
    }

    const isPreReceptionFilter = status === 'PENDING' || status === 'CONFIRMED';
    if (!isPreReceptionFilter) {
      const dateExpr = appendDateExpr(params);
      if (dateExpr) {
        if (!status && includeOpenOrders) {
          listClauses.push(`(pur.status IN ('PENDING', 'CONFIRMED') OR (${dateExpr}))`);
        } else {
          listClauses.push(`(${dateExpr})`);
        }
      }
    }

    const whereSql = listClauses.length > 0 ? ' WHERE ' + listClauses.join(' AND ') : '';

    // Status tab counts: PENDING & CONFIRMED always reflect all open orders regardless of period
    const countsClauses: string[] = [];
    const countsParams: any[] = [];
    appendCommonFilters(countsClauses, countsParams);
    const countsDateExpr = appendDateExpr(countsParams);
    const countsWhereSql = countsClauses.length > 0 ? ' WHERE ' + countsClauses.join(' AND ') : '';
    const allCountFilter = countsDateExpr
      ? includeOpenOrders
        ? `FILTER (WHERE pur.status IN ('PENDING', 'CONFIRMED') OR (${countsDateExpr}))`
        : `FILTER (WHERE ${countsDateExpr})`
      : '';
    const completedCountFilter = countsDateExpr
      ? `FILTER (WHERE pur.status = 'COMPLETED' AND (${countsDateExpr}))`
      : `FILTER (WHERE pur.status = 'COMPLETED')`;
    const cancelledCountFilter = countsDateExpr
      ? `FILTER (WHERE pur.status = 'CANCELLED' AND (${countsDateExpr}))`
      : `FILTER (WHERE pur.status = 'CANCELLED')`;

    const baseFromWhere = `${baseJoin}${whereSql}`;

    const [countRes, statusCountsRes] = await Promise.all([
      query(`SELECT COUNT(*) as count ${baseFromWhere}`, params),
      query(`
        SELECT
          COUNT(*) ${allCountFilter} as all_count,
          COUNT(*) FILTER (WHERE pur.status = 'PENDING') as pending_count,
          COUNT(*) FILTER (WHERE pur.status = 'CONFIRMED') as confirmed_count,
          COUNT(*) ${completedCountFilter} as completed_count,
          COUNT(*) ${cancelledCountFilter} as cancelled_count
        ${baseJoin}${countsWhereSql}
      `, countsParams),
    ]);
    const total = Number(countRes.rows[0]?.count || 0);
    const sc = statusCountsRes.rows[0] || {};
    const counts = {
      all: Number(sc.all_count || 0),
      PENDING: Number(sc.pending_count || 0),
      CONFIRMED: Number(sc.confirmed_count || 0),
      COMPLETED: Number(sc.completed_count || 0),
      CANCELLED: Number(sc.cancelled_count || 0),
    };

    const selectParams = [...params, limit, offset];
    const limitIdx = selectParams.length - 1;
    const offsetIdx = selectParams.length;

    const selectQuery = `
      SELECT pur.id, pur.purchase_number, pur.supplier_invoice_number,
             pur.user_id, u.full_name as user_name,
             pur.supplier_id, sup.name as supplier_record_name, sup.code as supplier_code,
             sup.phone as supplier_record_phone, sup.address as supplier_address,
             sup.rc as supplier_rc, sup.nif as supplier_nif,
             sup.art as supplier_art, sup.nis as supplier_nis, sup.is_default as supplier_is_default,
             pur.supplier_name, pur.supplier_phone,
             pur.total_amount, pur.paid_amount, pur.advance_deducted, pur.payment_status, pur.status,
             pur.notes, COALESCE(pur.purchase_date, pur.created_at) as purchase_date,
             pur.confirmed_at, pur.received_at, pur.created_at, pur.updated_at
      ${baseFromWhere}
      ORDER BY COALESCE(pur.purchase_date, pur.created_at) DESC, pur.id DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `;

    const purchasesRes = await query(selectQuery, selectParams);
    const purchasesRows = purchasesRes.rows;

    const purchaseIds = purchasesRows.map((p) => p.id);
    const itemsByPurchaseId: Record<number, any[]> = {};

    if (purchaseIds.length > 0) {
      const itemsRes = await query(`
        SELECT pi.id, pi.purchase_id, pi.product_id, p.name as product_name, p.reference as product_reference,
               p.brand as product_brand, p.unit as product_unit, p.box_size as product_box_size,
               p.purchase_price as current_product_purchase_price,
               (pimg.product_id IS NOT NULL) as product_has_image,
               pimg.updated_at as product_image_updated_at,
               pi.quantity, pi.unit_price, pi.subtotal, pi.update_product_price
        FROM purchase_items pi
        JOIN products p ON pi.product_id = p.id
        LEFT JOIN product_images pimg ON pimg.product_id = p.id
        WHERE pi.purchase_id = ANY($1::int[])
        ORDER BY pi.id ASC
      `, [purchaseIds]);

      for (const item of itemsRes.rows) {
        if (!itemsByPurchaseId[item.purchase_id]) {
          itemsByPurchaseId[item.purchase_id] = [];
        }
        itemsByPurchaseId[item.purchase_id].push({
          id: item.id,
          productId: item.product_id,
          productName: item.product_name,
          productReference: item.product_reference,
          productBrand: item.product_brand || '',
          productUnit: item.product_unit || 'PIECE',
          productBoxSize: Number(item.product_box_size || 0),
          productHasImage: Boolean(item.product_has_image),
          productImageUpdatedAt: item.product_image_updated_at ? new Date(item.product_image_updated_at).toISOString() : null,
          currentProductPurchasePrice: Number(item.current_product_purchase_price || 0),
          quantity: Number(item.quantity),
          unitPrice: Number(item.unit_price),
          subtotal: Number(item.subtotal),
          updateProductPrice: Boolean(item.update_product_price),
        });
      }
    }

    const items = purchasesRows.map((p: any) => mapPurchaseRow(p, itemsByPurchaseId[p.id] || []));

    return sendSuccess(res, {
      items,
      counts,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/purchases/export/csv - Export purchases CSV
router.get('/export/csv', authenticate, async (req: AuthRequest, res) => {
  try {
    const supplierId = req.query.supplierId ? Number(req.query.supplierId) : undefined;
    const paymentStatus = req.query.paymentStatus as string | undefined;
    const status = req.query.status as string | undefined;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;
    const includeOpenOrders = req.query.includeOpenOrders === 'true';
    const search = (req.query.search as string | undefined)?.trim();

    let baseFromWhere = `
      FROM purchases pur
      JOIN users u ON pur.user_id = u.id
      LEFT JOIN suppliers sup ON pur.supplier_id = sup.id
    `;
    const whereClauses: string[] = [];
    const params: any[] = [];

    if (supplierId) {
      params.push(supplierId);
      whereClauses.push(`pur.supplier_id = $${params.length}`);
    }
    if (paymentStatus) {
      params.push(paymentStatus);
      whereClauses.push(`pur.payment_status = $${params.length}`);
      if (paymentStatus === 'PAID' || paymentStatus === 'PARTIALLY_PAID' || paymentStatus === 'UNPAID') {
        whereClauses.push(`pur.status = 'COMPLETED'`);
      }
    }
    if (status) {
      params.push(status);
      whereClauses.push(`pur.status = $${params.length}`);
    }
    const isPreReceptionFilter = status === 'PENDING' || status === 'CONFIRMED';
    if (!isPreReceptionFilter) {
      const dateParts: string[] = [];
      if (startDate) {
        const formattedStart = startDate.length === 10 ? `${startDate} 00:00:00` : startDate;
        params.push(formattedStart);
        dateParts.push(`COALESCE(pur.purchase_date, pur.created_at) >= $${params.length}`);
      }
      if (endDate) {
        const formattedEnd = endDate.length === 10 ? `${endDate} 23:59:59` : endDate;
        params.push(formattedEnd);
        dateParts.push(`COALESCE(pur.purchase_date, pur.created_at) <= $${params.length}`);
      }
      if (dateParts.length > 0) {
        const dateExpr = dateParts.join(' AND ');
        if (!status && includeOpenOrders) {
          whereClauses.push(`(pur.status IN ('PENDING', 'CONFIRMED') OR (${dateExpr}))`);
        } else {
          whereClauses.push(`(${dateExpr})`);
        }
      }
    }
    if (search) {
      const p1 = params.length + 1;
      const p2 = params.length + 2;
      const p3 = params.length + 3;
      const p4 = params.length + 4;
      const p5 = params.length + 5;
      const p6 = params.length + 6;
      const p7 = params.length + 7;
      whereClauses.push(
        `(pur.purchase_number ILIKE $${p1} OR COALESCE(pur.supplier_invoice_number, '') ILIKE $${p2} OR pur.supplier_name ILIKE $${p3} OR sup.name ILIKE $${p4} OR sup.code ILIKE $${p5} OR EXISTS (SELECT 1 FROM purchase_items pi_s JOIN products pr_s ON pr_s.id = pi_s.product_id WHERE pi_s.purchase_id = pur.id AND (pr_s.name ILIKE $${p6} OR pr_s.reference ILIKE $${p7})))`
      );
      const pattern = `%${search}%`;
      params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }

    if (whereClauses.length > 0) {
      baseFromWhere += ' WHERE ' + whereClauses.join(' AND ');
    }

    const purRes = await query(`
      SELECT pur.id, pur.purchase_number, pur.supplier_invoice_number,
             u.full_name as user_name,
             COALESCE(sup.name, pur.supplier_name) as supplier_name,
             sup.code as supplier_code,
             pur.total_amount, pur.paid_amount, pur.advance_deducted, pur.payment_status, pur.status,
             COALESCE(pur.purchase_date, pur.created_at) as purchase_date, pur.created_at
      ${baseFromWhere}
      ORDER BY COALESCE(pur.purchase_date, pur.created_at) DESC, pur.id DESC
    `, params);

    const rows = purRes.rows;
    const purchaseIds = rows.map((r) => r.id);
    const itemsByPurchaseId: Record<number, string[]> = {};

    if (purchaseIds.length > 0) {
      const itemsRes = await query(`
        SELECT pi.purchase_id, p.name as product_name, pi.quantity
        FROM purchase_items pi
        JOIN products p ON pi.product_id = p.id
        WHERE pi.purchase_id = ANY($1::int[])
      `, [purchaseIds]);

      for (const item of itemsRes.rows) {
        if (!itemsByPurchaseId[item.purchase_id]) {
          itemsByPurchaseId[item.purchase_id] = [];
        }
        itemsByPurchaseId[item.purchase_id].push(`${item.product_name} (x${item.quantity})`);
      }
    }

    const columns: CsvColumn[] = [
      { header: "N° Bon d'Achat", key: 'purchase_number' },
      { header: 'Réf Facture/BL Fournisseur', key: 'supplier_invoice_number' },
      { header: 'Date Achat', key: 'purchase_date' },
      { header: 'Fournisseur', key: 'supplier_name' },
      { header: 'Code Fournisseur', format: (p) => p.supplier_code || '-' },
      { header: 'Enregistré par', key: 'user_name' },
      { header: 'Montant Total (DZD)', key: 'total_amount' },
      {
        header: 'Montant Payé (DZD)',
        format: (p) => (isPreReceptionStatus(p.status) ? '—' : String(p.paid_amount ?? 0)),
      },
      {
        header: 'Avance Imputée (DZD)',
        format: (p) => (isPreReceptionStatus(p.status) ? '—' : String(p.advance_deducted ?? 0)),
      },
      {
        header: 'Reste à Payer (DZD)',
        format: (p) =>
          isPreReceptionStatus(p.status)
            ? '—'
            : String(Math.max(0, Number(p.total_amount) - Number(p.paid_amount || 0))),
      },
      {
        header: 'Statut Paiement',
        format: (p) =>
          p.payment_status === 'NOT_DUE' || isPreReceptionStatus(p.status)
            ? '—'
            : p.payment_status === 'PAID'
              ? 'Payé'
              : p.payment_status === 'PARTIALLY_PAID'
                ? 'Partiel'
                : p.payment_status === 'CANCELLED'
                  ? 'Annulé'
                  : 'Non payé',
      },
      {
        header: 'Statut',
        format: (p) =>
          p.status === 'PENDING'
            ? 'En attente'
            : p.status === 'CONFIRMED'
              ? 'Confirmé'
              : p.status === 'COMPLETED'
                ? 'Complété'
                : p.status === 'CANCELLED'
                  ? 'Annulé'
                  : p.status,
      },
      { header: 'Articles', format: (p) => (itemsByPurchaseId[p.id] || []).join(' ; ') },
    ];

    const csv = generateCsv(columns, rows);
    const dateStr = new Date().toISOString().split('T')[0];
    return sendCsv(res, `achats_${dateStr}.csv`, csv);
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// POST /api/purchases/orders - Create pre-reception Bon d'Achat (PENDING, no stock/ledger/payment effect)
router.post('/orders', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const { supplierId, notes, items } = req.body;

    if (!supplierId || isNaN(Number(supplierId)) || Number(supplierId) <= 0) {
      return sendError(res, "Veuillez sélectionner un fournisseur pour créer un bon d'achat en attente", 400);
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return sendError(res, "Au moins un article est obligatoire pour créer un bon d'achat", 400);
    }

    const txResult = await runTransaction(async (dbClient) => {
      const targetSupplierId = Number(supplierId);
      const supRes = await dbClient.query(
        'SELECT id, name, code, phone, active FROM suppliers WHERE id = $1',
        [targetSupplierId]
      );
      const supplierRecord = supRes.rows[0];
      if (!supplierRecord) {
        throw new Error(`Fournisseur introuvable avec l'id ${targetSupplierId}`);
      }
      if (!supplierRecord.active) {
        throw new Error(`Le fournisseur ${supplierRecord.name} est inactif`);
      }

      const uniqueProductIds = Array.from(
        new Set(items.map((it: any) => Number(it.productId)).filter((pid) => !isNaN(pid) && pid > 0))
      ).sort((a, b) => a - b);

      if (uniqueProductIds.length === 0) {
        throw new Error('Produits invalides dans la liste des articles');
      }

      const productMap = new Map<number, any>();
      for (const pid of uniqueProductIds) {
        const prodRes = await dbClient.query(
          'SELECT id, name, reference, purchase_price, active FROM products WHERE id = $1',
          [pid]
        );
        const prod = prodRes.rows[0];
        if (!prod) {
          throw new Error(`Produit introuvable avec l'identifiant ${pid}`);
        }
        if (!prod.active) {
          throw new Error(`Le produit "${prod.name}" est archivé et ne peut pas être commandé.`);
        }
        productMap.set(pid, prod);
      }

      const normalizedLines: Array<{ productId: number; quantity: number; unitPrice: number; subtotal: number }> = [];
      let totalAmount = 0;

      for (const item of items) {
        const pid = Number(item.productId);
        const prod = productMap.get(pid);
        if (!prod) {
          throw new Error(`Produit introuvable avec l'identifiant ${item.productId}`);
        }
        const qty = Number(item.quantity);
        if (!Number.isInteger(qty) || qty <= 0) {
          throw new Error(`Quantité invalide pour ${prod.name} : doit être un entier strictement positif`);
        }
        const unitPrice = item.unitPrice !== undefined && item.unitPrice !== null && item.unitPrice !== ''
          ? Number(item.unitPrice)
          : Number(prod.purchase_price || 0);
        if (isNaN(unitPrice) || unitPrice < 0) {
          throw new Error(`Prix unitaire invalide pour ${prod.name}`);
        }

        const subtotal = Math.round(qty * unitPrice * 100) / 100;
        normalizedLines.push({ productId: pid, quantity: qty, unitPrice, subtotal });
        totalAmount += subtotal;
      }

      totalAmount = Math.round(totalAmount * 100) / 100;
      const purchaseNumber = generatePurchaseNumber();
      const cleanNotes = notes ? String(notes).trim() : null;

      const purInsertRes = await dbClient.query(`
        INSERT INTO purchases (
          purchase_number, supplier_invoice_number, user_id, supplier_id,
          supplier_name, supplier_phone, total_amount, paid_amount, advance_deducted, payment_status,
          status, notes, purchase_date, created_at, updated_at
        ) VALUES ($1, NULL, $2, $3, $4, $5, $6, 0, 0, 'NOT_DUE', 'PENDING', $7, NOW(), NOW(), NOW())
        RETURNING id
      `, [
        purchaseNumber,
        req.user ? req.user.id : 1,
        targetSupplierId,
        supplierRecord.name,
        supplierRecord.phone || '',
        totalAmount,
        cleanNotes,
      ]);
      const purchaseId = purInsertRes.rows[0].id;

      for (const line of normalizedLines) {
        await dbClient.query(`
          INSERT INTO purchase_items (purchase_id, product_id, quantity, unit_price, subtotal, update_product_price)
          VALUES ($1, $2, $3, $4, $5, FALSE)
        `, [purchaseId, line.productId, line.quantity, line.unitPrice, line.subtotal]);
      }

      return {
        id: purchaseId,
        purchaseNumber,
        supplierName: supplierRecord.name,
        lineCount: normalizedLines.length,
        totalAmount,
      };
    });

    await logAudit(
      req.user,
      'PURCHASE_ORDER_CREATED',
      'PURCHASE',
      txResult.id,
      `Création bon d'achat en attente ${txResult.purchaseNumber} auprès de ${txResult.supplierName} (${txResult.lineCount} ligne(s), Total indicatif: ${txResult.totalAmount} DZD)`
    );

    const fullPurchase = await fetchFullPurchaseById(txResult.id);
    return sendSuccess(res, fullPurchase, "Bon d'achat créé en attente avec succès", 201);
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// GET /api/purchases/:id/export/csv - Export single Bon d'Achat lines to CSV (state-aware: blank prices for PENDING)
router.get('/:id/export/csv', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const fullPurchase = await fetchFullPurchaseById(id);
    if (!fullPurchase) {
      return sendError(res, `Bon d'achat introuvable avec l'id ${id}`, 404);
    }

    const isPending = fullPurchase.status === 'PENDING';
    const columns: CsvColumn[] = isPending
      ? [
          { header: 'Référence', key: 'productReference' },
          { header: 'Désignation', key: 'productName' },
          { header: 'Marque', key: 'productBrand' },
          { header: 'Unité', key: 'productUnit' },
          { header: 'Quantité', key: 'quantity' },
          { header: 'Prix Unitaire (DZD)', format: () => '' },
        ]
      : [
          { header: 'Référence', key: 'productReference' },
          { header: 'Désignation', key: 'productName' },
          { header: 'Marque', key: 'productBrand' },
          { header: 'Unité', key: 'productUnit' },
          { header: 'Quantité', key: 'quantity' },
          { header: 'Prix Unitaire (DZD)', key: 'unitPrice' },
          { header: 'Sous-total (DZD)', key: 'subtotal' },
        ];

    const csv = generateCsv(columns, fullPurchase.items || []);
    const safeNumber = String(fullPurchase.purchaseNumber || id).replace(/[^a-zA-Z0-9_-]/g, '');
    const prefix = isPending ? 'demande_prix' : 'bon_achat';
    return sendCsv(res, `${prefix}_${safeNumber}.csv`, csv);
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/purchases/:id - Single purchase details
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const fullPurchase = await fetchFullPurchaseById(id);
    if (!fullPurchase) {
      return sendError(res, `Bon d'achat introuvable avec l'id ${id}`, 404);
    }
    return sendSuccess(res, fullPurchase);
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// POST /api/purchases - Create new purchase, increment stock, optionally update product purchase prices, update Account 401 ledger
router.post('/', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const { items } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return sendError(res, 'Au moins un article est obligatoire pour enregistrer un achat', 400);
    }

    const txResult = await runTransaction(async (dbClient) => {
      return applyPurchaseReception(dbClient, req.user, req.body);
    });

    await logAudit(
      req.user,
      'PURCHASE_CREATED',
      'PURCHASE',
      txResult.id,
      `Création achat ${txResult.purchaseNumber} auprès de ${txResult.supplierName} (Total: ${txResult.totalAmount} DZD, Payé: ${txResult.paidAmount} DZD, Statut: ${txResult.paymentStatus})`
    );

    if (txResult.isOptedOut) {
      await logAudit(
        req.user,
        'PURCHASE_ADVANCE_OPT_OUT',
        'PURCHASE',
        txResult.id,
        `L'avance disponible de ${txResult.availableAdvance.toFixed(2)} DZD n'a pas été appliquée sur l'achat ${txResult.purchaseNumber} pour ${txResult.supplierName}`
      );
    }

    for (const pu of txResult.priceUpdates) {
      await logAudit(
        req.user,
        'PRODUCT_PRICE_UPDATED',
        'PRODUCT',
        pu.productId,
        `Prix d'achat mis à jour via achat ${txResult.purchaseNumber} pour ${pu.productName} (${pu.oldPrice} DZD -> ${pu.newPrice} DZD)`
      );
    }

    const fullPurchase = await fetchFullPurchaseById(txResult.id);
    return sendSuccess(res, fullPurchase, "Bon d'achat enregistré avec succès", 201);
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// PUT /api/purchases/:id/order - Edit pre-reception bon (PENDING or CONFIRMED, no stock/ledger effect)
router.put('/:id/order', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const { supplierId, notes, items } = req.body;

    const existingRes = await query('SELECT id, status, purchase_number FROM purchases WHERE id = $1', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      return sendError(res, `Bon d'achat introuvable avec l'id ${id}`, 404);
    }
    if (!isPreReceptionStatus(existing.status)) {
      return sendError(res, "Seuls les bons d'achat en attente ou confirmés peuvent être modifiés via l'éditeur de commande", 400);
    }
    if (!supplierId || isNaN(Number(supplierId)) || Number(supplierId) <= 0) {
      return sendError(res, 'Veuillez sélectionner un fournisseur actif', 400);
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      return sendError(res, "Au moins un article est obligatoire dans le bon d'achat", 400);
    }

    const txResult = await runTransaction(async (dbClient) => {
      const lockRes = await dbClient.query('SELECT * FROM purchases WHERE id = $1 FOR UPDATE', [id]);
      const locked = lockRes.rows[0];
      if (!locked) {
        throw new Error(`Bon d'achat introuvable avec l'id ${id}`);
      }
      if (!isPreReceptionStatus(locked.status)) {
        throw new Error("Ce bon d'achat ne peut plus être modifié comme commande (déjà réceptionné ou annulé)");
      }

      const targetSupplierId = Number(supplierId);
      const supRes = await dbClient.query(
        'SELECT id, name, code, phone, active FROM suppliers WHERE id = $1',
        [targetSupplierId]
      );
      const supplierRecord = supRes.rows[0];
      if (!supplierRecord) {
        throw new Error(`Fournisseur introuvable avec l'id ${targetSupplierId}`);
      }
      if (!supplierRecord.active) {
        throw new Error(`Le fournisseur ${supplierRecord.name} est inactif`);
      }

      const uniqueProductIds = Array.from(
        new Set(items.map((it: any) => Number(it.productId)).filter((pid) => !isNaN(pid) && pid > 0))
      ).sort((a, b) => a - b);

      if (uniqueProductIds.length === 0) {
        throw new Error('Produits invalides dans la liste des articles');
      }

      const productMap = new Map<number, any>();
      for (const pid of uniqueProductIds) {
        const prodRes = await dbClient.query(
          'SELECT id, name, reference, purchase_price, active FROM products WHERE id = $1',
          [pid]
        );
        const prod = prodRes.rows[0];
        if (!prod) {
          throw new Error(`Produit introuvable avec l'identifiant ${pid}`);
        }
        if (!prod.active) {
          throw new Error(`Le produit "${prod.name}" est archivé et ne peut pas être commandé.`);
        }
        productMap.set(pid, prod);
      }

      const normalizedLines: Array<{ productId: number; quantity: number; unitPrice: number; subtotal: number }> = [];
      let totalAmount = 0;

      for (const item of items) {
        const pid = Number(item.productId);
        const prod = productMap.get(pid);
        if (!prod) {
          throw new Error(`Produit introuvable avec l'identifiant ${item.productId}`);
        }
        const qty = Number(item.quantity);
        if (!Number.isInteger(qty) || qty <= 0) {
          throw new Error(`Quantité invalide pour ${prod.name} : doit être un entier strictement positif`);
        }
        const unitPrice = item.unitPrice !== undefined && item.unitPrice !== null && item.unitPrice !== ''
          ? Number(item.unitPrice)
          : Number(prod.purchase_price || 0);
        if (isNaN(unitPrice) || unitPrice < 0) {
          throw new Error(`Prix unitaire invalide pour ${prod.name}`);
        }

        const subtotal = Math.round(qty * unitPrice * 100) / 100;
        normalizedLines.push({ productId: pid, quantity: qty, unitPrice, subtotal });
        totalAmount += subtotal;
      }

      totalAmount = Math.round(totalAmount * 100) / 100;
      const cleanNotes = notes !== undefined ? (notes ? String(notes).trim() : null) : locked.notes;

      await dbClient.query('DELETE FROM purchase_items WHERE purchase_id = $1', [id]);
      for (const line of normalizedLines) {
        await dbClient.query(`
          INSERT INTO purchase_items (purchase_id, product_id, quantity, unit_price, subtotal, update_product_price)
          VALUES ($1, $2, $3, $4, $5, FALSE)
        `, [id, line.productId, line.quantity, line.unitPrice, line.subtotal]);
      }

      await dbClient.query(`
        UPDATE purchases
        SET supplier_id = $1,
            supplier_name = $2,
            supplier_phone = $3,
            notes = $4,
            total_amount = $5,
            updated_at = NOW()
        WHERE id = $6
      `, [
        targetSupplierId,
        supplierRecord.name,
        supplierRecord.phone || '',
        cleanNotes,
        totalAmount,
        id,
      ]);

      return {
        purchaseNumber: locked.purchase_number,
        supplierName: supplierRecord.name,
        lineCount: normalizedLines.length,
        totalAmount,
      };
    });

    await logAudit(
      req.user,
      'PURCHASE_ORDER_MODIFIED',
      'PURCHASE',
      id,
      `Modification commande ${txResult.purchaseNumber} (${txResult.supplierName}, ${txResult.lineCount} ligne(s), Total indicatif: ${txResult.totalAmount} DZD)`
    );

    const fullPurchase = await fetchFullPurchaseById(id);
    return sendSuccess(res, fullPurchase, "Bon d'achat modifié avec succès");
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// POST /api/purchases/:id/confirm - Confirm a PENDING bon (optionally updating supplier/notes/items in the same transaction, sets CONFIRMED + confirmed_at, no stock/ledger effect)
router.post('/:id/confirm', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const { supplierId, notes, items } = req.body || {};
    const hasInlineUpdates = items !== undefined || supplierId !== undefined || notes !== undefined;

    const existingRes = await query('SELECT id, status, purchase_number FROM purchases WHERE id = $1', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      return sendError(res, `Bon d'achat introuvable avec l'id ${id}`, 404);
    }
    if (existing.status !== 'PENDING') {
      return sendError(res, "Seul un bon d'achat en attente peut être confirmé", 400);
    }

    const txResult = await runTransaction(async (dbClient) => {
      const lockRes = await dbClient.query('SELECT * FROM purchases WHERE id = $1 FOR UPDATE', [id]);
      const locked = lockRes.rows[0];
      if (!locked || locked.status !== 'PENDING') {
        throw new Error("Seul un bon d'achat en attente peut être confirmé");
      }

      if (hasInlineUpdates) {
        const targetSupplierId = supplierId !== undefined && supplierId !== null
          ? Number(supplierId)
          : Number(locked.supplier_id);
        if (!targetSupplierId || isNaN(targetSupplierId) || targetSupplierId <= 0) {
          throw new Error('Veuillez sélectionner un fournisseur actif');
        }
        const supRes = await dbClient.query(
          'SELECT id, name, code, phone, active FROM suppliers WHERE id = $1',
          [targetSupplierId]
        );
        const supplierRecord = supRes.rows[0];
        if (!supplierRecord) {
          throw new Error(`Fournisseur introuvable avec l'id ${targetSupplierId}`);
        }
        if (!supplierRecord.active) {
          throw new Error(`Le fournisseur ${supplierRecord.name} est inactif`);
        }

        let totalAmount = Number(locked.total_amount || 0);
        if (items !== undefined) {
          if (!Array.isArray(items) || items.length === 0) {
            throw new Error("Au moins un article est obligatoire pour confirmer le bon d'achat");
          }

          const uniqueProductIds = Array.from(
            new Set(items.map((it: any) => Number(it.productId)).filter((pid) => !isNaN(pid) && pid > 0))
          ).sort((a, b) => a - b);

          if (uniqueProductIds.length === 0) {
            throw new Error('Produits invalides dans la liste des articles');
          }

          const productMap = new Map<number, any>();
          for (const pid of uniqueProductIds) {
            const prodRes = await dbClient.query(
              'SELECT id, name, reference, purchase_price, active FROM products WHERE id = $1',
              [pid]
            );
            const prod = prodRes.rows[0];
            if (!prod) {
              throw new Error(`Produit introuvable avec l'identifiant ${pid}`);
            }
            if (!prod.active) {
              throw new Error(`Le produit "${prod.name}" est archivé et ne peut pas être commandé.`);
            }
            productMap.set(pid, prod);
          }

          const normalizedLines: Array<{ productId: number; quantity: number; unitPrice: number; subtotal: number }> = [];
          totalAmount = 0;

          for (const item of items) {
            const pid = Number(item.productId);
            const prod = productMap.get(pid);
            if (!prod) {
              throw new Error(`Produit introuvable avec l'identifiant ${item.productId}`);
            }
            const qty = Number(item.quantity);
            if (!Number.isInteger(qty) || qty <= 0) {
              throw new Error(`Quantité invalide pour ${prod.name} : doit être un entier strictement positif`);
            }
            const unitPrice = item.unitPrice !== undefined && item.unitPrice !== null && item.unitPrice !== ''
              ? Number(item.unitPrice)
              : Number(prod.purchase_price || 0);
            if (isNaN(unitPrice) || unitPrice < 0) {
              throw new Error(`Prix unitaire invalide pour ${prod.name}`);
            }
            const subtotal = Math.round(qty * unitPrice * 100) / 100;
            normalizedLines.push({ productId: pid, quantity: qty, unitPrice, subtotal });
            totalAmount += subtotal;
          }
          totalAmount = Math.round(totalAmount * 100) / 100;

          await dbClient.query('DELETE FROM purchase_items WHERE purchase_id = $1', [id]);
          for (const line of normalizedLines) {
            await dbClient.query(`
              INSERT INTO purchase_items (purchase_id, product_id, quantity, unit_price, subtotal, update_product_price)
              VALUES ($1, $2, $3, $4, $5, FALSE)
            `, [id, line.productId, line.quantity, line.unitPrice, line.subtotal]);
          }
        }

        const cleanNotes = notes !== undefined ? (notes ? String(notes).trim() : null) : locked.notes;
        await dbClient.query(`
          UPDATE purchases
          SET supplier_id = $1,
              supplier_name = $2,
              supplier_phone = $3,
              notes = $4,
              total_amount = $5,
              status = 'CONFIRMED',
              confirmed_at = NOW(),
              updated_at = NOW()
          WHERE id = $6
        `, [targetSupplierId, supplierRecord.name, supplierRecord.phone || '', cleanNotes, totalAmount, id]);

        return { purchaseNumber: locked.purchase_number, totalAmount };
      }

      const lineCountRes = await dbClient.query('SELECT COUNT(*)::int AS cnt FROM purchase_items WHERE purchase_id = $1', [id]);
      if (Number(lineCountRes.rows[0]?.cnt || 0) <= 0) {
        throw new Error("Impossible de confirmer un bon d'achat sans article");
      }

      await dbClient.query(`
        UPDATE purchases
        SET status = 'CONFIRMED', confirmed_at = NOW(), updated_at = NOW()
        WHERE id = $1
      `, [id]);

      return { purchaseNumber: locked.purchase_number, totalAmount: Number(locked.total_amount || 0) };
    });

    await logAudit(
      req.user,
      'PURCHASE_ORDER_CONFIRMED',
      'PURCHASE',
      id,
      `Confirmation de la commande ${txResult.purchaseNumber} (Total convenu: ${txResult.totalAmount} DZD)`
    );

    const fullPurchase = await fetchFullPurchaseById(id);
    return sendSuccess(res, fullPurchase, "Commande confirmée avec succès");
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// POST /api/purchases/:id/receive - Receive a PENDING or CONFIRMED bon (applies stock, ledger, payment, catalog prices)
router.post('/:id/receive', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const { items } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return sendError(res, 'Au moins un article est obligatoire pour réceptionner un bon d\'achat', 400);
    }

    const existingRes = await query('SELECT id, status FROM purchases WHERE id = $1', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      return sendError(res, `Bon d'achat introuvable avec l'id ${id}`, 404);
    }
    if (!isPreReceptionStatus(existing.status)) {
      return sendError(res, "Ce bon d'achat a déjà été réceptionné ou annulé", 400);
    }

    const txResult = await runTransaction(async (dbClient) => {
      const lockRes = await dbClient.query('SELECT * FROM purchases WHERE id = $1 FOR UPDATE', [id]);
      const locked = lockRes.rows[0];
      if (!locked) {
        throw new Error(`Bon d'achat introuvable avec l'id ${id}`);
      }
      if (!isPreReceptionStatus(locked.status)) {
        throw new Error("Ce bon d'achat a déjà été réceptionné ou annulé");
      }

      return applyPurchaseReception(
        dbClient,
        req.user,
        {
          ...req.body,
          supplierId: req.body.supplierId !== undefined && req.body.supplierId !== null
            ? req.body.supplierId
            : locked.supplier_id,
        },
        {
          existingPurchaseId: id,
          purchaseNumber: locked.purchase_number,
        }
      );
    });

    await logAudit(
      req.user,
      'PURCHASE_ORDER_RECEIVED',
      'PURCHASE',
      txResult.id,
      `Réception bon d'achat ${txResult.purchaseNumber} auprès de ${txResult.supplierName} (Total: ${txResult.totalAmount} DZD, Payé: ${txResult.paidAmount} DZD, Statut: ${txResult.paymentStatus})`
    );

    if (txResult.isOptedOut) {
      await logAudit(
        req.user,
        'PURCHASE_ADVANCE_OPT_OUT',
        'PURCHASE',
        txResult.id,
        `L'avance disponible de ${txResult.availableAdvance.toFixed(2)} DZD n'a pas été appliquée sur l'achat ${txResult.purchaseNumber} pour ${txResult.supplierName}`
      );
    }

    for (const pu of txResult.priceUpdates) {
      await logAudit(
        req.user,
        'PRODUCT_PRICE_UPDATED',
        'PRODUCT',
        pu.productId,
        `Prix d'achat mis à jour via réception ${txResult.purchaseNumber} pour ${pu.productName} (${pu.oldPrice} DZD -> ${pu.newPrice} DZD)`
      );
    }

    const fullPurchase = await fetchFullPurchaseById(txResult.id);
    return sendSuccess(res, fullPurchase, "Bon d'achat réceptionné et stock mis à jour avec succès");
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// PUT /api/purchases/:id - Edit purchase with atomic stock & Account 401 ledger reconciliation
router.put('/:id', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const { supplierInvoiceNumber, purchaseDate, notes, items } = req.body;

    const currentRes = await query('SELECT * FROM purchases WHERE id = $1', [id]);
    const currentPurchase = currentRes.rows[0];
    if (!currentPurchase) {
      return sendError(res, `Bon d'achat introuvable avec l'id ${id}`, 404);
    }
    if (currentPurchase.status === 'CANCELLED') {
      return sendError(res, "Impossible de modifier un bon d'achat annulé", 400);
    }
    if (currentPurchase.status !== 'COMPLETED') {
      return sendError(res, "Ce bon d'achat n'est pas encore réceptionné. Utilisez la modification de commande.", 400);
    }

    const updatedResult = await runTransaction(async (dbClient) => {
      const lockRes = await dbClient.query('SELECT * FROM purchases WHERE id = $1 FOR UPDATE', [id]);
      const lockedPurchase = lockRes.rows[0];
      if (!lockedPurchase) {
        throw new Error(`Bon d'achat introuvable avec l'id ${id}`);
      }
      if (lockedPurchase.status === 'CANCELLED') {
        throw new Error("Impossible de modifier un bon d'achat annulé");
      }
      if (lockedPurchase.status !== 'COMPLETED') {
        throw new Error("Ce bon d'achat n'est pas encore réceptionné. Utilisez la modification de commande.");
      }

      const revRef = `${lockedPurchase.purchase_number}-REV-${Date.now().toString().slice(-6)}`;
      const oldTotal = Number(lockedPurchase.total_amount);
      let newTotal = oldTotal;
      const priceUpdates: Array<{ productId: number; productName: string; oldPrice: number; newPrice: number }> = [];

      if (items && Array.isArray(items) && items.length > 0) {
        const existingItemsRes = await dbClient.query(
          'SELECT product_id, quantity, unit_price FROM purchase_items WHERE purchase_id = $1',
          [id]
        );

        const oldMap = new Map<number, number>();
        for (const row of existingItemsRes.rows) {
          const pid = Number(row.product_id);
          oldMap.set(pid, (oldMap.get(pid) || 0) + Number(row.quantity));
        }

        const newMap = new Map<number, number>();
        for (const item of items) {
          const pid = Number(item.productId);
          const qty = Number(item.quantity);
          if (!pid || !Number.isInteger(qty) || qty <= 0) {
            throw new Error('La quantité doit être un entier strictement supérieur à zéro');
          }
          newMap.set(pid, (newMap.get(pid) || 0) + qty);
        }

        const allProductIds = Array.from(new Set([...oldMap.keys(), ...newMap.keys()])).sort((a, b) => a - b);
        const stockRowsMap = new Map<number, any>();
        const productInfoMap = new Map<number, any>();

        for (const pid of allProductIds) {
          const prodRes = await dbClient.query('SELECT id, name, purchase_price, active FROM products WHERE id = $1 FOR UPDATE', [pid]);
          const product = prodRes.rows[0];
          if (!product) {
            throw new Error(`Produit introuvable avec l'identifiant ${pid}`);
          }
          if (!product.active && !oldMap.has(pid)) {
            throw new Error(`Le produit "${product.name}" est archivé et ne peut pas être ajouté à un achat.`);
          }
          productInfoMap.set(pid, product);

          const stockRes = await dbClient.query(
            'SELECT id, physical_quantity FROM stock WHERE product_id = $1 FOR UPDATE',
            [pid]
          );
          if (!stockRes.rows[0]) {
            const newStockRes = await dbClient.query(
              'INSERT INTO stock (product_id, physical_quantity) VALUES ($1, 0) RETURNING id, physical_quantity',
              [pid]
            );
            stockRowsMap.set(pid, newStockRes.rows[0]);
          } else {
            stockRowsMap.set(pid, stockRes.rows[0]);
          }
        }

        // Pre-validate negative-stock guard for every product whose purchased quantity decreased
        for (const pid of allProductIds) {
          const oldQty = oldMap.get(pid) || 0;
          const newQty = newMap.get(pid) || 0;
          const deltaStock = newQty - oldQty; // negative when purchased qty shrinks

          if (deltaStock < 0) {
            const neededRemoval = Math.abs(deltaStock);
            const stock = stockRowsMap.get(pid);
            const available = stock ? Number(stock.physical_quantity || 0) : 0;

            if (available < neededRemoval) {
              const product = productInfoMap.get(pid);
              throw new Error(
                `Stock insuffisant pour réduire l'achat de ${product.name}. Stock actuel : ${available}, Réduction demandée : ${neededRemoval} (une partie a déjà été vendue).`
              );
            }
          }
        }

        // Apply stock deltas & log PURCHASE_EDIT movements
        for (const pid of allProductIds) {
          const oldQty = oldMap.get(pid) || 0;
          const newQty = newMap.get(pid) || 0;
          const deltaStock = newQty - oldQty;
          const stock = stockRowsMap.get(pid);

          if (deltaStock !== 0) {
            await dbClient.query(
              'UPDATE stock SET physical_quantity = physical_quantity + $1, updated_at = NOW() WHERE id = $2',
              [deltaStock, stock.id]
            );

            const noteDesc = deltaStock > 0
              ? `[${revRef}] Entrée suppl. suite modification achat (${oldQty} → ${newQty})`
              : `[${revRef}] Réduction stock suite modification achat (${oldQty} → ${newQty})`;

            await dbClient.query(`
              INSERT INTO stock_movements (product_id, movement_type, quantity_change, reference, notes)
              VALUES ($1, 'PURCHASE_EDIT', $2, $3, $4)
            `, [pid, deltaStock, lockedPurchase.purchase_number, noteDesc]);
          }
        }

        // Replace purchase_items & apply per-line opted-in catalog purchase price updates
        await dbClient.query('DELETE FROM purchase_items WHERE purchase_id = $1', [id]);
        newTotal = 0;

        for (const item of items) {
          const pid = Number(item.productId);
          const product = productInfoMap.get(pid);
          const qty = Number(item.quantity);
          const unitPrice = item.unitPrice !== undefined && item.unitPrice !== null && item.unitPrice !== ''
            ? Number(item.unitPrice)
            : Number(product.purchase_price || 0);
          if (isNaN(unitPrice) || unitPrice < 0) {
            throw new Error(`Prix unitaire invalide pour le produit ${product.name}`);
          }

          const subtotal = Math.round(qty * unitPrice * 100) / 100;
          const updateProductPrice = Boolean(item.updateProductPrice);

          await dbClient.query(`
            INSERT INTO purchase_items (purchase_id, product_id, quantity, unit_price, subtotal, update_product_price)
            VALUES ($1, $2, $3, $4, $5, $6)
          `, [id, pid, qty, unitPrice, subtotal, updateProductPrice]);

          if (updateProductPrice) {
            const oldPrice = Number(product.purchase_price || 0);
            if (Math.abs(unitPrice - oldPrice) > 0.0001) {
              await dbClient.query(
                'UPDATE products SET purchase_price = $1, updated_at = NOW() WHERE id = $2',
                [unitPrice, pid]
              );
              product.purchase_price = unitPrice;
              priceUpdates.push({
                productId: pid,
                productName: product.name,
                oldPrice,
                newPrice: unitPrice,
              });
            }
          }

          newTotal += subtotal;
        }
        newTotal = Math.round(newTotal * 100) / 100;
      }

      const deltaTotal = Math.round((newTotal - oldTotal) * 100) / 100;
      let isDefaultSupplier = false;

      if (lockedPurchase.supplier_id) {
        const supRes = await dbClient.query(
          'SELECT id, name, code, current_balance, is_default FROM suppliers WHERE id = $1 FOR UPDATE',
          [lockedPurchase.supplier_id]
        );
        const supplierRecord = supRes.rows[0];

        if (supplierRecord) {
          isDefaultSupplier = Boolean(supplierRecord.is_default);
          const prevBal = Number(supplierRecord.current_balance || 0);

          if (deltaTotal !== 0) {
            if (isDefaultSupplier) {
              if (deltaTotal < 0) {
                const refundAmt = Math.abs(deltaTotal);
                await dbClient.query(`
                  INSERT INTO supplier_transactions (
                    supplier_id, type, reference_type, reference_id,
                    debit, credit, running_balance, description, transaction_date, created_by, created_at
                  ) VALUES ($1, 'CREDIT_NOTE', 'PURCHASE_EDIT', $2, $3, 0, $4, $5, NOW(), $6, NOW())
                `, [
                  supplierRecord.id,
                  id,
                  refundAmt,
                  prevBal - refundAmt,
                  `[${revRef}] Avoir réduction bon d'achat ${lockedPurchase.purchase_number} (-${refundAmt.toFixed(2)} DA)`,
                  req.user?.id || 1,
                ]);

                await dbClient.query(`
                  INSERT INTO supplier_transactions (
                    supplier_id, type, reference_type, reference_id,
                    debit, credit, running_balance, description, transaction_date, created_by, created_at
                  ) VALUES ($1, 'REFUND', 'PURCHASE_EDIT', $2, 0, $3, $4, $5, NOW(), $6, NOW())
                `, [
                  supplierRecord.id,
                  id,
                  refundAmt,
                  prevBal,
                  `[${revRef}] Remboursement comptant suite modification achat ${lockedPurchase.purchase_number}`,
                  req.user?.id || 1,
                ]);
              } else {
                const extraAmt = deltaTotal;
                await dbClient.query(`
                  INSERT INTO supplier_transactions (
                    supplier_id, type, reference_type, reference_id,
                    debit, credit, running_balance, description, transaction_date, created_by, created_at
                  ) VALUES ($1, 'PURCHASE', 'PURCHASE_EDIT', $2, 0, $3, $4, $5, NOW(), $6, NOW())
                `, [
                  supplierRecord.id,
                  id,
                  extraAmt,
                  prevBal + extraAmt,
                  `[${revRef}] Complément bon d'achat ${lockedPurchase.purchase_number} (+${extraAmt.toFixed(2)} DA)`,
                  req.user?.id || 1,
                ]);

                const payNumber = generatePaymentNumber();
                const payInsertRes = await dbClient.query(`
                  INSERT INTO supplier_payments (
                    payment_number, supplier_id, amount, payment_method,
                    reference_number, payment_date, notes, created_by, created_at
                  ) VALUES ($1, $2, $3, 'CASH', $4, NOW(), $5, $6, NOW())
                  RETURNING id
                `, [
                  payNumber,
                  supplierRecord.id,
                  extraAmt,
                  lockedPurchase.purchase_number,
                  `[${revRef}] Règlement complémentaire comptant achat ${lockedPurchase.purchase_number}`,
                  req.user?.id || 1,
                ]);
                const paymentId = payInsertRes.rows[0].id;

                const payTxRes = await dbClient.query(`
                  INSERT INTO supplier_transactions (
                    supplier_id, type, reference_type, reference_id,
                    debit, credit, running_balance, description, transaction_date, created_by, created_at
                  ) VALUES ($1, 'PAYMENT', 'SUPPLIER_PAYMENT', $2, $3, 0, $4, $5, NOW(), $6, NOW())
                  RETURNING id
                `, [
                  supplierRecord.id,
                  paymentId,
                  extraAmt,
                  prevBal,
                  `[${revRef}] Décaissement complémentaire comptant achat ${lockedPurchase.purchase_number}`,
                  req.user?.id || 1,
                ]);
                await dbClient.query('UPDATE supplier_payments SET transaction_id = $1 WHERE id = $2', [payTxRes.rows[0].id, paymentId]);
                await dbClient.query(`
                  INSERT INTO supplier_payment_allocations (payment_id, purchase_id, allocated_amount)
                  VALUES ($1, $2, $3)
                `, [paymentId, id, extraAmt]);
              }
              await dbClient.query('UPDATE suppliers SET current_balance = 0, updated_at = NOW() WHERE id = $1', [supplierRecord.id]);
            } else {
              const newBalance = Math.round((prevBal + deltaTotal) * 100) / 100;
              if (deltaTotal < 0) {
                const reductionAmt = Math.abs(deltaTotal);
                await dbClient.query(`
                  INSERT INTO supplier_transactions (
                    supplier_id, type, reference_type, reference_id,
                    debit, credit, running_balance, description, transaction_date, created_by, created_at
                  ) VALUES ($1, 'CREDIT_NOTE', 'PURCHASE_EDIT', $2, $3, 0, $4, $5, NOW(), $6, NOW())
                `, [
                  supplierRecord.id,
                  id,
                  reductionAmt,
                  newBalance,
                  `[${revRef}] Avoir suite modification bon d'achat ${lockedPurchase.purchase_number} (-${reductionAmt.toFixed(2)} DA)`,
                  req.user?.id || 1,
                ]);
              } else {
                await dbClient.query(`
                  INSERT INTO supplier_transactions (
                    supplier_id, type, reference_type, reference_id,
                    debit, credit, running_balance, description, transaction_date, created_by, created_at
                  ) VALUES ($1, 'PURCHASE', 'PURCHASE_EDIT', $2, 0, $3, $4, $5, NOW(), $6, NOW())
                `, [
                  supplierRecord.id,
                  id,
                  deltaTotal,
                  newBalance,
                  `[${revRef}] Complément suite modification bon d'achat ${lockedPurchase.purchase_number} (+${deltaTotal.toFixed(2)} DA)`,
                  req.user?.id || 1,
                ]);
              }
              await dbClient.query('UPDATE suppliers SET current_balance = $1, updated_at = NOW() WHERE id = $2', [newBalance, supplierRecord.id]);
            }
          }
        }
      }

      const currentPaid = Number(lockedPurchase.paid_amount || 0);
      const currentAdvanceDeducted = Number(lockedPurchase.advance_deducted || 0);
      const newAdvanceDeducted = isDefaultSupplier ? 0 : Math.min(currentAdvanceDeducted, newTotal);
      const newPaid = isDefaultSupplier ? newTotal : Math.min(currentPaid, newTotal);

      let newPaymentStatus = 'UNPAID';
      if (newPaid >= newTotal - 0.001 && newTotal >= 0) {
        newPaymentStatus = 'PAID';
      } else if (newPaid > 0) {
        newPaymentStatus = 'PARTIALLY_PAID';
      }

      // Trim supplier_payment_allocations in LIFO order so SUM(allocated_amount) <= newPaid - newAdvanceDeducted
      const maxCashAllocated = Math.max(0, Math.round((newPaid - newAdvanceDeducted) * 100) / 100);
      const allocsRes = await dbClient.query(
        'SELECT id, allocated_amount FROM supplier_payment_allocations WHERE purchase_id = $1 ORDER BY id DESC',
        [id]
      );
      let currentAllocSum = allocsRes.rows.reduce((acc, r) => acc + Number(r.allocated_amount), 0);
      let excess = Math.round((currentAllocSum - maxCashAllocated) * 100) / 100;

      for (const alloc of allocsRes.rows) {
        if (excess <= 0.001) break;
        const amt = Number(alloc.allocated_amount);
        if (amt <= excess + 0.001) {
          await dbClient.query('DELETE FROM supplier_payment_allocations WHERE id = $1', [alloc.id]);
          excess = Math.round((excess - amt) * 100) / 100;
        } else {
          const reduced = Math.round((amt - excess) * 100) / 100;
          await dbClient.query('UPDATE supplier_payment_allocations SET allocated_amount = $1 WHERE id = $2', [reduced, alloc.id]);
          excess = 0;
        }
      }

      const formattedPurchaseDate = purchaseDate !== undefined
        ? normalizePurchaseDate(purchaseDate)
        : lockedPurchase.purchase_date;
      const updatedExternalRef = supplierInvoiceNumber !== undefined
        ? (supplierInvoiceNumber ? String(supplierInvoiceNumber).trim() : null)
        : lockedPurchase.supplier_invoice_number;
      const updatedNotes = notes !== undefined
        ? (notes ? String(notes).trim() : null)
        : lockedPurchase.notes;

      await dbClient.query(`
        UPDATE purchases
        SET supplier_invoice_number = $1, notes = $2, total_amount = $3,
            paid_amount = $4, advance_deducted = $5, payment_status = $6,
            purchase_date = COALESCE($7::timestamptz, purchase_date, created_at), updated_at = NOW()
        WHERE id = $8
      `, [
        updatedExternalRef,
        updatedNotes,
        newTotal,
        newPaid,
        newAdvanceDeducted,
        newPaymentStatus,
        formattedPurchaseDate,
        id,
      ]);

      return {
        id,
        purchaseNumber: lockedPurchase.purchase_number,
        supplierInvoiceNumber: updatedExternalRef || '',
        totalAmount: newTotal,
        paidAmount: newPaid,
        advanceDeducted: newAdvanceDeducted,
        paymentStatus: newPaymentStatus,
        purchaseDate: formattedPurchaseDate,
        notes: updatedNotes || '',
        revisionRef: revRef,
        priceUpdates,
      };
    });

    await logAudit(
      req.user,
      'PURCHASE_MODIFIED',
      'PURCHASE',
      id,
      `[${updatedResult.revisionRef}] Modification achat ${updatedResult.purchaseNumber}: total ${currentPurchase.total_amount} -> ${updatedResult.totalAmount}`
    );

    for (const pu of updatedResult.priceUpdates) {
      await logAudit(
        req.user,
        'PRODUCT_PRICE_UPDATED',
        'PRODUCT',
        pu.productId,
        `Prix d'achat mis à jour via modification achat ${updatedResult.purchaseNumber} pour ${pu.productName} (${pu.oldPrice} DZD -> ${pu.newPrice} DZD)`
      );
    }

    return sendSuccess(res, updatedResult, "Bon d'achat modifié avec succès");
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// POST /api/purchases/:id/cancel - Cancel completed or pre-reception purchase (ADMIN / MANAGER only)
router.post('/:id/cancel', authenticate, requireRole('ADMIN', 'MANAGER'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const currentRes = await query('SELECT * FROM purchases WHERE id = $1', [id]);
    const currentPurchase = currentRes.rows[0];
    if (!currentPurchase) {
      return sendError(res, `Bon d'achat introuvable avec l'id ${id}`, 404);
    }
    if (currentPurchase.status === 'CANCELLED') {
      return sendError(res, "Ce bon d'achat est déjà annulé", 400);
    }

    const wasPreReception = await runTransaction(async (dbClient) => {
      const lockPurRes = await dbClient.query('SELECT * FROM purchases WHERE id = $1 FOR UPDATE', [id]);
      const lockedPurchase = lockPurRes.rows[0];
      if (!lockedPurchase || lockedPurchase.status === 'CANCELLED') {
        throw new Error("Ce bon d'achat est déjà annulé");
      }

      if (isPreReceptionStatus(lockedPurchase.status)) {
        await dbClient.query(
          "UPDATE purchases SET status = 'CANCELLED', payment_status = 'CANCELLED', updated_at = NOW() WHERE id = $1",
          [id]
        );
        return true;
      }

      // 1. Aggregate purchase items by product_id and pre-validate stock >= quantity for every product
      const itemsRes = await dbClient.query('SELECT product_id, quantity FROM purchase_items WHERE purchase_id = $1', [id]);
      const qtyByProduct = new Map<number, number>();
      for (const item of itemsRes.rows) {
        const pid = Number(item.product_id);
        qtyByProduct.set(pid, (qtyByProduct.get(pid) || 0) + Number(item.quantity));
      }

      const sortedProductIds = Array.from(qtyByProduct.keys()).sort((a, b) => a - b);
      const stockMap = new Map<number, any>();

      for (const pid of sortedProductIds) {
        const prodRes = await dbClient.query('SELECT id, name FROM products WHERE id = $1', [pid]);
        const prodName = prodRes.rows[0]?.name || `#${pid}`;
        const stockRes = await dbClient.query('SELECT id, physical_quantity FROM stock WHERE product_id = $1 FOR UPDATE', [pid]);
        const stock = stockRes.rows[0];
        const available = stock ? Number(stock.physical_quantity || 0) : 0;
        const required = qtyByProduct.get(pid) || 0;

        if (available < required) {
          throw new Error(
            `Impossible d'annuler cet achat : stock insuffisant pour ${prodName} (Stock actuel : ${available}, Quantité achetée à retirer : ${required}). Une partie des articles a déjà été vendue.`
          );
        }
        stockMap.set(pid, stock);
      }

      // 2. Reverse stock and log PURCHASE_CANCEL movements (do NOT overwrite products.purchase_price)
      for (const pid of sortedProductIds) {
        const qty = qtyByProduct.get(pid) || 0;
        const stock = stockMap.get(pid);
        await dbClient.query(
          'UPDATE stock SET physical_quantity = physical_quantity - $1, updated_at = NOW() WHERE id = $2',
          [qty, stock.id]
        );
        await dbClient.query(`
          INSERT INTO stock_movements (product_id, movement_type, quantity_change, reference, notes)
          VALUES ($1, 'PURCHASE_CANCEL', $2, $3, 'Annulation bon d''achat')
        `, [pid, -qty, lockedPurchase.purchase_number]);
      }

      // 3. Compensating Account 401 ledger entries
      if (lockedPurchase.supplier_id) {
        const supRes = await dbClient.query(
          'SELECT id, current_balance, is_default FROM suppliers WHERE id = $1 FOR UPDATE',
          [lockedPurchase.supplier_id]
        );
        const supplier = supRes.rows[0];
        if (supplier) {
          const prevBal = Number(supplier.current_balance || 0);
          const purchaseTotal = Number(lockedPurchase.total_amount);

          if (supplier.is_default) {
            // FRN-DIVERS: paired cancel + cash refund keeps current_balance strictly at 0
            await dbClient.query(`
              INSERT INTO supplier_transactions (
                supplier_id, type, reference_type, reference_id,
                debit, credit, running_balance, description, transaction_date, created_by, created_at
              ) VALUES ($1, 'CREDIT_NOTE', 'PURCHASE_CANCEL', $2, $3, 0, $4, $5, NOW(), $6, NOW())
            `, [
              supplier.id,
              id,
              purchaseTotal,
              prevBal - purchaseTotal,
              `Annulation bon d'achat ${lockedPurchase.purchase_number}`,
              req.user?.id || 1,
            ]);

            await dbClient.query(`
              INSERT INTO supplier_transactions (
                supplier_id, type, reference_type, reference_id,
                debit, credit, running_balance, description, transaction_date, created_by, created_at
              ) VALUES ($1, 'REFUND', 'PURCHASE_CANCEL', $2, 0, $3, $4, $5, NOW(), $6, NOW())
            `, [
              supplier.id,
              id,
              purchaseTotal,
              0,
              `Remboursement espèces suite annulation achat comptant ${lockedPurchase.purchase_number}`,
              req.user?.id || 1,
            ]);

            await dbClient.query('UPDATE suppliers SET current_balance = 0, updated_at = NOW() WHERE id = $1', [supplier.id]);
          } else {
            // Named supplier: DEBIT reduces debt owed (any cash previously paid remains as advance credit < 0)
            const newBal = Math.round((prevBal - purchaseTotal) * 100) / 100;
            await dbClient.query(`
              INSERT INTO supplier_transactions (
                supplier_id, type, reference_type, reference_id,
                debit, credit, running_balance, description, transaction_date, created_by, created_at
              ) VALUES ($1, 'CREDIT_NOTE', 'PURCHASE_CANCEL', $2, $3, 0, $4, $5, NOW(), $6, NOW())
            `, [
              supplier.id,
              id,
              purchaseTotal,
              newBal,
              `Annulation bon d'achat ${lockedPurchase.purchase_number}`,
              req.user?.id || 1,
            ]);

            await dbClient.query('UPDATE suppliers SET current_balance = $1, updated_at = NOW() WHERE id = $2', [newBal, supplier.id]);
          }
        }
      }

      // 4. Remove allocations and mark purchase cancelled
      await dbClient.query('DELETE FROM supplier_payment_allocations WHERE purchase_id = $1', [id]);
      await dbClient.query("UPDATE purchases SET status = 'CANCELLED', payment_status = 'CANCELLED', updated_at = NOW() WHERE id = $1", [id]);
      return false;
    });

    if (wasPreReception) {
      await logAudit(req.user, 'PURCHASE_ORDER_CANCELLED', 'PURCHASE', id, `Annulation commande ${currentPurchase.purchase_number} (avant réception)`);
    } else {
      await logAudit(req.user, 'PURCHASE_CANCELLED', 'PURCHASE', id, `Annulation bon d'achat ${currentPurchase.purchase_number} et contre-passation stock/compte fournisseur`);
    }
    return sendSuccess(res, { id, status: 'CANCELLED', paymentStatus: 'CANCELLED' }, "Bon d'achat annulé avec succès");
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// DELETE /api/purchases/:id - Hard-delete only already-cancelled purchase (ADMIN / MANAGER only)
router.delete('/:id', authenticate, requireRole('ADMIN', 'MANAGER'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const purRes = await query('SELECT * FROM purchases WHERE id = $1', [id]);
    const currentPurchase = purRes.rows[0];
    if (!currentPurchase) {
      return sendError(res, `Bon d'achat introuvable avec l'id ${id}`, 404);
    }
    if (currentPurchase.status !== 'CANCELLED') {
      return sendError(res, "Impossible de supprimer définitivement un bon d'achat actif. Veuillez d'abord l'annuler.", 400);
    }

    await runTransaction(async (dbClient) => {
      await dbClient.query('DELETE FROM supplier_payment_allocations WHERE purchase_id = $1', [id]);
      await dbClient.query('DELETE FROM purchase_items WHERE purchase_id = $1', [id]);
      await dbClient.query('DELETE FROM purchases WHERE id = $1', [id]);
    });

    await logAudit(req.user, 'PURCHASE_DELETED', 'PURCHASE', id, `Suppression définitive bon d'achat annulé ${currentPurchase.purchase_number}`);
    return sendSuccess(res, { id, deleted: true }, "Bon d'achat supprimé avec succès");
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

export default router;
