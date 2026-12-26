import { Router, Response } from 'express';
import { query, runTransaction } from '../db/database.js';
import { sendSuccess, sendError } from '../common/response.js';
import { generateCsv, sendCsv, CsvColumn } from '../common/csv.js';
import { authenticate, requireRole, AuthRequest, logAudit } from '../middleware/auth.js';
import { analyzeClientImports, RawImportRow } from '../services/client-import.service.js';

const router = Router();

function mapClientRow(c: any) {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    phone: c.phone || '',
    email: c.email || '',
    address: c.address || '',
    rc: c.rc || '',
    nif: c.nif || '',
    art: c.art || '',
    activite: c.activite || '',
    nis: c.nis || '',
    numFiscal: c.num_fiscal || '',
    openingBalance: Number(c.opening_balance || 0),
    currentBalance: Number(c.current_balance || 0),
    isDefault: Boolean(c.is_default),
    active: Boolean(c.active),
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  };
}

// GET /api/clients - List with search, filtering, and summary KPIs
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

    if (balanceFilter === 'debtors') {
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
          COUNT(*) as total_clients,
          COUNT(CASE WHEN current_balance > 0 THEN 1 END) as total_debtors,
          COALESCE(SUM(CASE WHEN current_balance > 0 THEN current_balance ELSE 0 END), 0) as total_debt,
          COALESCE(SUM(CASE WHEN current_balance < 0 THEN ABS(current_balance) ELSE 0 END), 0) as total_advance
        FROM clients
        WHERE active = TRUE
      `);
      const kpiRow = kpiRes.rows[0];
      kpis = {
        totalClients: Number(kpiRow.total_clients || 0),
        totalDebtors: Number(kpiRow.total_debtors || 0),
        totalDebt: Number(kpiRow.total_debt || 0),
        totalAdvance: Number(kpiRow.total_advance || 0),
      };
    }

    const countRes = await query(`SELECT COUNT(*) as cnt FROM clients ${whereSql}`, params);
    const total = Number(countRes.rows[0]?.cnt || 0);

    const selectParams = [...params, limit, offset];
    const limitIdx = selectParams.length - 1;
    const offsetIdx = selectParams.length;

    const clientsRes = await query(`
      SELECT * FROM clients
      ${whereSql}
      ORDER BY is_default DESC, current_balance DESC, name ASC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `, selectParams);

    const items = clientsRes.rows.map(mapClientRow);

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

// GET /api/clients/kpis - Global summary KPIs
router.get('/kpis', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const kpiRes = await query(`
      SELECT
        COUNT(*) as total_clients,
        COUNT(CASE WHEN current_balance > 0 THEN 1 END) as total_debtors,
        COALESCE(SUM(CASE WHEN current_balance > 0 THEN current_balance ELSE 0 END), 0) as total_debt,
        COALESCE(SUM(CASE WHEN current_balance < 0 THEN ABS(current_balance) ELSE 0 END), 0) as total_advance
      FROM clients
      WHERE active = TRUE
    `);
    const r = kpiRes.rows[0];
    return sendSuccess(res, {
      totalClients: Number(r.total_clients || 0),
      totalDebtors: Number(r.total_debtors || 0),
      totalDebt: Number(r.total_debt || 0),
      totalAdvance: Number(r.total_advance || 0),
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/clients/:id - Client details + statistics
router.get('/:id', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const clientRes = await query('SELECT * FROM clients WHERE id = $1', [id]);
    const client = clientRes.rows[0];
    if (!client) {
      return sendError(res, `Client not found with id ${id}`, 404);
    }

    const statsRes = await query(`
      SELECT
        COUNT(s.id) as sales_count,
        COALESCE(SUM(s.total_amount), 0) as total_invoiced,
        COALESCE(SUM(s.paid_amount), 0) as total_paid,
        COUNT(CASE WHEN s.payment_status IN ('UNPAID', 'PARTIALLY_PAID') AND s.status != 'CANCELLED' THEN 1 END) as open_invoices_count
      FROM sales s
      WHERE s.client_id = $1 AND s.status != 'CANCELLED'
    `, [id]);

    const stats = statsRes.rows[0];

    return sendSuccess(res, {
      ...mapClientRow(client),
      stats: {
        salesCount: Number(stats.sales_count || 0),
        totalInvoiced: Number(stats.total_invoiced || 0),
        totalPaid: Number(stats.total_paid || 0),
        openInvoicesCount: Number(stats.open_invoices_count || 0),
      },
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// POST /api/clients - Create new client
router.post('/', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const { code, name, phone, email, address, rc, nif, art, activite, nis, numFiscal, openingBalance } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      return sendError(res, 'Le nom du client est obligatoire', 400);
    }
    if (!rc || typeof rc !== 'string' || !rc.trim()) {
      return sendError(res, 'Le Registre de Commerce (RC) est obligatoire', 400);
    }
    if (!art || typeof art !== 'string' || !art.trim()) {
      return sendError(res, "Le Numéro d'Article d'imposition (ART) est obligatoire", 400);
    }

    const cleanRc = rc.trim();
    const cleanArt = art.trim();
    const cleanNif = nif ? String(nif).trim() : null;
    const cleanActivite = activite ? String(activite).trim() : null;
    const cleanNis = nis ? String(nis).trim() : null;
    const cleanNumFiscal = numFiscal ? String(numFiscal).trim() : null;
    const opBal = Number(openingBalance) || 0.0;

    const result = await runTransaction(async (dbClient) => {
      let clientCode = code ? code.trim() : '';
      if (!clientCode) {
        const nextIdRes = await dbClient.query("SELECT nextval(pg_get_serial_sequence('clients', 'id')) as next_id");
        const nextId = nextIdRes.rows[0].next_id;
        clientCode = `CLT-${String(nextId).padStart(4, '0')}`;

        const insertRes = await dbClient.query(`
          INSERT INTO clients (
            id, code, name, phone, email, address, rc, nif, art, activite, nis, num_fiscal,
            opening_balance, current_balance, is_default, active
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13, FALSE, TRUE)
          RETURNING *
        `, [nextId, clientCode, name.trim(), phone || '', email || '', address || '', cleanRc, cleanNif, cleanArt, cleanActivite, cleanNis, cleanNumFiscal, opBal]);
        const newClient = insertRes.rows[0];

        if (opBal !== 0) {
          const debit = opBal > 0 ? opBal : 0;
          const credit = opBal < 0 ? Math.abs(opBal) : 0;
          await dbClient.query(`
            INSERT INTO client_transactions (
              client_id, type, reference_type, reference_id,
              debit, credit, running_balance, description, transaction_date, created_by, created_at
            ) VALUES ($1, 'OPENING_BALANCE', 'CLIENT', $1, $2, $3, $4, 'Solde d''ouverture initial', NOW(), $5, NOW())
          `, [newClient.id, debit, credit, opBal, req.user?.id || 1]);
        }

        return newClient;
      } else {
        const existing = await dbClient.query('SELECT id FROM clients WHERE code = $1', [clientCode]);
        if (existing.rowCount && existing.rowCount > 0) {
          throw new Error(`Un client avec le code ${clientCode} existe déjà`);
        }

        const insertRes = await dbClient.query(`
          INSERT INTO clients (
            code, name, phone, email, address, rc, nif, art, activite, nis, num_fiscal,
            opening_balance, current_balance, is_default, active
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, FALSE, TRUE)
          RETURNING *
        `, [clientCode, name.trim(), phone || '', email || '', address || '', cleanRc, cleanNif, cleanArt, cleanActivite, cleanNis, cleanNumFiscal, opBal]);
        const newClient = insertRes.rows[0];

        if (opBal !== 0) {
          const debit = opBal > 0 ? opBal : 0;
          const credit = opBal < 0 ? Math.abs(opBal) : 0;
          await dbClient.query(`
            INSERT INTO client_transactions (
              client_id, type, reference_type, reference_id,
              debit, credit, running_balance, description, transaction_date, created_by, created_at
            ) VALUES ($1, 'OPENING_BALANCE', 'CLIENT', $1, $2, $3, $4, 'Solde d''ouverture initial', NOW(), $5, NOW())
          `, [newClient.id, debit, credit, opBal, req.user?.id || 1]);
        }

        return newClient;
      }
    });

    await logAudit(req.user, 'CLIENT_CREATED', 'CLIENT', result.id, `Création client ${result.name} (${result.code}) - RC: ${cleanRc}, ART: ${cleanArt}`);
    return sendSuccess(res, mapClientRow(result), 'Client créé avec succès', 201);
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// PUT /api/clients/:id - Update client info
router.put('/:id', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { name, phone, email, address, rc, nif, art, activite, nis, numFiscal, active } = req.body;

    const currentRes = await query('SELECT * FROM clients WHERE id = $1', [id]);
    const current = currentRes.rows[0];
    if (!current) {
      return sendError(res, `Client not found with id ${id}`, 404);
    }

    const updatedName = name !== undefined ? name.trim() : current.name;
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
      UPDATE clients
      SET name = $1, phone = $2, email = $3, address = $4, rc = $5, nif = $6, art = $7, activite = $8, nis = $9, num_fiscal = $10, active = $11, updated_at = NOW()
      WHERE id = $12
      RETURNING *
    `, [updatedName, updatedPhone, updatedEmail, updatedAddress, updatedRc, updatedNif, updatedArt, updatedActivite, updatedNis, updatedNumFiscal, updatedActive, id]);

    const updated = updateRes.rows[0];
    await logAudit(req.user, 'CLIENT_UPDATED', 'CLIENT', id, `Mise à jour client ${updatedName} (${current.code})`);
    return sendSuccess(res, mapClientRow(updated), 'Client mis à jour avec succès');
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

function getDefaultDateRange(isDefaultClient: boolean, reqStartDate?: string, reqEndDate?: string) {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const todayStr = `${yyyy}-${mm}-${dd}`;

  let startDate = reqStartDate?.trim() || undefined;
  let endDate = reqEndDate?.trim() || undefined;

  if (!startDate && !endDate) {
    if (isDefaultClient) {
      startDate = todayStr;
      endDate = todayStr;
    } else {
      startDate = `${yyyy}-${mm}-01`;
      endDate = todayStr;
    }
  } else if (!startDate && endDate) {
    startDate = isDefaultClient ? endDate : `${yyyy}-${mm}-01`;
  } else if (startDate && !endDate) {
    endDate = todayStr;
  }

  return { startDate: startDate!, endDate: endDate! };
}

// GET /api/clients/:id/statement - Statement of Account (Extrait de Compte)
router.get('/:id/statement', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;

    const clientRes = await query('SELECT * FROM clients WHERE id = $1', [id]);
    const client = clientRes.rows[0];
    if (!client) {
      return sendError(res, `Client not found with id ${id}`, 404);
    }

    const { startDate, endDate } = getDefaultDateRange(
      Boolean(client.is_default),
      req.query.startDate as string,
      req.query.endDate as string
    );

    let periodOpeningBalance = 0;
    if (startDate) {
      const priorRes = await query(`
        SELECT COALESCE(SUM(debit) - SUM(credit), 0) as prior_balance
        FROM client_transactions
        WHERE client_id = $1 AND transaction_date < $2
      `, [id, `${startDate} 00:00:00`]);
      periodOpeningBalance = Number(priorRes.rows[0]?.prior_balance || 0);
    }

    const periodFilterParams: any[] = [id, `${startDate} 00:00:00`, `${endDate} 23:59:59`];
    const periodWhere = 't.client_id = $1 AND t.transaction_date >= $2 AND t.transaction_date <= $3';

    const periodTotalsRes = await query(`
      SELECT
        COUNT(*) as total_count,
        COALESCE(SUM(t.debit), 0) as period_debit,
        COALESCE(SUM(t.credit), 0) as period_credit
      FROM client_transactions t
      WHERE ${periodWhere}
    `, periodFilterParams);

    const totalRecords = Number(periodTotalsRes.rows[0]?.total_count || 0);
    const totalDebit = Number(periodTotalsRes.rows[0]?.period_debit || 0);
    const totalCredit = Number(periodTotalsRes.rows[0]?.period_credit || 0);
    const closingBalance = periodOpeningBalance + totalDebit - totalCredit;

    let pageStartingRunning = periodOpeningBalance;
    if (offset > 0 && totalRecords > 0) {
      const offsetParams = [...periodFilterParams, offset];
      const offsetParamIdx = offsetParams.length;
      const offsetRes = await query(`
        SELECT COALESCE(SUM(debit) - SUM(credit), 0) as offset_net
        FROM (
          SELECT t.debit, t.credit
          FROM client_transactions t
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
      FROM client_transactions t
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
      currentPeriodRunning = currentPeriodRunning + debit - credit;

      return {
        id: row.id,
        clientId: row.client_id,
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
      client: mapClientRow(client),
      filter: {
        startDate: startDate || null,
        endDate: endDate || null,
      },
      periodOpeningBalance,
      totalDebit,
      totalCredit,
      closingBalance,
      currentTotalBalance: Number(client.current_balance),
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

// GET /api/clients/:id/statement/csv - Statement CSV Export
router.get('/:id/statement/csv', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);

    const clientRes = await query('SELECT * FROM clients WHERE id = $1', [id]);
    const client = clientRes.rows[0];
    if (!client) {
      return sendError(res, `Client not found with id ${id}`, 404);
    }

    const { startDate, endDate } = getDefaultDateRange(
      Boolean(client.is_default),
      req.query.startDate as string,
      req.query.endDate as string
    );

    let periodOpeningBalance = 0;
    if (startDate) {
      const priorRes = await query(`
        SELECT COALESCE(SUM(debit) - SUM(credit), 0) as prior_balance
        FROM client_transactions
        WHERE client_id = $1 AND transaction_date < $2
      `, [id, `${startDate} 00:00:00`]);
      periodOpeningBalance = Number(priorRes.rows[0]?.prior_balance || 0);
    }

    const txRes = await query(`
      SELECT t.*
      FROM client_transactions t
      WHERE t.client_id = $1 AND t.transaction_date >= $2 AND t.transaction_date <= $3
      ORDER BY t.transaction_date ASC, t.id ASC
    `, [id, `${startDate} 00:00:00`, `${endDate} 23:59:59`]);

    let currentBalance = periodOpeningBalance;
    const rows = txRes.rows.map((row) => {
      const debit = Number(row.debit);
      const credit = Number(row.credit);
      currentBalance = currentBalance + debit - credit;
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
      { header: 'Débit (DZD)', key: 'debit' },
      { header: 'Crédit (DZD)', key: 'credit' },
      { header: 'Solde Progressif (DZD)', key: 'balance' },
    ];

    const csv = generateCsv(columns, rows);
    const sanitizedCode = client.code.replace(/[^a-zA-Z0-9_-]/g, '');
    const dateStr = new Date().toISOString().split('T')[0];
    return sendCsv(res, `extrait_compte_${sanitizedCode}_${dateStr}.csv`, csv);
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/clients/:id/invoices - Sales invoices for this client
router.get('/:id/invoices', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;

    const whereClauses: string[] = ['s.client_id = $1'];
    const params: any[] = [id];

    if (startDate) {
      params.push(`${startDate} 00:00:00`);
      whereClauses.push(`COALESCE(s.sale_date, s.created_at) >= $${params.length}`);
    }
    if (endDate) {
      params.push(`${endDate} 23:59:59`);
      whereClauses.push(`COALESCE(s.sale_date, s.created_at) <= $${params.length}`);
    }

    const whereSql = whereClauses.join(' AND ');

    const countRes = await query(`SELECT COUNT(*) as count FROM sales s WHERE ${whereSql}`, params);
    const total = Number(countRes.rows[0]?.count || 0);

    const selectParams = [...params, limit, offset];
    const limitIdx = selectParams.length - 1;
    const offsetIdx = selectParams.length;

    const salesRes = await query(`
      SELECT s.id, s.invoice_number,
             s.total_amount, s.paid_amount, s.advance_deducted, s.payment_status, s.status,
             COALESCE(s.sale_date, s.created_at) as sale_date, s.created_at
      FROM sales s
      WHERE ${whereSql}
      ORDER BY COALESCE(s.sale_date, s.created_at) DESC, s.id DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `, selectParams);

    const items = salesRes.rows.map((s) => ({
      id: s.id,
      invoiceNumber: s.invoice_number,
      totalAmount: Number(s.total_amount),
      paidAmount: Number(s.paid_amount || 0),
      advanceDeducted: Number(s.advance_deducted || 0),
      remainingAmount: Math.max(0, Number(s.total_amount) - Number(s.paid_amount || 0)),
      paymentStatus: s.payment_status || (Number(s.paid_amount) >= Number(s.total_amount) ? 'PAID' : 'UNPAID'),
      status: s.status,
      saleDate: s.sale_date,
      createdAt: s.created_at,
    }));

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

// GET /api/clients/:id/payments - Payments history for this client
router.get('/:id/payments', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;

    const whereClauses: string[] = ['cp.client_id = $1'];
    const params: any[] = [id];

    if (startDate) {
      params.push(`${startDate} 00:00:00`);
      whereClauses.push(`cp.payment_date >= $${params.length}`);
    }
    if (endDate) {
      params.push(`${endDate} 23:59:59`);
      whereClauses.push(`cp.payment_date <= $${params.length}`);
    }

    const whereSql = whereClauses.join(' AND ');

    const countRes = await query(`SELECT COUNT(*) as count FROM client_payments cp WHERE ${whereSql}`, params);
    const total = Number(countRes.rows[0]?.count || 0);

    const selectParams = [...params, limit, offset];
    const limitIdx = selectParams.length - 1;
    const offsetIdx = selectParams.length;

    const paymentsRes = await query(`
      SELECT cp.*, u.full_name as created_by_name
      FROM client_payments cp
      JOIN users u ON cp.created_by = u.id
      WHERE ${whereSql}
      ORDER BY cp.payment_date DESC, cp.id DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `, selectParams);

    const paymentIds = paymentsRes.rows.map((p) => p.id);
    const allocationsByPaymentId: Record<number, any[]> = {};

    if (paymentIds.length > 0) {
      const allocRes = await query(`
        SELECT pa.*, s.invoice_number, s.total_amount as sale_total
        FROM payment_allocations pa
        JOIN sales s ON pa.sale_id = s.id
        WHERE pa.payment_id = ANY($1::int[])
      `, [paymentIds]);

      for (const a of allocRes.rows) {
        if (!allocationsByPaymentId[a.payment_id]) {
          allocationsByPaymentId[a.payment_id] = [];
        }
        allocationsByPaymentId[a.payment_id].push({
          id: a.id,
          saleId: a.sale_id,
          invoiceNumber: a.invoice_number,
          allocatedAmount: Number(a.allocated_amount),
          saleTotal: Number(a.sale_total),
        });
      }
    }

    const items = paymentsRes.rows.map((p) => ({
      id: p.id,
      paymentNumber: p.payment_number,
      clientId: p.client_id,
      amount: Number(p.amount),
      paymentMethod: p.payment_method,
      referenceNumber: p.reference_number || '',
      paymentDate: p.payment_date,
      notes: p.notes || '',
      transactionId: p.transaction_id,
      createdById: p.created_by,
      createdByName: p.created_by_name,
      createdAt: p.created_at,
      allocations: allocationsByPaymentId[p.id] || [],
    }));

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

// POST /api/clients/:id/adjustment - Manual balance adjustment (Admin / Manager)
router.post('/:id/adjustment', authenticate, requireRole('ADMIN', 'MANAGER'), async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { amount, direction, description } = req.body;
    const numAmount = Number(amount);
    if (!numAmount || isNaN(numAmount) || numAmount <= 0) {
      return sendError(res, "Le montant de l'ajustement doit être strictement positif", 400);
    }
    if (!direction || (direction !== 'DEBIT' && direction !== 'CREDIT')) {
      return sendError(res, 'La direction doit être DEBIT (augmente la dette) ou CREDIT (diminue la dette)', 400);
    }
    if (!description || typeof description !== 'string' || !description.trim()) {
      return sendError(res, 'Un motif détaillé est obligatoire pour tout ajustement de solde', 400);
    }

    const result = await runTransaction(async (client) => {
      const lockRes = await client.query('SELECT id, name, code, current_balance, is_default FROM clients WHERE id = $1 FOR UPDATE', [id]);
      const current = lockRes.rows[0];
      if (!current) {
        throw new Error(`Client introuvable avec l'id ${id}`);
      }
      if (current.is_default) {
        throw new Error(`Impossible d'ajuster le solde pour le Client Passager / Comptoir.`);
      }

      const prevBal = Number(current.current_balance || 0);
      const debit = direction === 'DEBIT' ? numAmount : 0;
      const credit = direction === 'CREDIT' ? numAmount : 0;
      const newBal = prevBal + debit - credit;

      const txRes = await client.query(`
        INSERT INTO client_transactions (
          client_id, type, reference_type, reference_id,
          debit, credit, running_balance, description, transaction_date, created_by, created_at
        ) VALUES ($1, 'ADJUSTMENT', 'MANUAL_ADJUSTMENT', NULL, $2, $3, $4, $5, NOW(), $6, NOW())
        RETURNING id
      `, [id, debit, credit, newBal, description.trim(), req.user?.id || 1]);

      await client.query('UPDATE clients SET current_balance = $1, updated_at = NOW() WHERE id = $2', [newBal, id]);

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
      'CLIENT_BALANCE_ADJUSTED',
      'CLIENT',
      id,
      `Ajustement de solde pour client #${id} (${direction} ${numAmount} DZD) : ${description.trim()}`
    );

    return sendSuccess(res, result, 'Ajustement de solde enregistré avec succès');
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

function generateRefundNumber(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `REF-${yyyy}${mm}${dd}-${rand}`;
}

// POST /api/clients/:id/refund - Process client advance cash-back / refund
router.post('/:id/refund', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { amount, notes } = req.body;
    const numAmount = Number(amount);

    if (!id || isNaN(id)) {
      return sendError(res, 'ID client invalide', 400);
    }
    if (!numAmount || isNaN(numAmount) || numAmount <= 0) {
      return sendError(res, 'Le montant du remboursement doit être strictement supérieur à 0', 400);
    }

    const result = await runTransaction(async (dbClient) => {
      const lockRes = await dbClient.query(
        'SELECT id, name, code, phone, address, current_balance, is_default, active FROM clients WHERE id = $1 FOR UPDATE',
        [id]
      );
      const client = lockRes.rows[0];
      if (!client) {
        throw new Error(`Client introuvable avec l'id ${id}`);
      }
      if (client.is_default) {
        throw new Error(`Impossible de rembourser une avance pour le Client Passager / Comptoir. Les remboursements d'avance sont réservés aux comptes clients nominatifs.`);
      }
      if (!client.active) {
        throw new Error(`Le client ${client.name} est inactif.`);
      }

      const prevBal = Number(client.current_balance || 0);
      if (prevBal >= 0) {
        throw new Error(`Ce client ne dispose d'aucun crédit d'avance disponible (solde actuel: ${prevBal.toFixed(2)} DA). Le remboursement d'avance n'est autorisé que pour les clients avec un solde créditeur en avance.`);
      }

      const availableAdvance = Math.abs(prevBal);
      if (numAmount > availableAdvance + 0.001) {
        throw new Error(`Le montant du remboursement (${numAmount.toFixed(2)} DA) dépasse le solde d'avance disponible (${availableAdvance.toFixed(2)} DA).`);
      }

      const refundNumber = generateRefundNumber();
      const newBal = prevBal + numAmount;

      const cleanNotes = typeof notes === 'string' ? notes.trim() : '';
      const refundRes = await dbClient.query(`
        INSERT INTO client_refunds (
          refund_number, client_id, amount, refund_method, notes, created_by, created_at
        ) VALUES ($1, $2, $3, 'CASH', $4, $5, NOW())
        RETURNING id, created_at
      `, [refundNumber, id, numAmount, cleanNotes, req.user?.id || 1]);

      const refundId = refundRes.rows[0].id;
      const createdAt = refundRes.rows[0].created_at;

      const txDesc = `Remboursement d'avance en espèces [${refundNumber}]${cleanNotes ? ' - ' + cleanNotes : ''}`;
      const txRes = await dbClient.query(`
        INSERT INTO client_transactions (
          client_id, type, reference_type, reference_id,
          debit, credit, running_balance, description, transaction_date, created_by, created_at
        ) VALUES ($1, 'REFUND', 'REFUND', $2, $3, 0, $4, $5, NOW(), $6, NOW())
        RETURNING id
      `, [id, refundId, numAmount, newBal, txDesc, req.user?.id || 1]);

      const transactionId = txRes.rows[0].id;

      await dbClient.query('UPDATE client_refunds SET transaction_id = $1 WHERE id = $2', [transactionId, refundId]);
      await dbClient.query('UPDATE clients SET current_balance = $1, updated_at = NOW() WHERE id = $2', [newBal, id]);

      return {
        id: refundId,
        refundNumber,
        clientId: id,
        clientName: client.name,
        clientCode: client.code,
        clientPhone: client.phone,
        clientAddress: client.address,
        amount: numAmount,
        refundMethod: 'CASH',
        notes: cleanNotes,
        transactionId,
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
      'CLIENT_ADVANCE_REFUND',
      'CLIENT_REFUND',
      result.id,
      `Remboursement d'avance en espèces de ${numAmount} DA pour client #${id} (${result.clientName}) - ${result.refundNumber}`
    );

    return sendSuccess(res, result, `Remboursement d'avance de ${numAmount.toFixed(2)} DA enregistré avec succès`);
  } catch (err: any) {
    return sendError(res, err.message, 400);
  }
});

// GET /api/clients/:id/refunds - List all refunds for a client
router.get('/:id/refunds', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!id || isNaN(id)) {
      return sendError(res, 'ID client invalide', 400);
    }

    const refundsRes = await query(`
      SELECT 
        cr.*,
        c.name as client_name, c.code as client_code, c.phone as client_phone, c.address as client_address,
        u.full_name as created_by_name
      FROM client_refunds cr
      JOIN clients c ON cr.client_id = c.id
      JOIN users u ON cr.created_by = u.id
      WHERE cr.client_id = $1
      ORDER BY cr.created_at DESC, cr.id DESC
    `, [id]);

    const items = refundsRes.rows.map((r) => ({
      id: r.id,
      refundNumber: r.refund_number,
      clientId: r.client_id,
      clientName: r.client_name,
      clientCode: r.client_code,
      clientPhone: r.client_phone,
      clientAddress: r.client_address,
      amount: Number(r.amount),
      refundMethod: r.refund_method,
      notes: r.notes || '',
      transactionId: r.transaction_id,
      createdById: r.created_by,
      createdByName: r.created_by_name,
      createdAt: r.created_at,
    }));

    return sendSuccess(res, items);
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// GET /api/clients/:id/refunds/:refundId - Get single refund details for Bon de Décharge
router.get('/:id/refunds/:refundId', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const refundId = Number(req.params.refundId);

    const refundRes = await query(`
      SELECT 
        cr.*,
        c.name as client_name, c.code as client_code, c.phone as client_phone, c.address as client_address,
        u.full_name as created_by_name,
        ct.running_balance as snapshot_running_balance,
        ct.debit as transaction_debit
      FROM client_refunds cr
      JOIN clients c ON cr.client_id = c.id
      JOIN users u ON cr.created_by = u.id
      LEFT JOIN client_transactions ct ON cr.transaction_id = ct.id
      WHERE cr.id = $1 AND cr.client_id = $2
    `, [refundId, id]);

    const r = refundRes.rows[0];
    if (!r) {
      return sendError(res, `Remboursement introuvable avec l'id ${refundId}`, 404);
    }

    const snapRunning = r.snapshot_running_balance !== null ? Number(r.snapshot_running_balance) : null;
    const amount = Number(r.amount);
    const priorBal = snapRunning !== null ? snapRunning - amount : null;

    return sendSuccess(res, {
      id: r.id,
      refundNumber: r.refund_number,
      clientId: r.client_id,
      clientName: r.client_name,
      clientCode: r.client_code,
      clientPhone: r.client_phone,
      clientAddress: r.client_address,
      amount,
      refundMethod: r.refund_method,
      notes: r.notes || '',
      transactionId: r.transaction_id,
      createdById: r.created_by,
      createdByName: r.created_by_name,
      createdAt: r.created_at,
      snapshotRunningBalance: snapRunning,
      priorBalance: priorBal,
      availableAdvanceBefore: priorBal !== null ? Math.abs(priorBal) : null,
      availableAdvanceAfter: snapRunning !== null ? Math.abs(Math.min(0, snapRunning)) : null,
    });
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// POST /api/clients/import/analyze - Dry run entity matching
router.post('/import/analyze', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const rows = req.body.rows as RawImportRow[];
    if (!Array.isArray(rows) || rows.length === 0) {
      return sendError(res, 'Aucune ligne de client fournie pour analyse', 400);
    }

    const result = analyzeClientImports(rows);
    return sendSuccess(res, result, 'Analyse effectuée avec succès');
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

// POST /api/clients/import/commit - Atomic commit of consolidated clients
router.post('/import/commit', authenticate, requireRole('ADMIN', 'MANAGER'), async (req: AuthRequest, res: Response) => {
  try {
    const clientsToImport = req.body.clients as Array<{
      name: string;
      phone?: string;
      email?: string;
      address?: string;
      rc?: string;
      nif?: string;
      art?: string;
      activite?: string;
      nis?: string;
      numFiscal?: string;
      openingBalance: number;
    }>;

    if (!Array.isArray(clientsToImport) || clientsToImport.length === 0) {
      return sendError(res, 'La liste des clients à importer est vide', 400);
    }

    const userId = req.user?.id || 1;

    const commitResult = await runTransaction(async (dbClient) => {
      let importedCount = 0;
      let totalOpeningDebt = 0.0;

      for (const clientItem of clientsToImport) {
        const cleanName = (clientItem.name || '').trim();
        if (!cleanName) continue;

        const cleanPhone = (clientItem.phone || '').trim();
        const cleanEmail = (clientItem.email || '').trim();
        const cleanAddress = (clientItem.address || '').trim();
        const cleanRc = clientItem.rc ? String(clientItem.rc).trim() : null;
        const cleanNif = clientItem.nif ? String(clientItem.nif).trim() : null;
        const cleanArt = clientItem.art ? String(clientItem.art).trim() : null;
        const cleanActivite = clientItem.activite ? String(clientItem.activite).trim() : null;
        const cleanNis = clientItem.nis ? String(clientItem.nis).trim() : null;
        const cleanNumFiscal = clientItem.numFiscal ? String(clientItem.numFiscal).trim() : null;
        const totalBal = Math.round((Number(clientItem.openingBalance) || 0.0) * 100) / 100;

        const nextIdRes = await dbClient.query("SELECT nextval(pg_get_serial_sequence('clients', 'id')) as next_id");
        const nextId = nextIdRes.rows[0].next_id;
        const clientCode = `CLT-${String(nextId).padStart(4, '0')}`;

        await dbClient.query(`
          INSERT INTO clients (
            id, code, name, phone, email, address, rc, nif, art, activite, nis, num_fiscal,
            opening_balance, current_balance, is_default, active
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13, FALSE, TRUE)
        `, [
          nextId,
          clientCode,
          cleanName,
          cleanPhone,
          cleanEmail,
          cleanAddress,
          cleanRc,
          cleanNif,
          cleanArt,
          cleanActivite,
          cleanNis,
          cleanNumFiscal,
          totalBal,
        ]);

        importedCount++;
        totalOpeningDebt += totalBal;

        if (totalBal !== 0) {
          const debit = totalBal > 0 ? totalBal : 0;
          const credit = totalBal < 0 ? Math.abs(totalBal) : 0;
          await dbClient.query(`
            INSERT INTO client_transactions (
              client_id, type, reference_type, reference_id,
              debit, credit, running_balance, description, transaction_date, created_by, created_at
            ) VALUES ($1, 'OPENING_BALANCE', 'CLIENT', $1, $2, $3, $4, 'Solde initial d''ouverture (Import)', NOW(), $5, NOW())
          `, [
            nextId,
            debit,
            credit,
            totalBal,
            userId,
          ]);
        }
      }

      return {
        importedCount,
        totalOpeningDebt: Math.round(totalOpeningDebt * 100) / 100,
      };
    });

    await logAudit(
      req.user,
      'CLIENTS_IMPORTED_BATCH',
      'CLIENT',
      0,
      `Importation par lot de ${commitResult.importedCount} clients (Dette totale: ${commitResult.totalOpeningDebt} DZD)`
    );

    return sendSuccess(res, commitResult, `${commitResult.importedCount} clients importés avec succès`);
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

export default router;
