import { Router } from 'express';
import { query } from '../db/database.js';
import { sendSuccess, sendError } from '../common/response.js';
import { authenticate, requireRole, AuthRequest, logAudit } from '../middleware/auth.js';

const router = Router();

function mapCategoryRow(row: any) {
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description || '',
    productCount: Number(row.product_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

router.get('/', authenticate, async (_req: AuthRequest, res) => {
  try {
    const result = await query(`
      SELECT
        c.id,
        c.name,
        c.description,
        c.created_at,
        c.updated_at,
        COUNT(p.id)::int AS product_count
      FROM categories c
      LEFT JOIN products p ON p.category_id = c.id AND p.active = TRUE
      GROUP BY c.id
      ORDER BY LOWER(c.name) ASC, c.id ASC
    `);
    return sendSuccess(res, result.rows.map(mapCategoryRow));
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

router.post('/', authenticate, requireRole('ADMIN', 'MANAGER'), async (req: AuthRequest, res) => {
  try {
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const rawDescription = typeof req.body?.description === 'string' ? req.body.description.trim() : '';

    if (!rawName) {
      return sendError(res, 'Le nom de la catégorie est obligatoire', 400);
    }
    if (rawName.length > 100) {
      return sendError(res, 'Le nom de la catégorie ne doit pas dépasser 100 caractères', 400);
    }

    const existing = await query(
      'SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER($1)',
      [rawName]
    );
    if (existing.rowCount && existing.rowCount > 0) {
      return sendError(res, `La catégorie "${rawName}" existe déjà`, 409);
    }

    const insertRes = await query(
      `INSERT INTO categories (name, description)
       VALUES ($1, $2)
       RETURNING id, name, description, created_at, updated_at, 0::int AS product_count`,
      [rawName, rawDescription]
    );

    const created = mapCategoryRow(insertRes.rows[0]);
    await logAudit(req.user, 'CATEGORY_CREATED', 'CATEGORY', created.id, `Created category "${created.name}"`);

    return sendSuccess(res, created, 'Category created successfully', 201);
  } catch (err: any) {
    if (err?.code === '23505') {
      return sendError(res, 'Une catégorie portant ce nom existe déjà', 409);
    }
    return sendError(res, err.message, 500);
  }
});

router.put('/:id', authenticate, requireRole('ADMIN', 'MANAGER'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return sendError(res, 'Invalid category id', 400);
    }

    const currentRes = await query('SELECT * FROM categories WHERE id = $1', [id]);
    const current = currentRes.rows[0];
    if (!current) {
      return sendError(res, `Category not found with id ${id}`, 404);
    }

    const rawName = req.body?.name !== undefined
      ? (typeof req.body.name === 'string' ? req.body.name.trim() : '')
      : current.name;
    const rawDescription = req.body?.description !== undefined
      ? (typeof req.body.description === 'string' ? req.body.description.trim() : '')
      : (current.description || '');

    if (!rawName) {
      return sendError(res, 'Le nom de la catégorie est obligatoire', 400);
    }
    if (rawName.length > 100) {
      return sendError(res, 'Le nom de la catégorie ne doit pas dépasser 100 caractères', 400);
    }

    const duplicate = await query(
      'SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER($1) AND id != $2',
      [rawName, id]
    );
    if (duplicate.rowCount && duplicate.rowCount > 0) {
      return sendError(res, `La catégorie "${rawName}" existe déjà`, 409);
    }

    const updateRes = await query(
      `UPDATE categories
       SET name = $1, description = $2, updated_at = NOW()
       WHERE id = $3
       RETURNING id, name, description, created_at, updated_at`,
      [rawName, rawDescription, id]
    );

    const countRes = await query('SELECT COUNT(*)::int AS product_count FROM products WHERE category_id = $1 AND active = TRUE', [id]);
    const updated = mapCategoryRow({
      ...updateRes.rows[0],
      product_count: countRes.rows[0]?.product_count ?? 0,
    });

    await logAudit(
      req.user,
      'CATEGORY_UPDATED',
      'CATEGORY',
      id,
      `Updated category "${current.name}" -> "${updated.name}"`
    );

    return sendSuccess(res, updated, 'Category updated successfully');
  } catch (err: any) {
    if (err?.code === '23505') {
      return sendError(res, 'Une catégorie portant ce nom existe déjà', 409);
    }
    return sendError(res, err.message, 500);
  }
});

router.delete('/:id', authenticate, requireRole('ADMIN', 'MANAGER'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return sendError(res, 'Invalid category id', 400);
    }

    const currentRes = await query('SELECT id, name FROM categories WHERE id = $1', [id]);
    const current = currentRes.rows[0];
    if (!current) {
      return sendError(res, `Category not found with id ${id}`, 404);
    }

    const countRes = await query('SELECT COUNT(*)::int AS count FROM products WHERE category_id = $1', [id]);
    const unassignedProductsCount = Number(countRes.rows[0]?.count ?? 0);

    await query('DELETE FROM categories WHERE id = $1', [id]);

    await logAudit(
      req.user,
      'CATEGORY_DELETED',
      'CATEGORY',
      id,
      `Deleted category "${current.name}" (${unassignedProductsCount} products unassigned)`
    );

    return sendSuccess(
      res,
      {
        id,
        name: current.name,
        unassignedProductsCount,
      },
      'Category deleted successfully'
    );
  } catch (err: any) {
    return sendError(res, err.message, 500);
  }
});

export default router;
