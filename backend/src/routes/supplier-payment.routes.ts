import { Router, Response } from 'express';
import { query, runTransaction } from '../db/database.js';
import { sendSuccess, sendError } from '../common/response.js';
import { authenticate, requireRole, AuthRequest, logAudit } from '../middleware/auth.js';

const router = Router();

// GET /api/supplier-payments - List all supplier payments with pagination & filters
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const supplierId = req.query.supplierId ? Number(req.query.supplierId) : undefined;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;
    const search = (req.query.search as string | undefined)?.trim();
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 25));
    const offset = (page - 1) * limit;

    let baseFromWhere = `
      FROM supplier_payments sp
      JOIN suppliers s ON sp.supplier_id = s.id
      JOIN users u ON sp.created_by = u.id
      LEFT JOIN supplier_transactions st ON sp.transaction_id = st.id
    `;
    const whereClauses: string[] = [];
    const params: any[] = [];

    if (supplierId) {
      params.push(supplierId);
      whereClauses.push(`sp.supplier_id = $${params.length}`);
    }

    if (startDate) {
      const formattedStart = startDate.length === 10 ? `${startDate} 00:00:00` : startDate;
      params.push(formattedStart);
      whereClauses.push(`sp.payment_date >= $${params.length}`);
    }

    if (endDate) {
      const formattedEnd = endDate.length === 10 ? `${endDate} 23:59:59` : endDate;
      params.push(formattedEnd);
      whereClauses.push(`sp.payment_date <= $${params.length}`);
    }

    if (search) {
      const p1 = params.length + 1;
      const p2 = params.length + 2;
      const p3 = params.length + 3;
      const p4 = params.length + 4;
      whereClauses.push(`(sp.payment_number ILIKE $${p1} OR s.name ILIKE $${p2} OR s.code ILIKE $${p3} OR sp.reference_number ILIKE $${p4})`);
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern, searchPattern, searchPattern);
    }

    if (whereClauses.length > 0) {
      baseFromWhere += ' WHERE ' + whereClauses.join(' AND ');
    }

    const countRes = await query(`SELECT COUNT(*) as count ${baseFromWhere}`, params);
    const total = Number(countRes.rows[0]?.count || 0);

    const sumRes = await query(`SELECT COALESCE(SUM(sp.amount), 0) as total_sum ${baseFromWhere}`, params);
    const totalAmountSum = Number(sumRes.rows[0]?.total_sum || 0);

    const selectParams = [...params, limit, offset];
    const limitIdx = selectParams.length - 1;
    const offsetIdx = selectParams.length;

    const selectQuery = `
      SELECT sp.*, s.name as supplier_name, s.code as supplier_code, s.phone as supplier_phone,
             u.full_name as created_by_name,
             st.running_balance as snapshot_running_balance
      ${baseFromWhere}
      ORDER BY sp.payment_date DESC, sp.id DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `;

    const paymentsRes = await query(selectQuery, selectParams);
    const paymentsRows = paymentsRes.rows;

    const paymentIds = paymentsRows.map((p) => p.id);
    const allocationsByPaymentId: Record<number, any[]> = {};

    if (paymentIds.length > 0) {
      const allocRes = await query(`
        SELECT spa.*, p.purchase_number, p.supplier_invoice_number, p.total_amount as purchase_total
        FROM supplier_payment_allocations spa
        JOIN purchases p ON spa.purchase_id = p.id
        WHERE spa.payment_id = ANY($1::int[])
      `, [paymentIds]);

      for (const a of allocRes.rows) {
        if (!allocationsByPaymentId[a.payment_id]) {
          allocationsByPaymentId[a.payment_id] = [];
        }
        allocationsByPaymentId[a.payment_id].push({
          id: a.id,
          purchaseId: a.purchase_id,
          purchaseNumber: a.purchase_number,
          supplierInvoiceNumber: a.supplier_invoice_number || '',
          allocatedAmount: Number(a.allocated_amount),
          purchaseTotal: Number(a.purchase_total),
        });
      }
    }

    const items = paymentsRows.map((p: any) => {
      const amt = Number(p.amount);
      const snapNew = p.snapshot_running_balance !== null && p.snapshot_running_balance !== undefined
        ? Number(p.snapshot_running_balance)
        : null;
      return {
        id: p.id,
        paymentNumber: p.payment_number,
        supplierId: p.supplier_id,
        supplierName: p.supplier_name,
        supplierCode: p.supplier_code,
        supplierPhone: p.supplier_phone || '',
        amount: amt,
        paymentMethod: p.payment_method,
        referenceNumber: p.reference_number || '',
        paymentDate: p.payment_date,
        notes: p.notes || '',
        transactionId: p.transaction_id,
        previousBalance: snapNew !== null ? snapNew + amt : null,
        newBalance: snapNew,
        createdById: p.created_by,
        createdByName: p.created_by_name,
        createdAt: p.created_at,
        allocations: allocationsByPaymentId[p.id] || [],
      };
    });

    return sendSuccess(res, {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
      summary: {
        totalAmountSum,
      },
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/supplier-payments/:id - Single payment details (for Reçu de Versement Fournisseur)
router.get('/:id', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const paymentRes = await query(`
      SELECT sp.*, s.name as supplier_name, s.code as supplier_code, s.phone as supplier_phone, s.address as supplier_address,
             u.full_name as created_by_name,
             st.running_balance as snapshot_running_balance
      FROM supplier_payments sp
      JOIN suppliers s ON sp.supplier_id = s.id
      JOIN users u ON sp.created_by = u.id
      LEFT JOIN supplier_transactions st ON sp.transaction_id = st.id
      WHERE sp.id = $1
    `, [id]);

    const p = paymentRes.rows[0];
    if (!p) {
      return sendError(res, `Versement fournisseur introuvable avec l'id ${id}`, 404);
    }

    const allocRes = await query(`
      SELECT spa.*, pur.purchase_number, pur.supplier_invoice_number, pur.total_amount as purchase_total, pur.purchase_date
      FROM supplier_payment_allocations spa
      JOIN purchases pur ON spa.purchase_id = pur.id
      WHERE spa.payment_id = $1
    `, [id]);

    const allocations = allocRes.rows.map((a) => ({
      id: a.id,
      purchaseId: a.purchase_id,
      purchaseNumber: a.purchase_number,
      supplierInvoiceNumber: a.supplier_invoice_number || '',
      allocatedAmount: Number(a.allocated_amount),
      purchaseTotal: Number(a.purchase_total),
      purchaseDate: a.purchase_date,
    }));

    const amt = Number(p.amount);
    const snapNew = p.snapshot_running_balance !== null && p.snapshot_running_balance !== undefined
      ? Number(p.snapshot_running_balance)
      : null;

    return sendSuccess(res, {
      id: p.id,
      paymentNumber: p.payment_number,
      supplierId: p.supplier_id,
      supplierName: p.supplier_name,
      supplierCode: p.supplier_code,
      supplierPhone: p.supplier_phone || '',
      supplierAddress: p.supplier_address || '',
      amount: amt,
      paymentMethod: p.payment_method,
      referenceNumber: p.reference_number || '',
      paymentDate: p.payment_date,
      notes: p.notes || '',
      transactionId: p.transaction_id,
      previousBalance: snapNew !== null ? snapNew + amt : null,
      newBalance: snapNew,
      createdById: p.created_by,
      createdByName: p.created_by_name,
      createdAt: p.created_at,
      allocations,
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// POST /api/supplier-payments - Record new payment (Versement Fournisseur)
router.post('/', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req: AuthRequest, res: Response) => {
  try {
    const { supplierId, amount, paymentMethod, referenceNumber, paymentDate, notes, allocations } = req.body;

    const numSupplierId = Number(supplierId);
    const numAmount = Number(amount);

    if (!numSupplierId) {
      return sendError(res, 'Le fournisseur est obligatoire', 400);
    }
    if (!numAmount || isNaN(numAmount) || numAmount <= 0) {
      return sendError(res, 'Le montant du versement doit être supérieur à 0', 400);
    }

    const paymentResult = await runTransaction(async (dbClient) => {
      const supplierRes = await dbClient.query(
        'SELECT id, name, code, phone, address, current_balance, is_default, active FROM suppliers WHERE id = $1 FOR UPDATE',
        [numSupplierId]
      );
      const supplier = supplierRes.rows[0];
      if (!supplier) {
        throw new Error(`Fournisseur introuvable avec l'id ${numSupplierId}`);
      }
      if (supplier.is_default) {
        throw new Error("Impossible d'enregistrer un versement pour le Fournisseur Divers / Comptant (FRN-DIVERS). Les versements sont réservés aux comptes fournisseurs nominatifs.");
      }
      if (!supplier.active) {
        throw new Error(`Le fournisseur ${supplier.name} est inactif`);
      }

      const validatedAllocations: Array<{ purchaseId: number; amount: number; purchaseNumber: string; purchaseTotal: number }> = [];
      let totalAllocated = 0;

      if (allocations && Array.isArray(allocations) && allocations.length > 0) {
        for (const alloc of allocations) {
          const purchaseId = Number(alloc.purchaseId);
          const allocAmt = Number(alloc.amount);
          if (!purchaseId || isNaN(allocAmt) || allocAmt <= 0) {
            throw new Error(`Montant d'allocation invalide pour le bon d'achat #${alloc.purchaseId}`);
          }
          totalAllocated += allocAmt;

          const purRes = await dbClient.query(
            'SELECT id, purchase_number, supplier_id, total_amount, paid_amount, status FROM purchases WHERE id = $1 FOR UPDATE',
            [purchaseId]
          );
          const purchase = purRes.rows[0];
          if (!purchase) {
            throw new Error(`Bon d'achat introuvable #${purchaseId}`);
          }
          if (purchase.status === 'CANCELLED') {
            throw new Error(`Impossible d'allouer un versement à l'achat annulé #${purchase.purchase_number}`);
          }
          if (purchase.status !== 'COMPLETED') {
            throw new Error(`Impossible d'allouer un versement au bon d'achat #${purchase.purchase_number} : seuls les bons d'achat réceptionnés peuvent recevoir une allocation`);
          }
          if (Number(purchase.supplier_id) !== numSupplierId) {
            throw new Error(`Le bon d'achat ${purchase.purchase_number} n'appartient pas au fournisseur ${supplier.name}`);
          }

          const currentPaid = Number(purchase.paid_amount || 0);
          const purchaseTotal = Number(purchase.total_amount);
          const remainingToPay = purchaseTotal - currentPaid;

          if (allocAmt > remainingToPay + 0.01) {
            throw new Error(`L'allocation (${allocAmt} DZD) dépasse le reste à payer (${remainingToPay.toFixed(2)} DZD) de l'achat ${purchase.purchase_number}`);
          }

          validatedAllocations.push({
            purchaseId,
            amount: allocAmt,
            purchaseNumber: purchase.purchase_number,
            purchaseTotal,
          });
        }

        if (totalAllocated > numAmount + 0.01) {
          throw new Error(`Le total alloué aux achats (${totalAllocated} DZD) dépasse le montant du versement (${numAmount} DZD)`);
        }
      }

      const paymentNumber = `FPAY-${Date.now().toString().slice(-8)}-${Math.floor(10 + Math.random() * 90)}`;
      const formattedDate = paymentDate ? new Date(paymentDate).toISOString() : new Date().toISOString();

      const payInsertRes = await dbClient.query(`
        INSERT INTO supplier_payments (payment_number, supplier_id, amount, payment_method, reference_number, payment_date, notes, created_by, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
        RETURNING id, created_at
      `, [
        paymentNumber,
        numSupplierId,
        numAmount,
        paymentMethod || 'CASH',
        referenceNumber || '',
        formattedDate,
        notes || '',
        req.user?.id || 1,
      ]);
      const paymentId = payInsertRes.rows[0].id;
      const createdAt = payInsertRes.rows[0].created_at;

      // Account 401: payment decreases debt owed to supplier (DEBIT)
      const prevBal = Number(supplier.current_balance || 0);
      const newBal = prevBal - numAmount;

      const methodLabel = paymentMethod === 'CHECK'
        ? 'Chèque'
        : paymentMethod === 'BANK_TRANSFER'
          ? 'Virement'
          : paymentMethod === 'CARD'
            ? 'Carte'
            : 'Espèces';
      const refDesc = referenceNumber ? ` (Réf: ${referenceNumber})` : '';
      const txDesc = `Versement fournisseur ${methodLabel}${refDesc} - ${paymentNumber}`;

      const txInsertRes = await dbClient.query(`
        INSERT INTO supplier_transactions (
          supplier_id, type, reference_type, reference_id,
          debit, credit, running_balance, description, transaction_date, created_by, created_at
        ) VALUES ($1, 'PAYMENT', 'SUPPLIER_PAYMENT', $2, $3, 0, $4, $5, $6, $7, NOW())
        RETURNING id
      `, [
        numSupplierId,
        paymentId,
        numAmount,
        newBal,
        txDesc,
        formattedDate,
        req.user?.id || 1,
      ]);
      const transactionId = txInsertRes.rows[0].id;

      await dbClient.query('UPDATE supplier_payments SET transaction_id = $1 WHERE id = $2', [transactionId, paymentId]);
      await dbClient.query('UPDATE suppliers SET current_balance = $1, updated_at = NOW() WHERE id = $2', [newBal, numSupplierId]);

      for (const alloc of validatedAllocations) {
        await dbClient.query(`
          INSERT INTO supplier_payment_allocations (payment_id, purchase_id, allocated_amount)
          VALUES ($1, $2, $3)
        `, [paymentId, alloc.purchaseId, alloc.amount]);

        const purRes = await dbClient.query('SELECT total_amount, paid_amount FROM purchases WHERE id = $1', [alloc.purchaseId]);
        const purchase = purRes.rows[0];
        const newPaid = Number(purchase.paid_amount || 0) + alloc.amount;
        const totalAmt = Number(purchase.total_amount);
        const newStatus = newPaid >= totalAmt - 0.001 ? 'PAID' : (newPaid > 0 ? 'PARTIALLY_PAID' : 'UNPAID');

        await dbClient.query(`
          UPDATE purchases SET paid_amount = $1, payment_status = $2, updated_at = NOW()
          WHERE id = $3
        `, [Math.min(newPaid, totalAmt), newStatus, alloc.purchaseId]);
      }

      return {
        id: paymentId,
        paymentNumber,
        supplierId: numSupplierId,
        supplierName: supplier.name,
        supplierCode: supplier.code,
        supplierPhone: supplier.phone || '',
        supplierAddress: supplier.address || '',
        amount: numAmount,
        paymentMethod: paymentMethod || 'CASH',
        referenceNumber: referenceNumber || '',
        notes: notes || '',
        previousBalance: prevBal,
        newBalance: newBal,
        transactionId,
        paymentDate: formattedDate,
        createdByName: req.user?.fullName || req.user?.username || 'Utilisateur',
        createdAt,
        allocations: validatedAllocations.map((a) => ({
          purchaseId: a.purchaseId,
          purchaseNumber: a.purchaseNumber,
          allocatedAmount: a.amount,
          purchaseTotal: a.purchaseTotal,
        })),
      };
    });

    await logAudit(
      req.user,
      'SUPPLIER_PAYMENT_RECORDED',
      'SUPPLIER_PAYMENT',
      paymentResult.id,
      `Versement fournisseur de ${numAmount} DZD enregistré pour ${paymentResult.supplierName} (${paymentResult.paymentNumber})`
    );

    return sendSuccess(res, paymentResult, 'Versement fournisseur enregistré avec succès', 201);
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

export default router;
