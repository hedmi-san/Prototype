import { Router } from 'express';
import { query, runTransaction } from '../db/database.js';
import { sendSuccess, sendError } from '../common/response.js';
import { generateCsv, sendCsv } from '../common/csv.js';
import { authenticate, requireRole, logAudit } from '../middleware/auth.js';
const router = Router();
router.get('/stock', authenticate, async (req, res) => {
    try {
        const status = req.query.status?.toLowerCase();
        const search = req.query.search?.trim();
        const categoryIdParam = req.query.categoryId?.trim();
        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 25));
        const baseWhere = 'FROM stock s JOIN products p ON s.product_id = p.id LEFT JOIN categories c ON p.category_id = c.id';
        // Calculate aggregated counts for status tabs
        const countsSql = `
      SELECT 
        COUNT(*) as total_count,
        COUNT(*) FILTER (WHERE s.physical_quantity > p.min_stock_alert) as normal_count,
        COUNT(*) FILTER (WHERE s.physical_quantity > 0 AND s.physical_quantity <= p.min_stock_alert) as low_count,
        COUNT(*) FILTER (WHERE s.physical_quantity <= 0) as out_count
      ${baseWhere}
      WHERE p.active = TRUE
    `;
        const countsRes = await query(countsSql);
        const countsRow = countsRes.rows[0] || {};
        const counts = {
            total: Number(countsRow.total_count || 0),
            normal: Number(countsRow.normal_count || 0),
            low: Number(countsRow.low_count || 0),
            out: Number(countsRow.out_count || 0),
        };
        const filteredWhereClauses = ['p.active = TRUE'];
        const filteredParams = [];
        const idsParam = req.query.ids?.trim();
        let hasExplicitIds = false;
        let parsedIds = [];
        if (idsParam) {
            parsedIds = idsParam
                .split(',')
                .map((id) => Number(id.trim()))
                .filter((id) => !isNaN(id) && id > 0);
            if (parsedIds.length > 0) {
                hasExplicitIds = true;
                filteredParams.push(parsedIds);
                filteredWhereClauses.push(`s.id = ANY($${filteredParams.length}::int[])`);
            }
        }
        if (!hasExplicitIds) {
            if (status === 'normal') {
                filteredWhereClauses.push('s.physical_quantity > p.min_stock_alert');
            }
            else if (status === 'low') {
                filteredWhereClauses.push('s.physical_quantity > 0 AND s.physical_quantity <= p.min_stock_alert');
            }
            else if (status === 'out') {
                filteredWhereClauses.push('s.physical_quantity <= 0');
            }
            if (search) {
                const p1 = filteredParams.length + 1;
                const p2 = filteredParams.length + 2;
                const p3 = filteredParams.length + 3;
                const p4 = filteredParams.length + 4;
                filteredWhereClauses.push(`(p.name ILIKE $${p1} OR p.reference ILIKE $${p2} OR p.brand ILIKE $${p3} OR COALESCE(c.name, '') ILIKE $${p4})`);
                const term = `%${search}%`;
                filteredParams.push(term, term, term, term);
            }
            if (categoryIdParam && categoryIdParam !== 'all') {
                if (categoryIdParam === 'uncategorized' || categoryIdParam === 'none') {
                    filteredWhereClauses.push('p.category_id IS NULL');
                }
                else {
                    const parsedCatId = Number(categoryIdParam);
                    if (Number.isInteger(parsedCatId) && parsedCatId > 0) {
                        filteredParams.push(parsedCatId);
                        filteredWhereClauses.push(`p.category_id = $${filteredParams.length}`);
                    }
                }
            }
        }
        const filteredWhereSql = filteredWhereClauses.length > 0 ? ` WHERE ${filteredWhereClauses.join(' AND ')}` : '';
        const countQuery = `SELECT COUNT(*) as count ${baseWhere} ${filteredWhereSql}`;
        const countRes = await query(countQuery, filteredParams);
        const total = Number(countRes.rows[0]?.count || 0);
        const effectiveLimit = hasExplicitIds && !req.query.limit
            ? Math.max(limit, parsedIds.length)
            : limit;
        const effectiveOffset = (page - 1) * effectiveLimit;
        const selectParams = [...filteredParams, effectiveLimit, effectiveOffset];
        const limitParamIdx = selectParams.length - 1;
        const offsetParamIdx = selectParams.length;
        const selectSql = `
      SELECT s.id,
             s.product_id, p.name as product_name, p.reference as product_reference, p.brand as product_brand, p.unit as product_unit,
             p.category_id as product_category_id, c.name as product_category_name,
             p.box_size as product_box_size,
             s.physical_quantity,
             s.physical_quantity as available_quantity,
             p.purchase_price as product_purchase_price, p.sale_price as product_sale_price,
             p.retail_price as product_retail_price, p.repairer_price as product_repairer_price,
             p.purchase_price, p.sale_price, p.retail_price, p.repairer_price,
             (GREATEST(s.physical_quantity, 0) * p.purchase_price) as total_valuation,
             p.min_stock_alert, s.updated_at,
             COALESCE(oo.pending_qty, 0) as on_order_pending,
             COALESCE(oo.confirmed_qty, 0) as on_order_confirmed,
             COALESCE(oo.pending_qty, 0) + COALESCE(oo.confirmed_qty, 0) as on_order_quantity
      ${baseWhere}
      LEFT JOIN (
        SELECT pi.product_id,
               SUM(CASE WHEN pu.status = 'PENDING' THEN pi.quantity ELSE 0 END) as pending_qty,
               SUM(CASE WHEN pu.status = 'CONFIRMED' THEN pi.quantity ELSE 0 END) as confirmed_qty
        FROM purchase_items pi
        JOIN purchases pu ON pu.id = pi.purchase_id
        WHERE pu.status IN ('PENDING', 'CONFIRMED')
        GROUP BY pi.product_id
      ) oo ON oo.product_id = s.product_id
      ${filteredWhereSql}
      ORDER BY p.name ASC
      LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}
    `;
        const result = await query(selectSql, selectParams);
        const rows = result.rows.map((row) => ({
            id: row.id,
            productId: row.product_id,
            productName: row.product_name,
            productReference: row.product_reference,
            productBrand: row.product_brand,
            brand: row.product_brand,
            productCategoryId: row.product_category_id !== null && row.product_category_id !== undefined ? Number(row.product_category_id) : null,
            productCategoryName: row.product_category_name || null,
            productUnit: row.product_unit,
            productBoxSize: Number(row.product_box_size || 0),
            boxCount: Number(row.product_box_size) > 0 ? Math.floor(Math.max(0, Number(row.physical_quantity)) / Number(row.product_box_size)) : 0,
            productPurchasePrice: Number(row.product_purchase_price),
            productSalePrice: Number(row.product_sale_price),
            productRetailPrice: Number(row.product_retail_price ?? 0),
            productRepairerPrice: Number(row.product_repairer_price ?? 0),
            physicalQuantity: Number(row.physical_quantity),
            availableQuantity: Number(row.available_quantity),
            purchasePrice: Number(row.purchase_price),
            salePrice: Number(row.sale_price),
            retailPrice: Number(row.retail_price ?? 0),
            repairerPrice: Number(row.repairer_price ?? 0),
            totalValuation: Number(row.total_valuation),
            minStockAlert: Number(row.min_stock_alert),
            onOrderQuantity: Number(row.on_order_quantity || 0),
            onOrderPending: Number(row.on_order_pending || 0),
            onOrderConfirmed: Number(row.on_order_confirmed || 0),
            updatedAt: row.updated_at,
        }));
        const totalPages = Math.ceil(total / effectiveLimit) || 1;
        return sendSuccess(res, {
            items: rows,
            pagination: {
                page,
                limit: effectiveLimit,
                total,
                totalPages,
            },
            counts,
        });
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.get('/export/csv', authenticate, async (req, res) => {
    try {
        const status = req.query.status?.toLowerCase();
        const lowStock = req.query.lowStock === 'true';
        const search = req.query.search?.trim();
        const categoryIdParam = req.query.categoryId?.trim();
        const idsParam = req.query.ids?.trim();
        let sql = `
      SELECT s.id,
             s.product_id, p.name as product_name, p.reference as product_reference, p.brand,
             c.name as category_name,
             p.box_size,
             s.physical_quantity,
             s.physical_quantity as available_quantity,
             p.purchase_price, p.sale_price, p.retail_price, p.repairer_price,
             (GREATEST(s.physical_quantity, 0) * p.purchase_price) as total_valuation,
             p.min_stock_alert, s.updated_at
      FROM stock s
      JOIN products p ON s.product_id = p.id
      LEFT JOIN categories c ON p.category_id = c.id
    `;
        const whereClauses = ['p.active = TRUE'];
        const params = [];
        let hasExplicitIds = false;
        if (idsParam) {
            const parsedIds = idsParam
                .split(',')
                .map((id) => Number(id.trim()))
                .filter((id) => !isNaN(id) && id > 0);
            if (parsedIds.length > 0) {
                hasExplicitIds = true;
                params.push(parsedIds);
                whereClauses.push(`s.id = ANY($${params.length}::int[])`);
            }
        }
        if (!hasExplicitIds) {
            if (status === 'normal') {
                whereClauses.push('s.physical_quantity > p.min_stock_alert');
            }
            else if (status === 'low' || lowStock) {
                whereClauses.push('s.physical_quantity > 0 AND s.physical_quantity <= p.min_stock_alert');
            }
            else if (status === 'out') {
                whereClauses.push('s.physical_quantity <= 0');
            }
            if (search) {
                const p1 = params.length + 1;
                const p2 = params.length + 2;
                const p3 = params.length + 3;
                const p4 = params.length + 4;
                whereClauses.push(`(p.name ILIKE $${p1} OR p.reference ILIKE $${p2} OR p.brand ILIKE $${p3} OR COALESCE(c.name, '') ILIKE $${p4})`);
                const term = `%${search}%`;
                params.push(term, term, term, term);
            }
            if (categoryIdParam && categoryIdParam !== 'all') {
                if (categoryIdParam === 'uncategorized' || categoryIdParam === 'none') {
                    whereClauses.push('p.category_id IS NULL');
                }
                else {
                    const parsedCatId = Number(categoryIdParam);
                    if (Number.isInteger(parsedCatId) && parsedCatId > 0) {
                        params.push(parsedCatId);
                        whereClauses.push(`p.category_id = $${params.length}`);
                    }
                }
            }
        }
        if (whereClauses.length > 0) {
            sql += ' WHERE ' + whereClauses.join(' AND ');
        }
        sql += ' ORDER BY p.name ASC';
        const result = await query(sql, params);
        const rows = result.rows;
        const columns = [
            { header: 'Référence', key: 'product_reference' },
            { header: 'Désignation', key: 'product_name' },
            { header: 'Marque', key: 'brand' },
            { header: 'Catégorie', key: 'category_name', format: (r) => r.category_name || 'Non catégorisé' },
            { header: 'Colisage (Pcs/Carton)', key: 'box_size', format: (r) => (r.box_size ? String(r.box_size) : '—') },
            { header: 'Nombre de Cartons', format: (r) => (r.box_size > 0 ? String(Math.floor(Math.max(0, Number(r.physical_quantity)) / r.box_size)) : '—') },
            { header: 'Quantité en Stock', key: 'physical_quantity' },
            { header: 'Seuil Alerte Min', key: 'min_stock_alert' },
            {
                header: 'Statut',
                format: (r) => r.physical_quantity <= 0
                    ? 'Rupture'
                    : r.physical_quantity <= r.min_stock_alert
                        ? 'Alerte Stock Bas'
                        : 'Normal',
            },
            { header: 'Prix Achat Unitaire (DZD)', key: 'purchase_price' },
            { header: 'Prix Gros Unitaire (DZD)', key: 'sale_price' },
            { header: 'Prix Détail Unitaire (DZD)', key: 'retail_price' },
            { header: 'Prix Réparateur Unitaire (DZD)', key: 'repairer_price' },
            { header: 'Valorisation Totale (DZD)', key: 'total_valuation' },
            { header: 'Dernière Mise à Jour', key: 'updated_at' },
        ];
        const csv = generateCsv(columns, rows);
        const dateStr = new Date().toISOString().split('T')[0];
        return sendCsv(res, `stock_inventaire_${dateStr}.csv`, csv);
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.get('/movements', authenticate, async (req, res) => {
    try {
        const startDate = req.query.startDate;
        const endDate = req.query.endDate;
        const type = req.query.type;
        const search = req.query.search?.trim();
        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 25));
        const offset = (page - 1) * limit;
        let baseFromWhere = `
      FROM stock_movements m
      JOIN products p ON m.product_id = p.id
    `;
        const whereClauses = [];
        const params = [];
        if (type) {
            params.push(type);
            whereClauses.push(`m.movement_type = $${params.length}`);
        }
        if (startDate) {
            const formattedStart = startDate.length === 10 ? `${startDate} 00:00:00` : startDate;
            params.push(formattedStart);
            whereClauses.push(`m.created_at >= $${params.length}`);
        }
        if (endDate) {
            const formattedEnd = endDate.length === 10 ? `${endDate} 23:59:59` : endDate;
            params.push(formattedEnd);
            whereClauses.push(`m.created_at <= $${params.length}`);
        }
        if (search) {
            const p1 = params.length + 1;
            const p2 = params.length + 2;
            const p3 = params.length + 3;
            const p4 = params.length + 4;
            whereClauses.push(`(p.name ILIKE $${p1} OR p.reference ILIKE $${p2} OR m.reference ILIKE $${p3} OR m.notes ILIKE $${p4})`);
            const searchPattern = `%${search}%`;
            params.push(searchPattern, searchPattern, searchPattern, searchPattern);
        }
        if (whereClauses.length > 0) {
            baseFromWhere += ' WHERE ' + whereClauses.join(' AND ');
        }
        const countQuery = `SELECT COUNT(*) as count ${baseFromWhere}`;
        const countRes = await query(countQuery, params);
        const total = Number(countRes.rows[0]?.count || 0);
        const selectParams = [...params, limit, offset];
        const limitParamIdx = selectParams.length - 1;
        const offsetParamIdx = selectParams.length;
        const selectQuery = `
      SELECT m.id,
             m.product_id, p.name as product_name, p.reference as product_reference,
             m.movement_type, m.quantity_change, m.reference, m.notes, m.created_at
      ${baseFromWhere}
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}
    `;
        const result = await query(selectQuery, selectParams);
        const rows = result.rows.map((m) => ({
            id: m.id,
            productId: m.product_id,
            productName: m.product_name,
            productReference: m.product_reference,
            movementType: m.movement_type,
            type: m.movement_type,
            quantityChange: Number(m.quantity_change),
            quantity: Number(m.quantity_change),
            reference: m.reference,
            notes: m.notes,
            reason: m.notes || m.reference,
            createdByName: 'Système',
            createdAt: m.created_at,
        }));
        const totalPages = Math.ceil(total / limit) || 1;
        return sendSuccess(res, {
            items: rows,
            pagination: {
                page,
                limit,
                total,
                totalPages,
            },
        });
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.post('/initial-receipt', authenticate, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
    const { productId, quantity, reference, notes } = req.body;
    if (!productId || !quantity || quantity <= 0) {
        return sendError(res, 'productId and positive quantity are required', 400);
    }
    try {
        const prodCheck = await query('SELECT id, name, active FROM products WHERE id = $1', [productId]);
        const prod = prodCheck.rows[0];
        if (!prod) {
            return sendError(res, `Produit introuvable avec l'id ${productId}`, 404);
        }
        if (!prod.active) {
            return sendError(res, `Le produit "${prod.name}" est archivé. Restaurez-le avant d'ajouter du stock.`, 400);
        }
        const result = await runTransaction(async (client) => {
            const stockRes = await client.query('SELECT * FROM stock WHERE product_id = $1 FOR UPDATE', [productId]);
            const stock = stockRes.rows[0];
            if (stock) {
                await client.query('UPDATE stock SET physical_quantity = physical_quantity + $1, updated_at = NOW() WHERE id = $2', [quantity, stock.id]);
            }
            else {
                await client.query('INSERT INTO stock (product_id, physical_quantity) VALUES ($1, $2)', [productId, quantity]);
            }
            await client.query(`
        INSERT INTO stock_movements (product_id, movement_type, quantity_change, reference, notes)
        VALUES ($1, 'INITIAL_STOCK', $2, $3, $4)
      `, [productId, quantity, reference || 'INIT-STOCK', notes || 'Réception de stock']);
            const updated = await client.query('SELECT * FROM stock WHERE product_id = $1', [productId]);
            return updated.rows[0];
        });
        await logAudit(req.user, 'INITIAL_STOCK_RECEIVED', 'STOCK', productId, `Received ${quantity} units into store stock`);
        return sendSuccess(res, result, 'Stock received successfully');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.post('/adjustments', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req, res) => {
    const { productId, quantity, reason, notes } = req.body;
    if (!productId || quantity === undefined) {
        return sendError(res, 'productId and quantity adjustment are required', 400);
    }
    try {
        const prodCheck = await query('SELECT id, name, active FROM products WHERE id = $1', [productId]);
        const prod = prodCheck.rows[0];
        if (!prod) {
            return sendError(res, `Produit introuvable avec l'id ${productId}`, 404);
        }
        if (!prod.active) {
            return sendError(res, `Le produit "${prod.name}" est archivé. Restaurez-le avant d'ajuster son stock.`, 400);
        }
        const result = await runTransaction(async (client) => {
            const stockRes = await client.query('SELECT * FROM stock WHERE product_id = $1 FOR UPDATE', [productId]);
            const stock = stockRes.rows[0];
            const currentQty = stock ? Number(stock.physical_quantity) : 0;
            const newQty = currentQty + Number(quantity);
            if (newQty < 0) {
                throw new Error(`Ajustement invalide : la quantité en stock (${newQty}) ne peut pas être négative`);
            }
            if (stock) {
                await client.query('UPDATE stock SET physical_quantity = $1, updated_at = NOW() WHERE id = $2', [newQty, stock.id]);
            }
            else {
                await client.query('INSERT INTO stock (product_id, physical_quantity) VALUES ($1, $2)', [productId, newQty]);
            }
            await client.query(`
        INSERT INTO stock_movements (product_id, movement_type, quantity_change, reference, notes)
        VALUES ($1, 'ADJUSTMENT', $2, $3, $4)
      `, [productId, Number(quantity), reason || 'INVENTORY_AUDIT', notes || `Stock adjusted from ${currentQty} to ${newQty}`]);
            return { productId, previousQuantity: currentQty, newQuantity: newQty };
        });
        await logAudit(req.user, 'STOCK_ADJUSTED', 'STOCK', productId, `Adjusted stock by ${quantity} units (Reason: ${reason})`);
        return sendSuccess(res, result, 'Stock adjusted successfully');
    }
    catch (err) {
        return sendError(res, err.message, 400);
    }
});
export default router;
