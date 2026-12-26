import { Router } from 'express';
import { query } from '../db/database.js';
import { sendSuccess, sendError } from '../common/response.js';
import { authenticate, requireRole, logAudit } from '../middleware/auth.js';
const router = Router();
router.get('/', authenticate, async (req, res) => {
    try {
        const startDate = req.query.startDate;
        const endDate = req.query.endDate;
        const category = req.query.category;
        const search = req.query.search?.trim();
        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 25));
        const offset = (page - 1) * limit;
        let baseFromWhere = `FROM expenses e`;
        const params = [];
        const conditions = [];
        if (startDate && endDate) {
            params.push(startDate);
            const pStart = params.length;
            params.push(endDate);
            const pEnd = params.length;
            conditions.push(`(e.expense_date::date >= $${pStart}::date AND e.expense_date::date <= $${pEnd}::date)`);
        }
        else if (startDate) {
            params.push(startDate);
            conditions.push(`e.expense_date::date >= $${params.length}::date`);
        }
        else if (endDate) {
            params.push(endDate);
            conditions.push(`e.expense_date::date <= $${params.length}::date`);
        }
        if (category && category.trim()) {
            params.push(category.trim());
            conditions.push(`e.category = $${params.length}`);
        }
        if (search) {
            const p1 = params.length + 1;
            const p2 = params.length + 2;
            conditions.push(`(e.description ILIKE $${p1} OR e.category ILIKE $${p2})`);
            const searchPattern = `%${search}%`;
            params.push(searchPattern, searchPattern);
        }
        if (conditions.length > 0) {
            baseFromWhere += ' WHERE ' + conditions.join(' AND ');
        }
        const countQuery = `
      SELECT COUNT(*) as count, COALESCE(SUM(e.amount), 0) as total_amount
      ${baseFromWhere}
    `;
        const countRes = await query(countQuery, params);
        const total = Number(countRes.rows[0]?.count || 0);
        const totalAmount = Number(countRes.rows[0]?.total_amount || 0);
        const selectParams = [...params, limit, offset];
        const limitIdx = selectParams.length - 1;
        const offsetIdx = selectParams.length;
        const selectQuery = `
      SELECT e.id, e.category, e.amount, e.description, e.expense_date, e.created_at
      ${baseFromWhere}
      ORDER BY e.expense_date DESC, e.id DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `;
        const result = await query(selectQuery, selectParams);
        const expenses = result.rows.map((e) => ({
            id: e.id,
            category: e.category,
            amount: Number(e.amount),
            description: e.description,
            expenseDate: e.expense_date,
            createdAt: e.created_at,
        }));
        return sendSuccess(res, {
            items: expenses,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit) || 1,
            },
            summary: {
                totalAmount,
            },
        });
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.post('/', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req, res) => {
    try {
        const { category, amount, description, expenseDate } = req.body;
        if (!category || amount === undefined || Number(amount) <= 0) {
            return sendError(res, 'category and positive amount are required', 400);
        }
        const insertRes = await query(`
      INSERT INTO expenses (category, amount, description, expense_date)
      VALUES ($1, $2, $3, $4)
      RETURNING *
    `, [
            category,
            Number(amount),
            description || '',
            expenseDate || new Date().toISOString().substring(0, 10),
        ]);
        const expense = insertRes.rows[0];
        await logAudit(req.user, 'EXPENSE_RECORDED', 'EXPENSE', expense.id, `Recorded ${category} expense of ${amount} DZD`);
        return sendSuccess(res, {
            id: expense.id,
            category: expense.category,
            amount: Number(expense.amount),
            description: expense.description,
            expenseDate: expense.expense_date,
            createdAt: expense.created_at,
        }, 'Expense recorded successfully', 201);
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.put('/:id', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { category, amount, description, expenseDate } = req.body;
        const currentRes = await query('SELECT * FROM expenses WHERE id = $1', [id]);
        const current = currentRes.rows[0];
        if (!current)
            return sendError(res, `Expense not found with id ${id}`, 404);
        const updatedCategory = category || current.category;
        const updatedAmount = amount !== undefined ? Number(amount) : Number(current.amount);
        const updatedDesc = description !== undefined ? description : current.description;
        const updatedDate = expenseDate || current.expense_date;
        if (updatedAmount <= 0) {
            return sendError(res, 'Le montant de la dépense doit être strictement positif', 400);
        }
        const updateRes = await query(`
      UPDATE expenses
      SET category = $1, amount = $2, description = $3, expense_date = $4
      WHERE id = $5
      RETURNING *
    `, [updatedCategory, updatedAmount, updatedDesc, updatedDate, id]);
        const updated = updateRes.rows[0];
        await logAudit(req.user, 'EXPENSE_UPDATED', 'EXPENSE', id, `Updated ${updatedCategory} expense to ${updatedAmount} DZD`, JSON.stringify(current), JSON.stringify(updated));
        return sendSuccess(res, {
            id: updated.id,
            category: updated.category,
            amount: Number(updated.amount),
            description: updated.description,
            expenseDate: updated.expense_date,
            createdAt: updated.created_at,
        }, 'Expense updated successfully');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
router.delete('/:id', authenticate, requireRole('ADMIN', 'MANAGER', 'ACCOUNTANT'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        const currentRes = await query('SELECT * FROM expenses WHERE id = $1', [id]);
        const current = currentRes.rows[0];
        if (!current)
            return sendError(res, `Expense not found with id ${id}`, 404);
        await query('DELETE FROM expenses WHERE id = $1', [id]);
        await logAudit(req.user, 'EXPENSE_DELETED', 'EXPENSE', id, `Deleted ${current.category} expense of ${current.amount} DZD`, JSON.stringify(current), null);
        return sendSuccess(res, { id }, 'Expense deleted successfully');
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
export default router;
