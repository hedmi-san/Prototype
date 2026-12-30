import express, { Router } from 'express';
import { query, runTransaction } from '../db/database.js';
import { sendSuccess, sendError } from '../common/response.js';
import { generateCsv, sendCsv } from '../common/csv.js';
import { authenticate, requireRole, logAudit } from '../middleware/auth.js';
const router = Router();
const MAX_PRODUCT_IMAGE_BYTES = 512 * 1024; // 512 KB
const ALLOWED_IMAGE_MIMES = new Set(['image/webp', 'image/jpeg', 'image/png']);
const rawImageUploadParser = express.raw({
    type: ['image/webp', 'image/jpeg', 'image/png', 'application/octet-stream'],
    limit: '1mb',
});
function detectImageMimeFromMagicBytes(buf) {
    if (buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP') {
        return 'image/webp';
    }
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return 'image/jpeg';
    }
    if (buf.length >= 8 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a) {
        return 'image/png';
    }
    return null;
}
function mapProductRow(p) {
    return {
        id: p.id,
        reference: p.reference,
        name: p.name,
        brand: p.brand,
        categoryId: p.category_id !== null && p.category_id !== undefined ? Number(p.category_id) : null,
        categoryName: p.category_name || null,
        description: p.description,
        purchasePrice: Number(p.purchase_price),
        salePrice: Number(p.sale_price),
        retailPrice: Number(p.retail_price ?? 0),
        repairerPrice: Number(p.repairer_price ?? 0),
        facturePrice: p.facture_price !== null && p.facture_price !== undefined ? Number(p.facture_price) : null,
        minStockAlert: p.min_stock_alert,
        unit: p.unit,
        boxSize: Number(p.box_size || 0),
        tva: Number(p.tva !== undefined && p.tva !== null ? p.tva : 19),
        active: Boolean(p.active),
        hasImage: Boolean(p.has_image),
        imageUpdatedAt: p.image_updated_at ? new Date(p.image_updated_at).toISOString() : null,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
    };
}
async function resolveValidCategory(rawCategoryId) {
    if (rawCategoryId === undefined || rawCategoryId === null || rawCategoryId === '') {
        return { categoryId: null, categoryName: null };
    }
    const parsed = Number(rawCategoryId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
        return { error: 'Invalid categoryId' };
    }
    const catRes = await query('SELECT id, name FROM categories WHERE id = $1', [parsed]);
    if (!catRes.rows[0]) {
        return { error: `Category not found with id ${parsed}` };
    }
    return { categoryId: Number(catRes.rows[0].id), categoryName: catRes.rows[0].name };
}
router.get('/brands', authenticate, async (req, res) => {
    try {
        const statusParam = req.query.status?.trim().toLowerCase();
        const activeClause = statusParam === 'archived'
            ? 'active = FALSE AND '
            : statusParam === 'all'
                ? ''
                : 'active = TRUE AND ';
        const result = await query(`SELECT DISTINCT brand FROM products WHERE ${activeClause}brand IS NOT NULL AND TRIM(brand) != '' ORDER BY brand ASC`);
        const brands = result.rows.map((r) => r.brand);
        return sendSuccess(res, brands);
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.get('/', authenticate, async (req, res) => {
    try {
        const isAll = req.query.all === 'true' || req.query.all === '1';
        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 25));
        const search = req.query.search?.trim();
        const brand = req.query.brand?.trim();
        const categoryIdParam = req.query.categoryId?.trim();
        const statusParam = req.query.status?.trim().toLowerCase();
        const idsParam = req.query.ids?.trim();
        const sortBy = req.query.sortBy?.trim();
        const sortOrder = req.query.sortOrder?.toLowerCase() === 'desc' ? 'DESC' : 'ASC';
        const whereClauses = [];
        const params = [];
        let hasExplicitIds = false;
        let parsedIds = [];
        if (idsParam) {
            parsedIds = idsParam
                .split(',')
                .map((id) => Number(id.trim()))
                .filter((id) => !isNaN(id) && id > 0);
            if (parsedIds.length > 0) {
                hasExplicitIds = true;
                params.push(parsedIds);
                whereClauses.push(`p.id = ANY($${params.length}::int[])`);
            }
        }
        if (!hasExplicitIds) {
            if (statusParam === 'archived') {
                whereClauses.push('p.active = FALSE');
            }
            else if (statusParam !== 'all') {
                whereClauses.push('p.active = TRUE');
            }
            if (search) {
                const p1 = params.length + 1;
                const p2 = params.length + 2;
                const p3 = params.length + 3;
                const p4 = params.length + 4;
                whereClauses.push(`(p.reference ILIKE $${p1} OR p.name ILIKE $${p2} OR p.brand ILIKE $${p3} OR COALESCE(c.name, '') ILIKE $${p4})`);
                const term = `%${search}%`;
                params.push(term, term, term, term);
            }
            if (brand && brand !== 'all') {
                params.push(brand);
                whereClauses.push(`p.brand = $${params.length}`);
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
        const fromJoinSql = 'FROM products p LEFT JOIN categories c ON p.category_id = c.id';
        const imageJoinSql = `${fromJoinSql} LEFT JOIN product_images pi ON pi.product_id = p.id`;
        const whereSql = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(' AND ')}` : '';
        if (isAll) {
            let allOrderSql = 'ORDER BY p.name ASC, p.id ASC';
            if (sortBy === 'name')
                allOrderSql = `ORDER BY p.name ${sortOrder}, p.id ASC`;
            else if (sortBy === 'salePrice')
                allOrderSql = `ORDER BY p.sale_price ${sortOrder}, p.id ASC`;
            else if (sortBy === 'retailPrice')
                allOrderSql = `ORDER BY p.retail_price ${sortOrder}, p.id ASC`;
            else if (sortBy === 'repairerPrice')
                allOrderSql = `ORDER BY p.repairer_price ${sortOrder}, p.id ASC`;
            else if (sortBy === 'purchasePrice')
                allOrderSql = `ORDER BY p.purchase_price ${sortOrder}, p.id ASC`;
            else if (sortBy === 'reference')
                allOrderSql = `ORDER BY p.reference ${sortOrder}, p.id ASC`;
            else if (sortBy === 'brand')
                allOrderSql = `ORDER BY p.brand ${sortOrder}, p.id ASC`;
            else if (sortBy === 'category')
                allOrderSql = `ORDER BY COALESCE(LOWER(c.name), '') ${sortOrder}, p.name ASC, p.id ASC`;
            else if (sortBy === 'createdAt')
                allOrderSql = `ORDER BY p.created_at ${sortOrder}, p.id ASC`;
            const allSql = `SELECT p.*, c.name AS category_name, (pi.product_id IS NOT NULL) AS has_image, pi.updated_at AS image_updated_at ${imageJoinSql} ${whereSql} ${allOrderSql}`;
            const result = await query(allSql, params);
            const products = result.rows.map(mapProductRow);
            return sendSuccess(res, products);
        }
        const countSql = `SELECT COUNT(*) as count ${fromJoinSql} ${whereSql}`;
        const countRes = await query(countSql, params);
        const total = Number(countRes.rows[0]?.count || 0);
        const effectiveLimit = hasExplicitIds && !req.query.limit
            ? Math.max(limit, parsedIds.length)
            : limit;
        const effectiveOffset = (page - 1) * effectiveLimit;
        const totalPages = Math.ceil(total / effectiveLimit) || 1;
        let orderSql = `ORDER BY p.id ${sortOrder}, p.id ASC`;
        if (sortBy === 'name')
            orderSql = `ORDER BY p.name ${sortOrder}, p.id ASC`;
        else if (sortBy === 'salePrice')
            orderSql = `ORDER BY p.sale_price ${sortOrder}, p.id ASC`;
        else if (sortBy === 'retailPrice')
            orderSql = `ORDER BY p.retail_price ${sortOrder}, p.id ASC`;
        else if (sortBy === 'repairerPrice')
            orderSql = `ORDER BY p.repairer_price ${sortOrder}, p.id ASC`;
        else if (sortBy === 'purchasePrice')
            orderSql = `ORDER BY p.purchase_price ${sortOrder}, p.id ASC`;
        else if (sortBy === 'reference')
            orderSql = `ORDER BY p.reference ${sortOrder}, p.id ASC`;
        else if (sortBy === 'brand')
            orderSql = `ORDER BY p.brand ${sortOrder}, p.id ASC`;
        else if (sortBy === 'category')
            orderSql = `ORDER BY COALESCE(LOWER(c.name), '') ${sortOrder}, p.name ASC, p.id ASC`;
        else if (sortBy === 'createdAt')
            orderSql = `ORDER BY p.created_at ${sortOrder}, p.id ASC`;
        const selectParams = [...params, effectiveLimit, effectiveOffset];
        const limitParamIdx = selectParams.length - 1;
        const offsetParamIdx = selectParams.length;
        const selectSql = `
      SELECT p.*, c.name AS category_name,
             (pi.product_id IS NOT NULL) AS has_image,
             pi.updated_at AS image_updated_at
      ${imageJoinSql}
      ${whereSql}
      ${orderSql}
      LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}
    `;
        const result = await query(selectSql, selectParams);
        const items = result.rows.map(mapProductRow);
        const statusCountsRes = await query(`
      SELECT
        COUNT(*) FILTER (WHERE active = TRUE)::int AS active_count,
        COUNT(*) FILTER (WHERE active = FALSE)::int AS archived_count
      FROM products
    `);
        const statusCountsRow = statusCountsRes.rows[0] || {};
        return sendSuccess(res, {
            items,
            pagination: {
                page,
                limit: effectiveLimit,
                total,
                totalPages,
            },
            counts: {
                active: Number(statusCountsRow.active_count || 0),
                archived: Number(statusCountsRow.archived_count || 0),
            },
        });
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.get('/export/csv', authenticate, async (req, res) => {
    try {
        const search = req.query.search?.trim();
        const brand = req.query.brand?.trim();
        const categoryIdParam = req.query.categoryId?.trim();
        const statusParam = req.query.status?.trim().toLowerCase();
        const idsParam = req.query.ids?.trim();
        let sql = 'SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON p.category_id = c.id';
        const whereClauses = [];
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
                whereClauses.push(`p.id = ANY($${params.length}::int[])`);
            }
        }
        if (!hasExplicitIds) {
            if (statusParam === 'archived') {
                whereClauses.push('p.active = FALSE');
            }
            else if (statusParam !== 'all') {
                whereClauses.push('p.active = TRUE');
            }
            if (search) {
                const p1 = params.length + 1;
                const p2 = params.length + 2;
                const p3 = params.length + 3;
                const p4 = params.length + 4;
                whereClauses.push(`(p.reference ILIKE $${p1} OR p.name ILIKE $${p2} OR p.brand ILIKE $${p3} OR COALESCE(c.name, '') ILIKE $${p4})`);
                const term = `%${search}%`;
                params.push(term, term, term, term);
            }
            if (brand && brand !== 'all') {
                params.push(brand);
                whereClauses.push(`p.brand = $${params.length}`);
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
        sql += ' ORDER BY p.name ASC, p.id ASC';
        const result = await query(sql, params);
        const products = result.rows;
        const columns = [
            { header: 'ID', key: 'id' },
            { header: 'Référence', key: 'reference' },
            { header: 'Désignation', key: 'name' },
            { header: 'Marque', key: 'brand' },
            { header: 'Catégorie', key: 'category_name', format: (p) => p.category_name || 'Non catégorisé' },
            { header: 'Prix Achat (DZD)', key: 'purchase_price' },
            { header: 'Prix Gros (DZD)', key: 'sale_price' },
            { header: 'Prix Détail (DZD)', key: 'retail_price' },
            { header: 'Prix Réparateur (DZD)', key: 'repairer_price' },
            { header: 'Stock Min Alerte', key: 'min_stock_alert' },
            { header: 'Unité', key: 'unit' },
            { header: 'Colisage (Pcs/Carton)', key: 'box_size', format: (p) => (p.box_size ? String(p.box_size) : '—') },
            { header: 'TVA (%)', key: 'tva', format: (p) => (p.tva !== undefined && p.tva !== null ? `${p.tva}%` : '19%') },
            { header: 'Actif', format: (p) => (p.active ? 'Oui' : 'Non') },
            { header: 'Date Création', key: 'created_at' },
        ];
        const csv = generateCsv(columns, products);
        const dateStr = new Date().toISOString().split('T')[0];
        return sendCsv(res, `produits_${dateStr}.csv`, csv);
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.patch('/bulk-category', authenticate, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
    try {
        const rawProductIds = req.body?.productIds;
        if (!Array.isArray(rawProductIds) || rawProductIds.length === 0) {
            return sendError(res, 'productIds array is required and must not be empty', 400);
        }
        const uniqueIds = Array.from(new Set(rawProductIds
            .map((id) => Number(id))
            .filter((id) => Number.isInteger(id) && id > 0)));
        if (uniqueIds.length === 0) {
            return sendError(res, 'No valid productIds provided', 400);
        }
        if (uniqueIds.length > 1000) {
            return sendError(res, 'Cannot bulk classify more than 1,000 products at once', 400);
        }
        const resolved = await resolveValidCategory(req.body?.categoryId);
        if ('error' in resolved) {
            return sendError(res, resolved.error, 400);
        }
        const updateRes = await query(`UPDATE products
       SET category_id = $1, updated_at = NOW()
       WHERE id = ANY($2::int[])
       RETURNING id`, [resolved.categoryId, uniqueIds]);
        const updatedCount = updateRes.rowCount || 0;
        const targetLabel = resolved.categoryName ? `"${resolved.categoryName}"` : 'Non catégorisé';
        await logAudit(req.user, 'PRODUCTS_BULK_CATEGORY_UPDATED', 'PRODUCT', resolved.categoryId ?? 'UNCATEGORIZED', `Assigned ${updatedCount} product(s) to category ${targetLabel}`);
        return sendSuccess(res, {
            updatedCount,
            categoryId: resolved.categoryId,
            categoryName: resolved.categoryName,
        }, 'Products classified successfully');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.get('/:id/image', authenticate, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return sendError(res, 'Invalid product id', 400);
        }
        const result = await query('SELECT mime_type, data, size_bytes, updated_at FROM product_images WHERE product_id = $1', [id]);
        const row = result.rows[0];
        if (!row || !row.data) {
            return sendError(res, 'Product image not found', 404);
        }
        const updatedMs = new Date(row.updated_at).getTime();
        const etag = `"pi-${id}-${updatedMs}"`;
        if (req.headers['if-none-match'] === etag) {
            res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
            res.setHeader('ETag', etag);
            return res.status(304).end();
        }
        res.setHeader('Content-Type', row.mime_type);
        res.setHeader('Content-Length', String(row.size_bytes ?? row.data.length));
        res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
        res.setHeader('ETag', etag);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.status(200).send(row.data);
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.put('/:id/image', authenticate, requireRole('ADMIN', 'MANAGER'), (req, res, next) => {
    rawImageUploadParser(req, res, (err) => {
        if (err) {
            if (err.type === 'entity.too.large' || err.status === 413) {
                return sendError(res, 'L\'image dépasse la taille maximale autorisée (512 Ko).', 413);
            }
            return sendError(res, err.message || 'Payload d\'image invalide.', 400);
        }
        next();
    });
}, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return sendError(res, 'Invalid product id', 400);
        }
        const prodRes = await query('SELECT id, name, reference FROM products WHERE id = $1', [id]);
        const product = prodRes.rows[0];
        if (!product) {
            return sendError(res, `Product not found with id ${id}`, 404);
        }
        const rawBody = req.body;
        if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
            return sendError(res, 'Aucune donnée d\'image reçue. Envoyez une image WebP, JPEG ou PNG.', 400);
        }
        if (rawBody.length > MAX_PRODUCT_IMAGE_BYTES) {
            return sendError(res, 'L\'image dépasse la taille maximale autorisée (512 Ko).', 413);
        }
        const detectedMime = detectImageMimeFromMagicBytes(rawBody);
        if (!detectedMime || !ALLOWED_IMAGE_MIMES.has(detectedMime)) {
            return sendError(res, 'Format d\'image non supporté ou fichier corrompu. Formats autorisés : WebP, JPEG, PNG.', 400);
        }
        const headerContentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (headerContentType &&
            headerContentType !== 'application/octet-stream' &&
            headerContentType !== detectedMime) {
            return sendError(res, 'Le type MIME déclaré ne correspond pas au contenu réel de l\'image.', 400);
        }
        const upsertRes = await query(`INSERT INTO product_images (product_id, mime_type, data, size_bytes, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (product_id) DO UPDATE
           SET mime_type = EXCLUDED.mime_type,
               data = EXCLUDED.data,
               size_bytes = EXCLUDED.size_bytes,
               updated_at = NOW()
         RETURNING updated_at`, [id, detectedMime, rawBody, rawBody.length]);
        const imageUpdatedAt = new Date(upsertRes.rows[0].updated_at).toISOString();
        await logAudit(req.user, 'PRODUCT_IMAGE_UPDATED', 'PRODUCT', id, `Updated photo for product ${product.name} (${product.reference}) [${detectedMime}, ${rawBody.length} bytes]`);
        return sendSuccess(res, {
            productId: id,
            hasImage: true,
            imageUpdatedAt,
            mimeType: detectedMime,
            sizeBytes: rawBody.length,
        }, 'Product image saved successfully');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.delete('/:id/image', authenticate, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return sendError(res, 'Invalid product id', 400);
        }
        const prodRes = await query('SELECT id, name, reference FROM products WHERE id = $1', [id]);
        const product = prodRes.rows[0];
        if (!product) {
            return sendError(res, `Product not found with id ${id}`, 404);
        }
        await query('DELETE FROM product_images WHERE product_id = $1', [id]);
        await logAudit(req.user, 'PRODUCT_IMAGE_DELETED', 'PRODUCT', id, `Deleted photo for product ${product.name} (${product.reference})`);
        return sendSuccess(res, {
            productId: id,
            hasImage: false,
            imageUpdatedAt: null,
        }, 'Product image deleted successfully');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.get('/:id/deletion-preview', authenticate, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return sendError(res, 'Identifiant produit invalide', 400);
        }
        const prodRes = await query('SELECT id, reference, name, active FROM products WHERE id = $1', [id]);
        const product = prodRes.rows[0];
        if (!product) {
            return sendError(res, `Produit introuvable avec l'id ${id}`, 404);
        }
        const [salesRes, purchasesRes, facturesRes, stockRes] = await Promise.all([
            query('SELECT COUNT(*)::int AS cnt FROM sale_items WHERE product_id = $1', [id]),
            query('SELECT COUNT(*)::int AS cnt FROM purchase_items WHERE product_id = $1', [id]),
            query('SELECT COUNT(*)::int AS cnt FROM facture_items WHERE product_id = $1', [id]),
            query('SELECT COALESCE(physical_quantity, 0)::int AS qty FROM stock WHERE product_id = $1', [id]),
        ]);
        const salesCount = Number(salesRes.rows[0]?.cnt || 0);
        const purchasesCount = Number(purchasesRes.rows[0]?.cnt || 0);
        const facturesCount = Number(facturesRes.rows[0]?.cnt || 0);
        const currentStock = Number(stockRes.rows[0]?.qty || 0);
        const canHardDelete = salesCount === 0 && purchasesCount === 0 && facturesCount === 0;
        return sendSuccess(res, {
            productId: product.id,
            reference: product.reference,
            name: product.name,
            active: Boolean(product.active),
            salesCount,
            purchasesCount,
            facturesCount,
            currentStock,
            canHardDelete,
            recommendedAction: canHardDelete ? 'DELETE' : 'ARCHIVE',
        });
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.delete('/:id', authenticate, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return sendError(res, 'Identifiant produit invalide', 400);
        }
        const outcome = await runTransaction(async (client) => {
            const prodRes = await client.query('SELECT * FROM products WHERE id = $1 FOR UPDATE', [id]);
            const product = prodRes.rows[0];
            if (!product) {
                return { error: `Produit introuvable avec l'id ${id}`, status: 404 };
            }
            const [salesRes, purchasesRes, facturesRes] = await Promise.all([
                client.query('SELECT COUNT(*)::int AS cnt FROM sale_items WHERE product_id = $1', [id]),
                client.query('SELECT COUNT(*)::int AS cnt FROM purchase_items WHERE product_id = $1', [id]),
                client.query('SELECT COUNT(*)::int AS cnt FROM facture_items WHERE product_id = $1', [id]),
            ]);
            const salesCount = Number(salesRes.rows[0]?.cnt || 0);
            const purchasesCount = Number(purchasesRes.rows[0]?.cnt || 0);
            const facturesCount = Number(facturesRes.rows[0]?.cnt || 0);
            const canHardDelete = salesCount === 0 && purchasesCount === 0 && facturesCount === 0;
            if (canHardDelete) {
                await client.query('DELETE FROM products WHERE id = $1', [id]);
                return {
                    action: 'DELETED',
                    product,
                    stockZeroedBy: 0,
                    counts: { salesCount, purchasesCount, facturesCount },
                };
            }
            if (!product.active) {
                return { error: 'Ce produit est déjà archivé.', status: 400 };
            }
            await client.query('UPDATE products SET active = FALSE, updated_at = NOW() WHERE id = $1', [id]);
            let stockZeroedBy = 0;
            const stockRes = await client.query('SELECT id, physical_quantity FROM stock WHERE product_id = $1 FOR UPDATE', [id]);
            const stockRow = stockRes.rows[0];
            if (stockRow && Number(stockRow.physical_quantity) !== 0) {
                const prevQty = Number(stockRow.physical_quantity);
                stockZeroedBy = prevQty;
                await client.query('UPDATE stock SET physical_quantity = 0, updated_at = NOW() WHERE id = $1', [stockRow.id]);
                await client.query(`INSERT INTO stock_movements (product_id, movement_type, quantity_change, reference, notes)
           VALUES ($1, 'ADJUSTMENT', $2, 'ARCHIVE-PRODUIT', $3)`, [
                    id,
                    -prevQty,
                    `Archivage du produit ${product.name} (${product.reference}) : remise à zéro du stock (${prevQty} → 0)`,
                ]);
            }
            return {
                action: 'ARCHIVED',
                product,
                stockZeroedBy,
                counts: { salesCount, purchasesCount, facturesCount },
            };
        });
        if ('error' in outcome) {
            return sendError(res, outcome.error ?? 'Operation failed', outcome.status);
        }
        if (outcome.action === 'DELETED') {
            await logAudit(req.user, 'PRODUCT_DELETED', 'PRODUCT', id, `Permanently deleted unused product ${outcome.product.name} (${outcome.product.reference})`);
            return sendSuccess(res, {
                id,
                reference: outcome.product.reference,
                name: outcome.product.name,
                action: 'DELETED',
                stockZeroedBy: 0,
                counts: outcome.counts,
            }, 'Produit supprimé définitivement');
        }
        const stockAuditSuffix = outcome.stockZeroedBy !== 0
            ? ` — stock remis à zéro (${outcome.stockZeroedBy} → 0)`
            : '';
        await logAudit(req.user, 'PRODUCT_ARCHIVED', 'PRODUCT', id, `Archived product ${outcome.product.name} (${outcome.product.reference}) [ventes: ${outcome.counts.salesCount}, achats: ${outcome.counts.purchasesCount}, factures: ${outcome.counts.facturesCount}]${stockAuditSuffix}`);
        return sendSuccess(res, {
            id,
            reference: outcome.product.reference,
            name: outcome.product.name,
            action: 'ARCHIVED',
            stockZeroedBy: outcome.stockZeroedBy,
            counts: outcome.counts,
        }, 'Produit archivé avec succès');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.post('/:id/restore', authenticate, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return sendError(res, 'Identifiant produit invalide', 400);
        }
        const prodRes = await query('SELECT * FROM products WHERE id = $1', [id]);
        const current = prodRes.rows[0];
        if (!current) {
            return sendError(res, `Produit introuvable avec l'id ${id}`, 404);
        }
        if (current.active) {
            return sendError(res, 'Ce produit est déjà actif.', 400);
        }
        await query('UPDATE products SET active = TRUE, updated_at = NOW() WHERE id = $1', [id]);
        const refreshedRes = await query(`SELECT p.*, c.name AS category_name,
              (pi.product_id IS NOT NULL) AS has_image,
              pi.updated_at AS image_updated_at
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN product_images pi ON pi.product_id = p.id
       WHERE p.id = $1`, [id]);
        const restored = refreshedRes.rows[0];
        await logAudit(req.user, 'PRODUCT_RESTORED', 'PRODUCT', id, `Restored archived product ${current.name} (${current.reference})`);
        return sendSuccess(res, mapProductRow(restored), 'Produit restauré avec succès');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.get('/:id', authenticate, async (req, res) => {
    try {
        const id = Number(req.params.id);
        const result = await query(`SELECT p.*, c.name AS category_name,
              (pi.product_id IS NOT NULL) AS has_image,
              pi.updated_at AS image_updated_at
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN product_images pi ON pi.product_id = p.id
       WHERE p.id = $1`, [id]);
        const p = result.rows[0];
        if (!p) {
            return sendError(res, `Product not found with id ${id}`, 404);
        }
        return sendSuccess(res, mapProductRow(p));
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.post('/', authenticate, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
    try {
        const { reference, name, brand, categoryId, description, purchasePrice, salePrice, retailPrice, repairerPrice, facturePrice, minStockAlert, unit, boxSize, tva, } = req.body;
        if (!reference || !name || purchasePrice === undefined || salePrice === undefined) {
            return sendError(res, 'Reference, name, purchasePrice, and salePrice are required', 400);
        }
        const parsedPurchase = Number(purchasePrice);
        const parsedSale = Number(salePrice);
        const parsedRetail = (retailPrice === undefined || retailPrice === null || retailPrice === '') ? 0 : Number(retailPrice);
        const parsedRepairer = (repairerPrice === undefined || repairerPrice === null || repairerPrice === '') ? 0 : Number(repairerPrice);
        const validFacturePrice = facturePrice !== undefined && facturePrice !== null && facturePrice !== '' ? Number(facturePrice) : null;
        if (isNaN(parsedPurchase) || parsedPurchase < 0 ||
            isNaN(parsedSale) || parsedSale < 0 ||
            isNaN(parsedRetail) || parsedRetail < 0 ||
            isNaN(parsedRepairer) || parsedRepairer < 0 ||
            (validFacturePrice !== null && (isNaN(validFacturePrice) || validFacturePrice < 0))) {
            return sendError(res, 'Prices must be valid non-negative numbers', 400);
        }
        const resolvedCategory = await resolveValidCategory(categoryId);
        if ('error' in resolvedCategory) {
            return sendError(res, resolvedCategory.error, 400);
        }
        const companyRes = await query('SELECT default_brand FROM company_settings WHERE id = 1');
        const configuredDefaultBrand = String(companyRes.rows[0]?.default_brand || '').trim();
        const validBrand = (typeof brand === 'string' && brand.trim()) ? brand.trim() : configuredDefaultBrand;
        const existing = await query('SELECT id, active FROM products WHERE reference = $1', [reference]);
        if (existing.rowCount && existing.rowCount > 0) {
            if (!existing.rows[0].active) {
                return sendError(res, `Un produit archivé porte déjà la référence "${reference}". Restaurez-le depuis l'onglet Archivés ou utilisez une autre référence.`, 400);
            }
            return sendError(res, `Product with reference ${reference} already exists`, 400);
        }
        const validBoxSize = Math.max(0, Number(boxSize) || 0);
        const validMinStockAlert = minStockAlert !== undefined ? Math.max(0, parseInt(minStockAlert, 10) || 0) : 1;
        const validTva = tva !== undefined ? Math.max(0, Number(tva) || 0) : 19.0;
        const insertRes = await query(`
      INSERT INTO products (reference, name, brand, category_id, description, purchase_price, sale_price, retail_price, repairer_price, facture_price, min_stock_alert, unit, box_size, tva, active)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, TRUE)
      RETURNING *
    `, [
            reference,
            name,
            validBrand,
            resolvedCategory.categoryId,
            description || '',
            parsedPurchase,
            parsedSale,
            parsedRetail,
            parsedRepairer,
            validFacturePrice,
            validMinStockAlert,
            unit || 'PIECE',
            validBoxSize,
            validTva,
        ]);
        const p = insertRes.rows[0];
        await logAudit(req.user, 'PRODUCT_CREATED', 'PRODUCT', p.id, `Created product ${name} (${reference}) — Gros: ${parsedSale} DZD, Détail: ${parsedRetail} DZD, Réparateur: ${parsedRepairer} DZD`);
        return sendSuccess(res, mapProductRow({ ...p, category_name: resolvedCategory.categoryName }), 'Product created successfully', 201);
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.patch('/:id/price', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { purchasePrice, salePrice, retailPrice, repairerPrice } = req.body;
        const currentRes = await query('SELECT * FROM products WHERE id = $1', [id]);
        const current = currentRes.rows[0];
        if (!current) {
            return sendError(res, `Product not found with id ${id}`, 404);
        }
        const updatedPurchase = purchasePrice !== undefined ? Number(purchasePrice) : Number(current.purchase_price);
        const updatedSale = salePrice !== undefined ? Number(salePrice) : Number(current.sale_price);
        const updatedRetail = retailPrice !== undefined
            ? (retailPrice === null || retailPrice === '' ? 0 : Number(retailPrice))
            : Number(current.retail_price ?? 0);
        const updatedRepairer = repairerPrice !== undefined
            ? (repairerPrice === null || repairerPrice === '' ? 0 : Number(repairerPrice))
            : Number(current.repairer_price ?? 0);
        if (isNaN(updatedPurchase) || updatedPurchase < 0 ||
            isNaN(updatedSale) || updatedSale < 0 ||
            isNaN(updatedRetail) || updatedRetail < 0 ||
            isNaN(updatedRepairer) || updatedRepairer < 0) {
            return sendError(res, 'Prices must be valid non-negative numbers', 400);
        }
        await query(`
      UPDATE products
      SET purchase_price = $1, sale_price = $2, retail_price = $3, repairer_price = $4, updated_at = NOW()
      WHERE id = $5
    `, [updatedPurchase, updatedSale, updatedRetail, updatedRepairer, id]);
        const refreshedRes = await query(`SELECT p.*, c.name AS category_name,
              (pi.product_id IS NOT NULL) AS has_image,
              pi.updated_at AS image_updated_at
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN product_images pi ON pi.product_id = p.id
       WHERE p.id = $1`, [id]);
        const p = refreshedRes.rows[0];
        await logAudit(req.user, 'PRODUCT_PRICE_UPDATED', 'PRODUCT', id, `Updated prices for ${current.name} (Achat: ${updatedPurchase} DZD, Gros: ${updatedSale} DZD, Détail: ${updatedRetail} DZD, Réparateur: ${updatedRepairer} DZD)`);
        return sendSuccess(res, mapProductRow(p), 'Product prices updated successfully');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.put('/:id', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { name, brand, categoryId, description, purchasePrice, salePrice, retailPrice, repairerPrice, facturePrice, minStockAlert, unit, boxSize, tva, active } = req.body;
        const currentRes = await query('SELECT * FROM products WHERE id = $1', [id]);
        const current = currentRes.rows[0];
        if (!current) {
            return sendError(res, `Product not found with id ${id}`, 404);
        }
        let updatedCategoryId = current.category_id ?? null;
        if (categoryId !== undefined) {
            const resolvedCategory = await resolveValidCategory(categoryId);
            if ('error' in resolvedCategory) {
                return sendError(res, resolvedCategory.error, 400);
            }
            updatedCategoryId = resolvedCategory.categoryId;
        }
        const updatedName = name !== undefined ? name : current.name;
        const updatedBrand = brand !== undefined ? ((typeof brand === 'string' && brand.trim()) ? brand.trim() : current.brand) : current.brand;
        const updatedDesc = description !== undefined ? description : current.description;
        const updatedPurchase = purchasePrice !== undefined ? Number(purchasePrice) : Number(current.purchase_price);
        const updatedSale = salePrice !== undefined ? Number(salePrice) : Number(current.sale_price);
        const updatedRetail = retailPrice !== undefined
            ? (retailPrice === null || retailPrice === '' ? 0 : Number(retailPrice))
            : Number(current.retail_price ?? 0);
        const updatedRepairer = repairerPrice !== undefined
            ? (repairerPrice === null || repairerPrice === '' ? 0 : Number(repairerPrice))
            : Number(current.repairer_price ?? 0);
        const updatedFacturePrice = facturePrice !== undefined ? (facturePrice !== null && facturePrice !== '' ? Number(facturePrice) : null) : (current.facture_price !== null && current.facture_price !== undefined ? Number(current.facture_price) : null);
        if (isNaN(updatedPurchase) || updatedPurchase < 0 ||
            isNaN(updatedSale) || updatedSale < 0 ||
            isNaN(updatedRetail) || updatedRetail < 0 ||
            isNaN(updatedRepairer) || updatedRepairer < 0 ||
            (updatedFacturePrice !== null && (isNaN(updatedFacturePrice) || updatedFacturePrice < 0))) {
            return sendError(res, 'Prices must be valid non-negative numbers', 400);
        }
        const updatedAlert = minStockAlert !== undefined ? Math.max(0, parseInt(minStockAlert, 10) || 0) : current.min_stock_alert;
        const updatedUnit = unit !== undefined ? unit : current.unit;
        const updatedBoxSize = boxSize !== undefined ? Math.max(0, Number(boxSize) || 0) : current.box_size;
        const updatedTva = tva !== undefined ? Math.max(0, Number(tva) || 0) : Number(current.tva !== undefined && current.tva !== null ? current.tva : 19);
        const updatedActive = active !== undefined ? Boolean(active) : Boolean(current.active);
        await query(`
      UPDATE products
      SET name = $1, brand = $2, category_id = $3, description = $4, purchase_price = $5, sale_price = $6,
          retail_price = $7, repairer_price = $8,
          min_stock_alert = $9, unit = $10, box_size = $11, tva = $12, active = $13, facture_price = $14, updated_at = NOW()
      WHERE id = $15
    `, [updatedName, updatedBrand, updatedCategoryId, updatedDesc, updatedPurchase, updatedSale, updatedRetail, updatedRepairer, updatedAlert, updatedUnit, updatedBoxSize, updatedTva, updatedActive, updatedFacturePrice, id]);
        const refreshedRes = await query(`SELECT p.*, c.name AS category_name,
              (pi.product_id IS NOT NULL) AS has_image,
              pi.updated_at AS image_updated_at
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN product_images pi ON pi.product_id = p.id
       WHERE p.id = $1`, [id]);
        const p = refreshedRes.rows[0];
        await logAudit(req.user, 'PRODUCT_UPDATED', 'PRODUCT', id, `Updated product ${updatedName} (Achat: ${updatedPurchase} DZD, Gros: ${updatedSale} DZD, Détail: ${updatedRetail} DZD, Réparateur: ${updatedRepairer} DZD)`);
        return sendSuccess(res, mapProductRow(p), 'Product updated successfully');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.post('/import-batch', authenticate, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
    try {
        const items = req.body.items;
        if (!Array.isArray(items) || items.length === 0) {
            return sendError(res, 'items array is required and must not be empty', 400);
        }
        if (items.length > 2500) {
            return sendError(res, 'Batch exceeds maximum allowed size of 2,500 items per request', 400);
        }
        const sanitizedMap = new Map();
        const companyRes = await query('SELECT default_brand FROM company_settings WHERE id = 1');
        const configuredDefaultBrand = String(companyRes.rows[0]?.default_brand || '').trim();
        for (const item of items) {
            const ref = String(item.code || item.reference || '').trim().toUpperCase();
            if (!ref)
                continue;
            const name = String(item.name || item.designation || '').trim() || `Produit ${ref}`;
            const brand = String(item.brand || '').trim() || configuredDefaultBrand;
            let stock = 0;
            if (item.stock !== undefined && item.stock !== null && item.stock !== '') {
                const parsed = typeof item.stock === 'number'
                    ? item.stock
                    : parseFloat(String(item.stock).replace(',', '.'));
                if (!isNaN(parsed) && parsed > 0) {
                    stock = Math.floor(parsed);
                }
            }
            let purchasePrice = 0.0;
            if (item.purchasePrice !== undefined && item.purchasePrice !== null && item.purchasePrice !== '') {
                const parsed = typeof item.purchasePrice === 'number'
                    ? item.purchasePrice
                    : parseFloat(String(item.purchasePrice).replace(',', '.'));
                if (!isNaN(parsed) && parsed >= 0)
                    purchasePrice = Number(parsed.toFixed(2));
            }
            let salePrice = 0.0;
            if (item.salePrice !== undefined && item.salePrice !== null && item.salePrice !== '') {
                const parsed = typeof item.salePrice === 'number'
                    ? item.salePrice
                    : parseFloat(String(item.salePrice).replace(',', '.'));
                if (!isNaN(parsed) && parsed >= 0)
                    salePrice = Number(parsed.toFixed(2));
            }
            let retailPrice = 0.0;
            if (item.retailPrice !== undefined && item.retailPrice !== null && item.retailPrice !== '') {
                const parsed = typeof item.retailPrice === 'number'
                    ? item.retailPrice
                    : parseFloat(String(item.retailPrice).replace(',', '.'));
                if (!isNaN(parsed) && parsed >= 0)
                    retailPrice = Number(parsed.toFixed(2));
            }
            let repairerPrice = 0.0;
            if (item.repairerPrice !== undefined && item.repairerPrice !== null && item.repairerPrice !== '') {
                const parsed = typeof item.repairerPrice === 'number'
                    ? item.repairerPrice
                    : parseFloat(String(item.repairerPrice).replace(',', '.'));
                if (!isNaN(parsed) && parsed >= 0)
                    repairerPrice = Number(parsed.toFixed(2));
            }
            let tva = 19.0;
            if (item.tva !== undefined && item.tva !== null && item.tva !== '') {
                const parsed = typeof item.tva === 'number'
                    ? item.tva
                    : parseFloat(String(item.tva).replace(',', '.'));
                if (!isNaN(parsed) && parsed >= 0)
                    tva = Number(parsed.toFixed(2));
            }
            let boxSize = 0;
            if (item.boxSize !== undefined && item.boxSize !== null && item.boxSize !== '') {
                const parsed = typeof item.boxSize === 'number'
                    ? item.boxSize
                    : parseInt(String(item.boxSize), 10);
                if (!isNaN(parsed) && parsed >= 0)
                    boxSize = parsed;
            }
            let minStockAlert = 1;
            if (item.minStockAlert !== undefined && item.minStockAlert !== null && item.minStockAlert !== '') {
                const parsed = typeof item.minStockAlert === 'number'
                    ? item.minStockAlert
                    : parseInt(String(item.minStockAlert), 10);
                if (!isNaN(parsed) && parsed >= 0)
                    minStockAlert = parsed;
            }
            sanitizedMap.set(ref, {
                reference: ref,
                name,
                brand,
                purchasePrice,
                salePrice,
                retailPrice,
                repairerPrice,
                tva,
                boxSize,
                minStockAlert,
                stock,
            });
        }
        const cleanItems = Array.from(sanitizedMap.values());
        if (cleanItems.length === 0) {
            return sendError(res, 'No valid items with non-empty reference code found in batch', 400);
        }
        const result = await runTransaction(async (client) => {
            const refs = cleanItems.map((i) => i.reference);
            const names = cleanItems.map((i) => i.name);
            const brands = cleanItems.map((i) => i.brand);
            const descriptions = cleanItems.map(() => '');
            const purchases = cleanItems.map((i) => i.purchasePrice);
            const sales = cleanItems.map((i) => i.salePrice);
            const retails = cleanItems.map((i) => i.retailPrice);
            const repairers = cleanItems.map((i) => i.repairerPrice);
            const alerts = cleanItems.map((i) => i.minStockAlert);
            const units = cleanItems.map(() => 'PIECE');
            const boxSizes = cleanItems.map((i) => i.boxSize);
            const tvas = cleanItems.map((i) => i.tva);
            const actives = cleanItems.map(() => true);
            const insertProductsSql = `
        INSERT INTO products (reference, name, brand, description, purchase_price, sale_price, retail_price, repairer_price, min_stock_alert, unit, box_size, tva, active)
        SELECT * FROM UNNEST(
          $1::varchar[],
          $2::varchar[],
          $3::varchar[],
          $4::text[],
          $5::numeric[],
          $6::numeric[],
          $7::numeric[],
          $8::numeric[],
          $9::int[],
          $10::varchar[],
          $11::int[],
          $12::numeric[],
          $13::boolean[]
        )
        ON CONFLICT (reference) DO NOTHING
        RETURNING id, reference
      `;
            const insertProductsRes = await client.query(insertProductsSql, [
                refs, names, brands, descriptions, purchases, sales, retails, repairers, alerts, units, boxSizes, tvas, actives
            ]);
            const newlyCreatedCount = insertProductsRes.rowCount || 0;
            const lookupSql = `
        SELECT p.id, p.reference, COALESCE(s.physical_quantity, 0) as current_qty
        FROM products p
        LEFT JOIN stock s ON s.product_id = p.id
        WHERE p.reference = ANY($1::varchar[]) AND p.active = TRUE
      `;
            const lookupRes = await client.query(lookupSql, [refs]);
            const productLookup = new Map();
            for (const row of lookupRes.rows) {
                productLookup.set(row.reference, {
                    id: Number(row.id),
                    currentQty: Number(row.current_qty),
                });
            }
            const stockProductIds = [];
            const stockQuantities = [];
            const movementProductIds = [];
            const movementQtyChanges = [];
            for (const item of cleanItems) {
                const info = productLookup.get(item.reference);
                if (!info)
                    continue;
                stockProductIds.push(info.id);
                stockQuantities.push(item.stock);
                const qtyDiff = item.stock - info.currentQty;
                if (item.stock > 0 || qtyDiff !== 0) {
                    movementProductIds.push(info.id);
                    movementQtyChanges.push(item.stock > 0 && info.currentQty === 0 ? item.stock : qtyDiff);
                }
            }
            if (stockProductIds.length > 0) {
                const upsertStockSql = `
          INSERT INTO stock (product_id, physical_quantity, updated_at)
          SELECT u.product_id, u.qty, NOW()
          FROM UNNEST($1::int[], $2::int[]) AS u(product_id, qty)
          ON CONFLICT (product_id)
          DO UPDATE SET
            physical_quantity = EXCLUDED.physical_quantity,
            updated_at = NOW()
        `;
                await client.query(upsertStockSql, [stockProductIds, stockQuantities]);
            }
            if (movementProductIds.length > 0) {
                const insertMovementsSql = `
          INSERT INTO stock_movements (product_id, movement_type, quantity_change, reference, notes, created_at)
          SELECT u.product_id, 'INITIAL_STOCK', u.qty_diff, 'IMPORT-EXCEL', 'Import initial stock depuis Excel', NOW()
          FROM UNNEST($1::int[], $2::int[]) AS u(product_id, qty_diff)
          WHERE u.qty_diff != 0
        `;
                await client.query(insertMovementsSql, [movementProductIds, movementQtyChanges]);
            }
            return {
                processed: cleanItems.length,
                created: newlyCreatedCount,
                existing: cleanItems.length - newlyCreatedCount,
                stockUpdated: stockProductIds.length,
            };
        });
        await logAudit(req.user, 'EXCEL_IMPORT_BATCH', 'STOCK', 'STORE', `Imported batch of ${result.processed} items (${result.created} created, ${result.existing} matched existing)`);
        return sendSuccess(res, result, 'Batch imported successfully');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
export default router;
