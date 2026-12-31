import { Router, Response } from 'express';
import { query, runTransaction } from '../db/database.js';
import { sendSuccess, sendError } from '../common/response.js';
import { generateCsv, sendCsv, CsvColumn } from '../common/csv.js';
import { authenticate, requireRole, AuthRequest, logAudit } from '../middleware/auth.js';

const router = Router();

function mapSupplierRow(s: any) {
  return {
    id: s.id,
    code: s.code,
    name: s.name,
    phone: s.phone || '',
    email: s.email || '',
    address: s.address || '',
    rc: s.rc || '',
    nif: s.nif || '',
    art: s.art || '',
    activite: s.activite || '',
    nis: s.nis || '',
    numFiscal: s.num_fiscal || '',
    openingBalance: Number(s.opening_balance || 0),
    currentBalance: Number(s.current_balance || 0),
    isDefault: Boolean(s.is_default),
    active: Boolean(s.active),
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  };
}

function getDefaultDateRange(isDefaultSupplier: boolean, reqStartDate?: string, reqEndDate?: string) {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const todayStr = `${yyyy}-${mm}-${dd}`;

  let startDate = reqStartDate?.trim() || undefined;
  let endDate = reqEndDate?.trim() || undefined;

  if (!startDate && !endDate) {
    if (isDefaultSupplier) {
      startDate = todayStr;
      endDate = todayStr;
    } else {
      startDate = `${yyyy}-${mm}-01`;
      endDate = todayStr;
    }
  } else if (!startDate && endDate) {
    startDate = isDefaultSupplier ? endDate : `${yyyy}-${mm}-01`;
  } else if (startDate && !endDate) {
    endDate = todayStr;
  }

  return { startDate: startDate!, endDate: endDate! };
}

function generateSupplierRefundNumber(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `SREF-${yyyy}${mm}${dd}-${rand}`;
}

// GET /api/suppliers - List with search, balance filter, pagination, and optional KPIs
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const search = (req.query.search as string | undefined)?.trim();
    const balanceFilter = req.query.balanceFilter as string | undefined;
    const activeOnly = req.query.activeOnly === 'true' || req.query.activeOnly === undefined;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (activeOnly && req.query.activeOnly !== 'all') {
      whereClauses.push('active = TRUE');
    }

    if (balanceFilter === 'creditors' || balanceFilter === 'debt') {
      whereClauses.push('current_balance > 0');
    } else if (balanceFilter === 'advance') {
      whereClauses.push('current_balance < 0');
    } else if (balanceFilter === 'settled') {
      whereClauses.push('current_balance = 0');
    }

    if (search) {
      const p1 = params.length + 1;
      const p2 = params.length + 2;
      const p3 = params.length + 3;
      const p4 = params.length + 4;
      const p5 = params.length + 5;
      const p6 = params.length + 6;
      whereClauses.push(`(code ILIKE $${p1} OR name ILIKE $${p2} OR phone ILIKE $${p3} OR rc ILIKE $${p4} OR nif ILIKE $${p5} OR art ILIKE $${p6})`);
      const pattern = `%${search}%`;
      params.push(pattern, pattern, pattern, pattern, pattern, pattern);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const skipKpis = req.query.skipKpis === 'true';

    let kpis = undefined;
    if (!skipKpis) {
      const kpiRes = await query(`
        SELECT
          COUNT(*) as total_suppliers,
          COUNT(CASE WHEN current_balance > 0 THEN 1 END) as total_creditors,
          COALESCE(SUM(CASE WHEN current_balance > 0 THEN current_balance ELSE 0 END), 0) as total_debt,
          COALESCE(SUM(CASE WHEN current_balance < 0 THEN ABS(current_balance) ELSE 0 END), 0) as total_advance
        FROM suppliers
        WHERE active = TRUE
      `);
      const kpiRow = kpiRes.rows[0];
      kpis = {
        totalSuppliers: Number(kpiRow.total_suppliers || 0),
        totalCreditors: Number(kpiRow.total_creditors || 0),
        totalDebt: Number(kpiRow.total_debt || 0),
        totalAdvance: Number(kpiRow.total_advance || 0),
      };
    }

    const countRes = await query(`SELECT COUNT(*) as cnt FROM suppliers ${whereSql}`, params);
    const total = Number(countRes.rows[0]?.cnt || 0);

    const selectParams = [...params, limit, offset];
    const limitIdx = selectParams.length - 1;
    const offsetIdx = selectParams.length;

    const suppliersRes = await query(`
      SELECT * FROM suppliers
      ${whereSql}
      ORDER BY is_default DESC, current_balance DESC, name ASC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `, selectParams);

    const items = suppliersRes.rows.map(mapSupplierRow);

    return sendSuccess(res, {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
      kpis,
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/suppliers/kpis - Global summary KPIs
router.get('/kpis', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const kpiRes = await query(`
      SELECT
        COUNT(*) as total_suppliers,
        COUNT(CASE WHEN current_balance > 0 THEN 1 END) as total_creditors,
        COALESCE(SUM(CASE WHEN current_balance > 0 THEN current_balance ELSE 0 END), 0) as total_debt,
        COALESCE(SUM(CASE WHEN current_balance < 0 THEN ABS(current_balance) ELSE 0 END), 0) as total_advance
      FROM suppliers
      WHERE active = TRUE
    `);
    const r = kpiRes.rows[0];
    return sendSuccess(res, {
      totalSuppliers: Number(r.total_suppliers || 0),
      totalCreditors: Number(r.total_creditors || 0),
      totalDebt: Number(r.total_debt || 0),
      totalAdvance: Number(r.total_advance || 0),
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/suppliers/export/csv - Export supplier directory as CSV
router.get('/export/csv', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const search = (req.query.search as string | undefined)?.trim();
    const balanceFilter = req.query.balanceFilter as string | undefined;
    const activeOnly = req.query.activeOnly === 'true' || req.query.activeOnly === undefined;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (activeOnly && req.query.activeOnly !== 'all') {
      whereClauses.push('active = TRUE');
    }

    if (balanceFilter === 'creditors' || balanceFilter === 'debt') {
      whereClauses.push('current_balance > 0');
    } else if (balanceFilter === 'advance') {
      whereClauses.push('current_balance < 0');
    } else if (balanceFilter === 'settled') {
      whereClauses.push('current_balance = 0');
    }

    if (search) {
      const p1 = params.length + 1;
      const p2 = params.length + 2;
      const p3 = params.length + 3;
      const p4 = params.length + 4;
      const p5 = params.length + 5;
      const p6 = params.length + 6;
      whereClauses.push(`(code ILIKE $${p1} OR name ILIKE $${p2} OR phone ILIKE $${p3} OR rc ILIKE $${p4} OR nif ILIKE $${p5} OR art ILIKE $${p6})`);
      const pattern = `%${search}%`;
      params.push(pattern, pattern, pattern, pattern, pattern, pattern);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const result = await query(`
      SELECT * FROM suppliers
      ${whereSql}
      ORDER BY is_default DESC, current_balance DESC, name ASC
    `, params);

    const columns: CsvColumn[] = [
      { header: 'Code', key: 'code' },
      { header: 'Fournisseur', key: 'name' },
      { header: 'Téléphone', key: 'phone' },
      { header: 'Email', key: 'email' },
      { header: 'Adresse', key: 'address' },
      { header: 'RC', key: 'rc' },
      { header: 'NIF', key: 'nif' },
      { header: 'ART', key: 'art' },
      { header: 'NIS', key: 'nis' },
      { header: 'Solde Actuel (DZD)', key: 'current_balance' },
      {
        header: 'Statut Solde',
        format: (s) => {
          const bal = Number(s.current_balance || 0);
          return bal > 0 ? 'Dette fournisseur' : bal < 0 ? 'Avance disponible' : 'Soldé';
        },
      },
      { header: 'Actif', format: (s) => (s.active ? 'Oui' : 'Non') },
    ];

    const csv = generateCsv(columns, result.rows);
    const dateStr = new Date().toISOString().split('T')[0];
    return sendCsv(res, `fournisseurs_${dateStr}.csv`, csv);
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/suppliers/:id - Supplier details + statistics
router.get('/:id', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const supplierRes = await query('SELECT * FROM suppliers WHERE id = $1', [id]);
    const supplier = supplierRes.rows[0];
    if (!supplier) {
      return sendError(res, `Fournisseur introuvable avec l'id ${id}`, 404);
    }

    const statsRes = await query(`
      SELECT
        COUNT(p.id) as purchases_count,
        COALESCE(SUM(p.total_amount), 0) as total_purchased,
        COALESCE(SUM(p.paid_amount), 0) as total_paid,
        COUNT(CASE WHEN p.payment_status IN ('UNPAID', 'PARTIALLY_PAID') AND p.status = 'COMPLETED' THEN 1 END) as open_purchases_count
      FROM purchases p
      WHERE p.supplier_id = $1 AND p.status = 'COMPLETED'
    `, [id]);

    const stats = statsRes.rows[0];

    return sendSuccess(res, {
      ...mapSupplierRow(supplier),
      stats: {
        purchasesCount: Number(stats.purchases_count || 0),
        totalPurchased: Number(stats.total_purchased || 0),
        totalPaid: Number(stats.total_paid || 0),
        openPurchasesCount: Number(stats.open_purchases_count || 0),
      },
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// POST /api/suppliers - Create new supplier (only name is required)
router.post('/', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req: AuthRequest, res: Response) => {
  try {
    const { code, name, phone, email, address, rc, nif, art, activite, nis, numFiscal, openingBalance } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      return sendError(res, 'Le nom du fournisseur est obligatoire', 400);
    }

    const cleanRc = rc ? String(rc).trim() : null;
    const cleanArt = art ? String(art).trim() : null;
    const cleanNif = nif ? String(nif).trim() : null;
    const cleanActivite = activite ? String(activite).trim() : null;
    const cleanNis = nis ? String(nis).trim() : null;
    const cleanNumFiscal = numFiscal ? String(numFiscal).trim() : null;
    const opBal = Number(openingBalance) || 0.0;

    const result = await runTransaction(async (dbClient) => {
      let supplierCode = code ? String(code).trim() : '';
      let newSupplier: any;

      if (!supplierCode) {
        const nextIdRes = await dbClient.query("SELECT nextval(pg_get_serial_sequence('suppliers', 'id')) as next_id");
        const nextId = nextIdRes.rows[0].next_id;
        supplierCode = `FRN-${String(nextId).padStart(4, '0')}`;

        const insertRes = await dbClient.query(`
          INSERT INTO suppliers (
            id, code, name, phone, email, address, rc, nif, art, activite, nis, num_fiscal,
            opening_balance, current_balance, is_default, active
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13, FALSE, TRUE)
          RETURNING *
        `, [nextId, supplierCode, name.trim(), phone || '', email || '', address || '', cleanRc, cleanNif, cleanArt, cleanActivite, cleanNis, cleanNumFiscal, opBal]);
        newSupplier = insertRes.rows[0];
      } else {
        const existing = await dbClient.query('SELECT id FROM suppliers WHERE code = $1', [supplierCode]);
        if (existing.rowCount && existing.rowCount > 0) {
          throw new Error(`Un fournisseur avec le code ${supplierCode} existe déjà`);
        }

        const insertRes = await dbClient.query(`
          INSERT INTO suppliers (
            code, name, phone, email, address, rc, nif, art, activite, nis, num_fiscal,
            opening_balance, current_balance, is_default, active
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, FALSE, TRUE)
          RETURNING *
        `, [supplierCode, name.trim(), phone || '', email || '', address || '', cleanRc, cleanNif, cleanArt, cleanActivite, cleanNis, cleanNumFiscal, opBal]);
        newSupplier = insertRes.rows[0];
      }

      if (opBal !== 0) {
        // Account 401: positive balance = debt owed to supplier (CREDIT); negative = advance (DEBIT)
        const credit = opBal > 0 ? opBal : 0;
        const debit = opBal < 0 ? Math.abs(opBal) : 0;
        await dbClient.query(`
          INSERT INTO supplier_transactions (
            supplier_id, type, reference_type, reference_id,
            debit, credit, running_balance, description, transaction_date, created_by, created_at
          ) VALUES ($1, 'OPENING_BALANCE', 'SUPPLIER', $1, $2, $3, $4, 'Solde d''ouverture initial', NOW(), $5, NOW())
        `, [newSupplier.id, debit, credit, opBal, req.user?.id || 1]);
      }

      return newSupplier;
    });

    await logAudit(req.user, 'SUPPLIER_CREATED', 'SUPPLIER', result.id, `Création fournisseur ${result.name} (${result.code})`);
    return sendSuccess(res, mapSupplierRow(result), 'Fournisseur créé avec succès', 201);
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// PUT /api/suppliers/:id - Update supplier master info
router.put('/:id', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { name, phone, email, address, rc, nif, art, activite, nis, numFiscal, active } = req.body;

    const currentRes = await query('SELECT * FROM suppliers WHERE id = $1', [id]);
    const current = currentRes.rows[0];
    if (!current) {
      return sendError(res, `Fournisseur introuvable avec l'id ${id}`, 404);
    }

    if (current.is_default && active === false) {
      return sendError(res, 'Impossible de désactiver le fournisseur par défaut (FRN-DIVERS)', 400);
    }

    const updatedName = name !== undefined ? String(name).trim() : current.name;
    if (!updatedName) {
      return sendError(res, 'Le nom du fournisseur est obligatoire', 400);
    }

    const updatedPhone = phone !== undefined ? phone : current.phone;
    const updatedEmail = email !== undefined ? email : current.email;
    const updatedAddress = address !== undefined ? address : current.address;
    const updatedRc = rc !== undefined ? (rc ? String(rc).trim() : null) : current.rc;
    const updatedNif = nif !== undefined ? (nif ? String(nif).trim() : null) : current.nif;
    const updatedArt = art !== undefined ? (art ? String(art).trim() : null) : current.art;
    const updatedActivite = activite !== undefined ? (activite ? String(activite).trim() : null) : current.activite;
    const updatedNis = nis !== undefined ? (nis ? String(nis).trim() : null) : current.nis;
    const updatedNumFiscal = numFiscal !== undefined ? (numFiscal ? String(numFiscal).trim() : null) : current.num_fiscal;
    const updatedActive = active !== undefined ? Boolean(active) : Boolean(current.active);

    const updateRes = await query(`
      UPDATE suppliers
      SET name = $1, phone = $2, email = $3, address = $4, rc = $5, nif = $6, art = $7, activite = $8, nis = $9, num_fiscal = $10, active = $11, updated_at = NOW()
      WHERE id = $12
      RETURNING *
    `, [updatedName, updatedPhone, updatedEmail, updatedAddress, updatedRc, updatedNif, updatedArt, updatedActivite, updatedNis, updatedNumFiscal, updatedActive, id]);

    const updated = updateRes.rows[0];
    await logAudit(req.user, 'SUPPLIER_UPDATED', 'SUPPLIER', id, `Mise à jour fournisseur ${updatedName} (${current.code})`);
    return sendSuccess(res, mapSupplierRow(updated), 'Fournisseur mis à jour avec succès');
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// GET /api/suppliers/:id/statement - Statement of Account (Extrait de Compte Fournisseur, Account 401)
router.get('/:id/statement', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;

    const supplierRes = await query('SELECT * FROM suppliers WHERE id = $1', [id]);
    const supplier = supplierRes.rows[0];
    if (!supplier) {
      return sendError(res, `Fournisseur introuvable avec l'id ${id}`, 404);
    }

    const { startDate, endDate } = getDefaultDateRange(
      Boolean(supplier.is_default),
      req.query.startDate as string,
      req.query.endDate as string
    );

    let periodOpeningBalance = 0;
    if (startDate) {
      const priorRes = await query(`
        SELECT COALESCE(SUM(credit) - SUM(debit), 0) as prior_balance
        FROM supplier_transactions
        WHERE supplier_id = $1 AND transaction_date < $2
      `, [id, `${startDate} 00:00:00`]);
      periodOpeningBalance = Number(priorRes.rows[0]?.prior_balance || 0);
    }

    const periodFilterParams: any[] = [id, `${startDate} 00:00:00`, `${endDate} 23:59:59`];
    const periodWhere = 't.supplier_id = $1 AND t.transaction_date >= $2 AND t.transaction_date <= $3';

    const periodTotalsRes = await query(`
      SELECT
        COUNT(*) as total_count,
        COALESCE(SUM(t.debit), 0) as period_debit,
        COALESCE(SUM(t.credit), 0) as period_credit
      FROM supplier_transactions t
      WHERE ${periodWhere}
    `, periodFilterParams);

    const totalRecords = Number(periodTotalsRes.rows[0]?.total_count || 0);
    const totalDebit = Number(periodTotalsRes.rows[0]?.period_debit || 0);
    const totalCredit = Number(periodTotalsRes.rows[0]?.period_credit || 0);
    const closingBalance = periodOpeningBalance + totalCredit - totalDebit;

    let pageStartingRunning = periodOpeningBalance;
    if (offset > 0 && totalRecords > 0) {
      const offsetParams = [...periodFilterParams, offset];
      const offsetParamIdx = offsetParams.length;
      const offsetRes = await query(`
        SELECT COALESCE(SUM(credit) - SUM(debit), 0) as offset_net
        FROM (
          SELECT t.debit, t.credit
          FROM supplier_transactions t
          WHERE ${periodWhere}
          ORDER BY t.transaction_date ASC, t.id ASC
          LIMIT $${offsetParamIdx}
        ) prior_slice
      `, offsetParams);
      pageStartingRunning += Number(offsetRes.rows[0]?.offset_net || 0);
    }

    const sliceParams = [...periodFilterParams, limit, offset];
    const limitIdx = sliceParams.length - 1;
    const offsetIdx = sliceParams.length;

    const txSql = `
      SELECT t.*, u.full_name as created_by_name
      FROM supplier_transactions t
      JOIN users u ON t.created_by = u.id
      WHERE ${periodWhere}
      ORDER BY t.transaction_date ASC, t.id ASC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `;

    const txRes = await query(txSql, sliceParams);

    let currentPeriodRunning = pageStartingRunning;
    const transactions = txRes.rows.map((row) => {
      const debit = Number(row.debit);
      const credit = Number(row.credit);
      currentPeriodRunning = currentPeriodRunning + credit - debit;

      return {
        id: row.id,
        supplierId: row.supplier_id,
        type: row.type,
        referenceType: row.reference_type,
        referenceId: row.reference_id,
        debit,
        credit,
        runningBalance: currentPeriodRunning,
        storedRunningBalance: Number(row.running_balance),
        description: row.description,
        transactionDate: row.transaction_date,
        createdById: row.created_by,
        createdByName: row.created_by_name,
        createdAt: row.created_at,
      };
    });

    return sendSuccess(res, {
      supplier: mapSupplierRow(supplier),
      filter: {
        startDate: startDate || null,
        endDate: endDate || null,
      },
      periodOpeningBalance,
      totalDebit,
      totalCredit,
      closingBalance,
      currentTotalBalance: Number(supplier.current_balance),
      pagination: {
        page,
        limit,
        total: totalRecords,
        totalPages: Math.ceil(totalRecords / limit) || 1,
      },
      transactions,
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/suppliers/:id/statement/csv - Statement CSV Export
router.get('/:id/statement/csv', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);

    const supplierRes = await query('SELECT * FROM suppliers WHERE id = $1', [id]);
    const supplier = supplierRes.rows[0];
    if (!supplier) {
      return sendError(res, `Fournisseur introuvable avec l'id ${id}`, 404);
    }

    const { startDate, endDate } = getDefaultDateRange(
      Boolean(supplier.is_default),
      req.query.startDate as string,
      req.query.endDate as string
    );

    let periodOpeningBalance = 0;
    if (startDate) {
      const priorRes = await query(`
        SELECT COALESCE(SUM(credit) - SUM(debit), 0) as prior_balance
        FROM supplier_transactions
        WHERE supplier_id = $1 AND transaction_date < $2
      `, [id, `${startDate} 00:00:00`]);
      periodOpeningBalance = Number(priorRes.rows[0]?.prior_balance || 0);
    }

    const txRes = await query(`
      SELECT t.*
      FROM supplier_transactions t
      WHERE t.supplier_id = $1 AND t.transaction_date >= $2 AND t.transaction_date <= $3
      ORDER BY t.transaction_date ASC, t.id ASC
    `, [id, `${startDate} 00:00:00`, `${endDate} 23:59:59`]);

    let currentBalance = periodOpeningBalance;
    const rows = txRes.rows.map((row) => {
      const debit = Number(row.debit);
      const credit = Number(row.credit);
      currentBalance = currentBalance + credit - debit;
      return {
        date: new Date(row.transaction_date).toISOString().split('T')[0],
        type: row.type,
        reference: row.reference_type ? `${row.reference_type} #${row.reference_id || ''}` : '',
        description: row.description,
        debit,
        credit,
        balance: currentBalance,
      };
    });

    const columns: CsvColumn[] = [
      { header: 'Date', key: 'date' },
      { header: 'Type', key: 'type' },
      { header: 'Référence', key: 'reference' },
      { header: 'Libellé', key: 'description' },
      { header: 'Débit / Payé (DZD)', key: 'debit' },
      { header: 'Crédit / Achat (DZD)', key: 'credit' },
      { header: 'Solde Progressif (DZD)', key: 'balance' },
    ];

    const csv = generateCsv(columns, rows);
    const sanitizedCode = supplier.code.replace(/[^a-zA-Z0-9_-]/g, '');
    const dateStr = new Date().toISOString().split('T')[0];
    return sendCsv(res, `extrait_fournisseur_${sanitizedCode}_${dateStr}.csv`, csv);
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/suppliers/:id/purchases - Purchases history for this supplier
router.get('/:id/purchases', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;

    const whereClauses: string[] = ['p.supplier_id = $1'];
    const params: any[] = [id];

    if (startDate) {
      params.push(`${startDate} 00:00:00`);
      whereClauses.push(`COALESCE(p.purchase_date, p.created_at) >= $${params.length}`);
    }
    if (endDate) {
      params.push(`${endDate} 23:59:59`);
      whereClauses.push(`COALESCE(p.purchase_date, p.created_at) <= $${params.length}`);
    }

    const whereSql = whereClauses.join(' AND ');

    const countRes = await query(`SELECT COUNT(*) as count FROM purchases p WHERE ${whereSql}`, params);
    const total = Number(countRes.rows[0]?.count || 0);

    const selectParams = [...params, limit, offset];
    const limitIdx = selectParams.length - 1;
    const offsetIdx = selectParams.length;

    const purchasesRes = await query(`
      SELECT p.id, p.purchase_number, p.supplier_invoice_number,
             p.total_amount, p.paid_amount, p.advance_deducted, p.payment_status, p.status,
             p.notes, COALESCE(p.purchase_date, p.created_at) as purchase_date,
             p.confirmed_at, p.received_at, p.created_at
      FROM purchases p
      WHERE ${whereSql}
      ORDER BY COALESCE(p.purchase_date, p.created_at) DESC, p.id DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `, selectParams);

    const items = purchasesRes.rows.map((p) => {
      const isPreReception = p.status === 'PENDING' || p.status === 'CONFIRMED';
      return {
        id: p.id,
        purchaseNumber: p.purchase_number,
        supplierInvoiceNumber: p.supplier_invoice_number || '',
        totalAmount: Number(p.total_amount),
        paidAmount: Number(p.paid_amount || 0),
        advanceDeducted: Number(p.advance_deducted || 0),
        remainingAmount: isPreReception ? 0 : Math.max(0, Number(p.total_amount) - Number(p.paid_amount || 0)),
        paymentStatus: p.payment_status || (isPreReception ? 'NOT_DUE' : (Number(p.paid_amount) >= Number(p.total_amount) ? 'PAID' : 'UNPAID')),
        status: p.status,
        notes: p.notes || '',
        purchaseDate: p.purchase_date,
        confirmedAt: p.confirmed_at || null,
        receivedAt: p.received_at || null,
        createdAt: p.created_at,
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
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/suppliers/:id/payments - Payments history for this supplier
router.get('/:id/payments', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;

    const whereClauses: string[] = ['sp.supplier_id = $1'];
    const params: any[] = [id];

    if (startDate) {
      params.push(`${startDate} 00:00:00`);
      whereClauses.push(`sp.payment_date >= $${params.length}`);
    }
    if (endDate) {
      params.push(`${endDate} 23:59:59`);
      whereClauses.push(`sp.payment_date <= $${params.length}`);
    }

    const whereSql = whereClauses.join(' AND ');

    const countRes = await query(`SELECT COUNT(*) as count FROM supplier_payments sp WHERE ${whereSql}`, params);
    const total = Number(countRes.rows[0]?.count || 0);

    const selectParams = [...params, limit, offset];
    const limitIdx = selectParams.length - 1;
    const offsetIdx = selectParams.length;

    const paymentsRes = await query(`
      SELECT sp.*, u.full_name as created_by_name,
             st.running_balance as snapshot_running_balance
      FROM supplier_payments sp
      JOIN users u ON sp.created_by = u.id
      LEFT JOIN supplier_transactions st ON sp.transaction_id = st.id
      WHERE ${whereSql}
      ORDER BY sp.payment_date DESC, sp.id DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `, selectParams);

    const paymentIds = paymentsRes.rows.map((p) => p.id);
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

    const items = paymentsRes.rows.map((p) => {
      const amt = Number(p.amount);
      const snapNew = p.snapshot_running_balance !== null && p.snapshot_running_balance !== undefined
        ? Number(p.snapshot_running_balance)
        : null;
      return {
        id: p.id,
        paymentNumber: p.payment_number,
        supplierId: p.supplier_id,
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
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// POST /api/suppliers/:id/adjustment - Manual balance adjustment (ADMIN / MANAGER only)
router.post('/:id/adjustment', authenticate, requireRole('ADMIN', 'MANAGER'), async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { amount, direction, description } = req.body;
    const numAmount = Number(amount);
    if (!numAmount || isNaN(numAmount) || numAmount <= 0) {
      return sendError(res, "Le montant de l'ajustement doit être strictement positif", 400);
    }
    if (!direction || (direction !== 'DEBIT' && direction !== 'CREDIT')) {
      return sendError(res, 'La direction doit être CREDIT (augmente la dette fournisseur) ou DEBIT (diminue la dette fournisseur)', 400);
    }
    if (!description || typeof description !== 'string' || !description.trim()) {
      return sendError(res, 'Un motif détaillé est obligatoire pour tout ajustement de solde', 400);
    }

    const result = await runTransaction(async (dbClient) => {
      const lockRes = await dbClient.query('SELECT id, name, code, current_balance, is_default FROM suppliers WHERE id = $1 FOR UPDATE', [id]);
      const current = lockRes.rows[0];
      if (!current) {
        throw new Error(`Fournisseur introuvable avec l'id ${id}`);
      }
      if (current.is_default) {
        throw new Error("Impossible d'ajuster le solde pour le Fournisseur Divers / Comptant (FRN-DIVERS).");
      }

      const prevBal = Number(current.current_balance || 0);
      const debit = direction === 'DEBIT' ? numAmount : 0;
      const credit = direction === 'CREDIT' ? numAmount : 0;
      // Account 401: credit increases debt owed, debit decreases debt owed
      const newBal = prevBal + credit - debit;

      const txRes = await dbClient.query(`
        INSERT INTO supplier_transactions (
          supplier_id, type, reference_type, reference_id,
          debit, credit, running_balance, description, transaction_date, created_by, created_at
        ) VALUES ($1, 'ADJUSTMENT', 'MANUAL_ADJUSTMENT', NULL, $2, $3, $4, $5, NOW(), $6, NOW())
        RETURNING id
      `, [id, debit, credit, newBal, description.trim(), req.user?.id || 1]);

      await dbClient.query('UPDATE suppliers SET current_balance = $1, updated_at = NOW() WHERE id = $2', [newBal, id]);

      return {
        transactionId: txRes.rows[0].id,
        previousBalance: prevBal,
        newBalance: newBal,
        debit,
        credit,
      };
    });

    await logAudit(
      req.user,
      'SUPPLIER_BALANCE_ADJUSTED',
      'SUPPLIER',
      id,
      `Ajustement de solde pour fournisseur #${id} (${direction} ${numAmount} DZD) : ${description.trim()}`
    );

    return sendSuccess(res, result, 'Ajustement de solde enregistré avec succès');
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// POST /api/suppliers/:id/refund - Process supplier advance cash refund
router.post('/:id/refund', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { amount, notes } = req.body;
    const numAmount = Number(amount);

    if (!id || isNaN(id)) {
      return sendError(res, 'ID fournisseur invalide', 400);
    }
    if (!numAmount || isNaN(numAmount) || numAmount <= 0) {
      return sendError(res, 'Le montant du remboursement doit être strictement supérieur à 0', 400);
    }

    const result = await runTransaction(async (dbClient) => {
      const lockRes = await dbClient.query(
        'SELECT id, name, code, phone, address, current_balance, is_default, active FROM suppliers WHERE id = $1 FOR UPDATE',
        [id]
      );
      const supplier = lockRes.rows[0];
      if (!supplier) {
        throw new Error(`Fournisseur introuvable avec l'id ${id}`);
      }
      if (supplier.is_default) {
        throw new Error("Impossible d'enregistrer un remboursement d'avance pour le Fournisseur Divers / Comptant (FRN-DIVERS).");
      }
      if (!supplier.active) {
        throw new Error(`Le fournisseur ${supplier.name} est inactif.`);
      }

      const prevBal = Number(supplier.current_balance || 0);
      if (prevBal >= 0) {
        throw new Error(`Ce fournisseur ne dispose d'aucune avance disponible à rembourser (solde actuel: ${prevBal.toFixed(2)} DA).`);
      }

      const availableAdvance = Math.abs(prevBal);
      if (numAmount > availableAdvance + 0.001) {
        throw new Error(`Le montant du remboursement (${numAmount.toFixed(2)} DA) dépasse l'avance disponible (${availableAdvance.toFixed(2)} DA).`);
      }

      const refundNumber = generateSupplierRefundNumber();
      // Account 401: refunding an advance (negative balance) posts a CREDIT, moving balance toward 0
      const newBal = prevBal + numAmount;

      const cleanNotes = typeof notes === 'string' ? notes.trim() : '';
      const refundRes = await dbClient.query(`
        INSERT INTO supplier_refunds (
          refund_number, supplier_id, amount, refund_method, notes, created_by, created_at
        ) VALUES ($1, $2, $3, 'CASH', $4, $5, NOW())
        RETURNING id, created_at
      `, [refundNumber, id, numAmount, cleanNotes, req.user?.id || 1]);

      const refundId = refundRes.rows[0].id;
      const createdAt = refundRes.rows[0].created_at;

      const txDesc = `Remboursement d'avance fournisseur en espèces [${refundNumber}]${cleanNotes ? ' - ' + cleanNotes : ''}`;
      const txRes = await dbClient.query(`
        INSERT INTO supplier_transactions (
          supplier_id, type, reference_type, reference_id,
          debit, credit, running_balance, description, transaction_date, created_by, created_at
        ) VALUES ($1, 'REFUND', 'SUPPLIER_REFUND', $2, 0, $3, $4, $5, NOW(), $6, NOW())
        RETURNING id
      `, [id, refundId, numAmount, newBal, txDesc, req.user?.id || 1]);

      const transactionId = txRes.rows[0].id;

      await dbClient.query('UPDATE supplier_refunds SET transaction_id = $1 WHERE id = $2', [transactionId, refundId]);
      await dbClient.query('UPDATE suppliers SET current_balance = $1, updated_at = NOW() WHERE id = $2', [newBal, id]);

      return {
        id: refundId,
        refundNumber,
        supplierId: id,
        supplierName: supplier.name,
        supplierCode: supplier.code,
        supplierPhone: supplier.phone || '',
        supplierAddress: supplier.address || '',
        amount: numAmount,
        refundMethod: 'CASH',
        notes: cleanNotes,
        transactionId,
        priorBalance: prevBal,
        previousBalance: prevBal,
        newBalance: newBal,
        availableAdvanceBefore: availableAdvance,
        availableAdvanceAfter: Math.abs(Math.min(0, newBal)),
        createdById: req.user?.id || 1,
        createdByName: req.user?.fullName || req.user?.username || 'Utilisateur',
        createdAt,
      };
    });

    await logAudit(
      req.user,
      'SUPPLIER_ADVANCE_REFUND',
      'SUPPLIER_REFUND',
      result.id,
      `Remboursement d'avance fournisseur en espèces de ${numAmount} DA pour fournisseur #${id} (${result.supplierName}) - ${result.refundNumber}`
    );

    return sendSuccess(res, result, `Remboursement d'avance de ${numAmount.toFixed(2)} DA enregistré avec succès`, 201);
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// GET /api/suppliers/:id/refunds - List all refunds for a supplier
router.get('/:id/refunds', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!id || isNaN(id)) {
      return sendError(res, 'ID fournisseur invalide', 400);
    }

    const refundsRes = await query(`
      SELECT
        sr.*,
        s.name as supplier_name, s.code as supplier_code, s.phone as supplier_phone, s.address as supplier_address,
        u.full_name as created_by_name,
        st.running_balance as snapshot_running_balance
      FROM supplier_refunds sr
      JOIN suppliers s ON sr.supplier_id = s.id
      JOIN users u ON sr.created_by = u.id
      LEFT JOIN supplier_transactions st ON sr.transaction_id = st.id
      WHERE sr.supplier_id = $1
      ORDER BY sr.created_at DESC, sr.id DESC
    `, [id]);

    const items = refundsRes.rows.map((r) => {
      const snapRunning = r.snapshot_running_balance !== null && r.snapshot_running_balance !== undefined
        ? Number(r.snapshot_running_balance)
        : null;
      const amt = Number(r.amount);
      return {
        id: r.id,
        refundNumber: r.refund_number,
        supplierId: r.supplier_id,
        supplierName: r.supplier_name,
        supplierCode: r.supplier_code,
        supplierPhone: r.supplier_phone || '',
        supplierAddress: r.supplier_address || '',
        amount: amt,
        refundMethod: r.refund_method,
        notes: r.notes || '',
        transactionId: r.transaction_id,
        priorBalance: snapRunning !== null ? snapRunning - amt : null,
        newBalance: snapRunning,
        createdById: r.created_by,
        createdByName: r.created_by_name,
        createdAt: r.created_at,
      };
    });

    return sendSuccess(res, items);
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/suppliers/:id/refunds/:refundId - Single refund details for Bon de Décharge
router.get('/:id/refunds/:refundId', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const refundId = Number(req.params.refundId);

    const refundRes = await query(`
      SELECT
        sr.*,
        s.name as supplier_name, s.code as supplier_code, s.phone as supplier_phone, s.address as supplier_address,
        u.full_name as created_by_name,
        st.running_balance as snapshot_running_balance
      FROM supplier_refunds sr
      JOIN suppliers s ON sr.supplier_id = s.id
      JOIN users u ON sr.created_by = u.id
      LEFT JOIN supplier_transactions st ON sr.transaction_id = st.id
      WHERE sr.id = $1 AND sr.supplier_id = $2
    `, [refundId, id]);

    const r = refundRes.rows[0];
    if (!r) {
      return sendError(res, `Remboursement introuvable avec l'id ${refundId}`, 404);
    }

    const snapRunning = r.snapshot_running_balance !== null && r.snapshot_running_balance !== undefined
      ? Number(r.snapshot_running_balance)
      : null;
    const amount = Number(r.amount);
    const priorBal = snapRunning !== null ? snapRunning - amount : null;

    return sendSuccess(res, {
      id: r.id,
      refundNumber: r.refund_number,
      supplierId: r.supplier_id,
      supplierName: r.supplier_name,
      supplierCode: r.supplier_code,
      supplierPhone: r.supplier_phone || '',
      supplierAddress: r.supplier_address || '',
      amount,
      refundMethod: r.refund_method,
      notes: r.notes || '',
      transactionId: r.transaction_id,
      priorBalance: priorBal,
      newBalance: snapRunning,
      createdById: r.created_by,
      createdByName: r.created_by_name,
      createdAt: r.created_at,
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

export default router;
