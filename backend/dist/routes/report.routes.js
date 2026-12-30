import { Router } from 'express';
import { query } from '../db/database.js';
import { sendSuccess, sendError } from '../common/response.js';
import { authenticate } from '../middleware/auth.js';
const router = Router();
function formatDateStr(d) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}
router.get(['/dashboard', '/dashboard-metrics'], authenticate, async (req, res) => {
    try {
        const preset = req.query.preset || 'thisMonth';
        const customStart = req.query.startDate;
        const customEnd = req.query.endDate;
        const now = new Date();
        let startDate = '';
        let endDate = '';
        let priorStartDate = '';
        let priorEndDate = '';
        let periodLabel = 'Ce Mois-ci';
        let priorPeriodLabel = 'vs mois précédent';
        if (preset === 'today') {
            startDate = formatDateStr(now);
            endDate = formatDateStr(now);
            const yesterday = new Date(now);
            yesterday.setDate(now.getDate() - 1);
            priorStartDate = formatDateStr(yesterday);
            priorEndDate = formatDateStr(yesterday);
            periodLabel = "Aujourd'hui";
            priorPeriodLabel = 'vs hier';
        }
        else if (preset === 'yesterday') {
            const yest = new Date(now);
            yest.setDate(now.getDate() - 1);
            startDate = formatDateStr(yest);
            endDate = formatDateStr(yest);
            const dayBefore = new Date(now);
            dayBefore.setDate(now.getDate() - 2);
            priorStartDate = formatDateStr(dayBefore);
            priorEndDate = formatDateStr(dayBefore);
            periodLabel = 'Hier';
            priorPeriodLabel = 'vs avant-hier';
        }
        else if (preset === 'last7days') {
            const start = new Date(now);
            start.setDate(now.getDate() - 6);
            startDate = formatDateStr(start);
            endDate = formatDateStr(now);
            const pEnd = new Date(start);
            pEnd.setDate(start.getDate() - 1);
            const pStart = new Date(pEnd);
            pStart.setDate(pEnd.getDate() - 6);
            priorStartDate = formatDateStr(pStart);
            priorEndDate = formatDateStr(pEnd);
            periodLabel = '7 Derniers Jours';
            priorPeriodLabel = 'vs 7j précédents';
        }
        else if (preset === 'last30days') {
            const start = new Date(now);
            start.setDate(now.getDate() - 29);
            startDate = formatDateStr(start);
            endDate = formatDateStr(now);
            const pEnd = new Date(start);
            pEnd.setDate(start.getDate() - 1);
            const pStart = new Date(pEnd);
            pStart.setDate(pEnd.getDate() - 29);
            priorStartDate = formatDateStr(pStart);
            priorEndDate = formatDateStr(pEnd);
            periodLabel = '30 Derniers Jours';
            priorPeriodLabel = 'vs 30j précédents';
        }
        else if (preset === 'lastMonth') {
            const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);
            startDate = formatDateStr(lastMonthDate);
            endDate = formatDateStr(lastMonthEnd);
            const twoMonthsAgoDate = new Date(now.getFullYear(), now.getMonth() - 2, 1);
            const twoMonthsAgoEnd = new Date(now.getFullYear(), now.getMonth() - 1, 0);
            priorStartDate = formatDateStr(twoMonthsAgoDate);
            priorEndDate = formatDateStr(twoMonthsAgoEnd);
            periodLabel = 'Mois Précédent';
            priorPeriodLabel = "vs mois d'avant";
        }
        else if (preset === 'thisYear') {
            const start = new Date(now.getFullYear(), 0, 1);
            startDate = formatDateStr(start);
            endDate = formatDateStr(now);
            const pStart = new Date(now.getFullYear() - 1, 0, 1);
            const pEnd = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
            priorStartDate = formatDateStr(pStart);
            priorEndDate = formatDateStr(pEnd);
            periodLabel = 'Année en cours';
            priorPeriodLabel = 'vs même période an dernier';
        }
        else if (preset === 'lastYear') {
            const start = new Date(now.getFullYear() - 1, 0, 1);
            const end = new Date(now.getFullYear() - 1, 11, 31);
            startDate = formatDateStr(start);
            endDate = formatDateStr(end);
            const pStart = new Date(now.getFullYear() - 2, 0, 1);
            const pEnd = new Date(now.getFullYear() - 2, 11, 31);
            priorStartDate = formatDateStr(pStart);
            priorEndDate = formatDateStr(pEnd);
            periodLabel = 'Année Précédente';
            priorPeriodLabel = 'vs 2 ans plus tôt';
        }
        else if (customStart && customEnd) {
            startDate = customStart;
            endDate = customEnd;
            const s = new Date(customStart);
            const e = new Date(customEnd);
            const diffTime = Math.abs(e.getTime() - s.getTime());
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
            const pEnd = new Date(s);
            pEnd.setDate(s.getDate() - 1);
            const pStart = new Date(pEnd);
            pStart.setDate(pEnd.getDate() - (diffDays - 1));
            priorStartDate = formatDateStr(pStart);
            priorEndDate = formatDateStr(pEnd);
            periodLabel = `Du ${startDate} au ${endDate}`;
            priorPeriodLabel = 'vs période précédente';
        }
        else {
            const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
            startDate = formatDateStr(firstDay);
            endDate = formatDateStr(now);
            const lastMonthFirst = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const lastMonthEquivalent = new Date(now.getFullYear(), now.getMonth() - 1, Math.min(now.getDate(), 28));
            priorStartDate = formatDateStr(lastMonthFirst);
            priorEndDate = formatDateStr(lastMonthEquivalent);
            periodLabel = 'Ce Mois-ci';
            priorPeriodLabel = 'vs mois précédent';
        }
        // 1. Stock Valuation (floor negative stock at 0 so deficits do not distort valuation)
        const stockRes = await query(`
      SELECT SUM(GREATEST(s.physical_quantity, 0) * p.purchase_price) as total_valuation,
             SUM(GREATEST(s.physical_quantity, 0)) as total_items,
             COUNT(DISTINCT s.product_id) as total_products
      FROM stock s
      JOIN products p ON s.product_id = p.id
      WHERE p.active = TRUE
    `);
        const stockStats = stockRes.rows[0];
        const totalStockValuation = Number(stockStats?.total_valuation || 0);
        const totalStockItems = Number(stockStats?.total_items || 0);
        // 2. Active Period Sales Query
        const periodSalesRes = await query(`
      SELECT SUM(total_amount) as total, COUNT(*) as count
      FROM sales
      WHERE status = 'COMPLETED' AND created_at::date >= $1::date AND created_at::date <= $2::date
    `, [startDate, endDate]);
        const periodSalesStats = periodSalesRes.rows[0];
        const periodSales = Number(periodSalesStats?.total || 0);
        const periodOrders = Number(periodSalesStats?.count || 0);
        const periodAverageBasket = periodOrders > 0 ? Math.round((periodSales / periodOrders) * 100) / 100 : 0;
        // 3. Prior Period Sales Query
        const priorSalesRes = await query(`
      SELECT SUM(total_amount) as total, COUNT(*) as count
      FROM sales
      WHERE status = 'COMPLETED' AND created_at::date >= $1::date AND created_at::date <= $2::date
    `, [priorStartDate, priorEndDate]);
        const priorSalesStats = priorSalesRes.rows[0];
        const priorSales = Number(priorSalesStats?.total || 0);
        const priorOrders = Number(priorSalesStats?.count || 0);
        const salesGrowthPercentage = priorSales > 0
            ? Math.round(((periodSales - priorSales) / priorSales) * 1000) / 10
            : (periodSales > 0 ? 100 : 0);
        const ordersGrowthPercentage = priorOrders > 0
            ? Math.round(((periodOrders - priorOrders) / priorOrders) * 1000) / 10
            : (periodOrders > 0 ? 100 : 0);
        // 4. Sales Today & Sales This Month
        const todayStr = formatDateStr(now);
        const currentMonthStr = now.toISOString().substring(0, 7);
        const salesTodayRes = await query(`SELECT SUM(total_amount) as total, COUNT(*) as count FROM sales WHERE status = 'COMPLETED' AND created_at::date = $1::date`, [todayStr]);
        const totalSalesToday = Number(salesTodayRes.rows[0]?.total || 0);
        const totalOrdersToday = Number(salesTodayRes.rows[0]?.count || 0);
        const salesMonthRes = await query(`SELECT SUM(total_amount) as total, COUNT(*) as count FROM sales WHERE status = 'COMPLETED' AND TO_CHAR(created_at, 'YYYY-MM') = $1`, [currentMonthStr]);
        const totalSalesThisMonth = Number(salesMonthRes.rows[0]?.total || 0);
        // 5. Period COGS, Expenses, Salaries & Net Profit (uses snapshotted sale_items.unit_purchase_price)
        const cogsRes = await query(`
      SELECT SUM(si.quantity * COALESCE(si.unit_purchase_price, p.purchase_price)) as cogs
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      JOIN products p ON si.product_id = p.id
      WHERE s.status = 'COMPLETED' AND s.created_at::date >= $1::date AND s.created_at::date <= $2::date
    `, [startDate, endDate]);
        const periodCogs = Number(cogsRes.rows[0]?.cogs || 0);
        const periodGrossProfit = periodSales - periodCogs;
        const expRes = await query(`SELECT SUM(amount) as total FROM expenses WHERE expense_date::date >= $1::date AND expense_date::date <= $2::date`, [startDate, endDate]);
        const periodExpenses = Number(expRes.rows[0]?.total || 0);
        const startMonth = startDate.substring(0, 7);
        const endMonth = endDate.substring(0, 7);
        const salRes = await query(`SELECT SUM(total_amount) as total FROM salaries WHERE period >= $1 AND period <= $2`, [startMonth, endMonth]);
        const periodSalaries = Number(salRes.rows[0]?.total || 0);
        const periodNetProfit = periodGrossProfit - periodExpenses - periodSalaries;
        // 6. Time Series Breakdown (salesTrend)
        const isMultiYear = (new Date(endDate).getFullYear() - new Date(startDate).getFullYear()) >= 1;
        const trendFormat = (isMultiYear || preset === 'lastYear' || preset === 'thisYear') ? 'YYYY-MM' : 'YYYY-MM-DD';
        const trendRes = await query(`
      SELECT TO_CHAR(created_at, '${trendFormat}') as period_key,
             SUM(total_amount) as total_amount,
             COUNT(*) as orders_count
      FROM sales
      WHERE status = 'COMPLETED' AND created_at::date >= $1::date AND created_at::date <= $2::date
      GROUP BY period_key
      ORDER BY period_key ASC
    `, [startDate, endDate]);
        const salesTrend = trendRes.rows.map((r) => ({
            date: r.period_key,
            label: r.period_key,
            totalAmount: Number(r.total_amount || 0),
            ordersCount: Number(r.orders_count || 0),
        }));
        // 7. Low Stock & Out of Stock Alerts (active products only)
        const outOfStockRes = await query(`
      SELECT COUNT(*) as count
      FROM stock s
      JOIN products p ON s.product_id = p.id
      WHERE p.active = TRUE AND s.physical_quantity <= 0
    `);
        const outOfStockCount = Number(outOfStockRes.rows[0]?.count || 0);
        const lowStockRes = await query(`
      SELECT COUNT(*) as count
      FROM stock s
      JOIN products p ON s.product_id = p.id
      WHERE p.active = TRUE AND s.physical_quantity > 0 AND s.physical_quantity <= p.min_stock_alert
    `);
        const lowStockCount = Number(lowStockRes.rows[0]?.count || 0);
        // 8. Recent Movements & Sales
        const recentMovementsRes = await query(`
      SELECT m.id,
             m.product_id, p.name as product_name, p.reference as product_reference,
             m.movement_type, m.quantity_change, m.reference, m.created_at
      FROM stock_movements m
      JOIN products p ON m.product_id = p.id
      ORDER BY m.created_at DESC, m.id DESC LIMIT 6
    `);
        const recentMovements = recentMovementsRes.rows.map((m) => ({
            id: m.id,
            productId: m.product_id,
            productName: m.product_name,
            productReference: m.product_reference,
            movementType: m.movement_type,
            type: m.movement_type,
            quantityChange: Number(m.quantity_change),
            quantity: Number(m.quantity_change),
            reference: m.reference,
            createdAt: m.created_at,
        }));
        const recentSalesRes = await query(`
      SELECT s.id, s.invoice_number,
             s.customer_name, s.total_amount, s.status, COALESCE(s.sale_date, s.created_at) as sale_date, s.created_at
      FROM sales s
      ORDER BY s.created_at DESC, s.id DESC LIMIT 6
    `);
        const recentSales = recentSalesRes.rows.map((s) => ({
            id: s.id,
            invoiceNumber: s.invoice_number,
            customerName: s.customer_name,
            totalAmount: Number(s.total_amount),
            status: s.status,
            saleDate: s.sale_date || s.created_at,
            createdAt: s.created_at,
        }));
        return sendSuccess(res, {
            preset,
            startDate,
            endDate,
            periodLabel,
            priorPeriodLabel,
            periodSales,
            periodOrders,
            periodAverageBasket,
            periodGrossProfit,
            periodExpenses,
            periodSalaries,
            periodNetProfit,
            priorSales,
            priorOrders,
            salesGrowthPercentage,
            ordersGrowthPercentage,
            salesTrend,
            totalStockValue: totalStockValuation,
            totalStockValuation,
            totalStockItems,
            salesToday: totalSalesToday,
            totalSalesToday,
            totalOrdersToday,
            salesThisMonth: totalSalesThisMonth,
            totalSalesThisMonth,
            totalRevenueThisMonth: totalSalesThisMonth,
            grossProfitThisMonth: periodGrossProfit,
            totalExpensesThisMonth: periodExpenses,
            totalSalariesThisMonth: periodSalaries,
            netProfitThisMonth: periodNetProfit,
            outOfStockCount,
            lowStockCount,
            recentMovements,
            recentSales,
        });
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
// Stock Valuation Report
router.get('/stock-valuation', authenticate, async (req, res) => {
    try {
        const sql = `
      SELECT s.id,
             s.product_id, p.reference as product_reference, p.name as product_name, p.brand,
             s.physical_quantity,
             s.physical_quantity as available_quantity,
             p.purchase_price as current_purchase_price,
             p.sale_price as current_sale_price,
             (GREATEST(s.physical_quantity, 0) * p.purchase_price) as valuation_purchase,
             (GREATEST(s.physical_quantity, 0) * p.sale_price) as valuation_sale,
             ((GREATEST(s.physical_quantity, 0) * p.sale_price) - (GREATEST(s.physical_quantity, 0) * p.purchase_price)) as potential_margin
      FROM stock s
      JOIN products p ON s.product_id = p.id
      WHERE p.active = TRUE
      ORDER BY p.name ASC
    `;
        const result = await query(sql);
        const rows = result.rows.map((r) => ({
            id: r.id,
            productId: r.product_id,
            productReference: r.product_reference,
            productName: r.product_name,
            productBrand: r.brand,
            brand: r.brand,
            physicalQuantity: Number(r.physical_quantity),
            availableQuantity: Number(r.available_quantity),
            purchasePrice: Number(r.current_purchase_price),
            productPurchasePrice: Number(r.current_purchase_price),
            salePrice: Number(r.current_sale_price),
            productSalePrice: Number(r.current_sale_price),
            totalValuation: Number(r.valuation_purchase),
            potentialRevenue: Number(r.valuation_sale),
            potentialMargin: Number(r.potential_margin),
        }));
        const totalValuation = rows.reduce((acc, r) => acc + r.totalValuation, 0);
        const totalPhysicalUnits = rows.reduce((acc, r) => acc + r.physicalQuantity, 0);
        const totalAvailableUnits = rows.reduce((acc, r) => acc + r.availableQuantity, 0);
        const totalPotentialRevenue = rows.reduce((acc, r) => acc + r.potentialRevenue, 0);
        return sendSuccess(res, {
            totalValuation,
            totalPhysicalUnits,
            totalAvailableUnits,
            items: rows,
            summary: {
                totalValuation,
                totalPotentialRevenue,
                totalPhysicalItems: totalPhysicalUnits,
                totalDistinctProducts: rows.length,
            },
        });
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
// Sales Report
router.get('/sales', authenticate, async (req, res) => {
    try {
        const startDate = req.query.startDate ? String(req.query.startDate) : undefined;
        const endDate = req.query.endDate ? String(req.query.endDate) : undefined;
        let sql = `
      SELECT s.id, s.invoice_number,
             s.user_id, u.full_name as user_name, s.customer_name, s.customer_phone,
             s.total_amount, s.status, COALESCE(s.sale_date, s.created_at) as sale_date, s.created_at
      FROM sales s
      JOIN users u ON s.user_id = u.id
      WHERE s.status = 'COMPLETED'
    `;
        const params = [];
        if (startDate) {
            params.push(startDate);
            sql += ` AND (COALESCE(s.sale_date, s.created_at))::date >= $${params.length}::date`;
        }
        if (endDate) {
            params.push(endDate);
            sql += ` AND (COALESCE(s.sale_date, s.created_at))::date <= $${params.length}::date`;
        }
        sql += ' ORDER BY COALESCE(s.sale_date, s.created_at) DESC, s.id DESC';
        const result = await query(sql, params);
        const sales = result.rows.map((s) => ({
            id: s.id,
            invoiceNumber: s.invoice_number,
            userId: s.user_id,
            userName: s.user_name,
            customerName: s.customer_name,
            customerPhone: s.customer_phone,
            totalAmount: Number(s.total_amount),
            status: s.status,
            saleDate: s.sale_date || s.created_at,
            createdAt: s.created_at,
        }));
        return sendSuccess(res, sales);
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
// Consolidated Financial Report
router.get('/financial', authenticate, async (req, res) => {
    try {
        const rawStartDate = req.query.startDate ? String(req.query.startDate).trim() : undefined;
        const rawEndDate = req.query.endDate ? String(req.query.endDate).trim() : undefined;
        const rawPeriod = req.query.period ? String(req.query.period).trim() : undefined;
        let startDate;
        let endDate;
        let period;
        if (rawStartDate || rawEndDate) {
            startDate = rawStartDate || rawEndDate;
            endDate = rawEndDate || rawStartDate;
            if (startDate > endDate) {
                [startDate, endDate] = [endDate, startDate];
            }
            period = rawPeriod || (startDate === endDate ? startDate : `${startDate}_${endDate}`);
        }
        else {
            const targetPeriod = rawPeriod && /^\d{4}-\d{2}$/.test(rawPeriod)
                ? rawPeriod
                : formatDateStr(new Date()).substring(0, 7);
            const [yearStr, monthStr] = targetPeriod.split('-');
            const year = Number(yearStr);
            const month = Number(monthStr);
            const lastDay = new Date(year, month, 0).getDate();
            startDate = `${targetPeriod}-01`;
            endDate = `${targetPeriod}-${String(lastDay).padStart(2, '0')}`;
            period = targetPeriod;
        }
        const startMonth = startDate.substring(0, 7);
        const endMonth = endDate.substring(0, 7);
        const round2 = (n) => Math.round(n * 100) / 100;
        // 1. Revenue
        const revRes = await query(`
      SELECT SUM(total_amount) as revenue
      FROM sales
      WHERE status = 'COMPLETED' AND created_at::date >= $1::date AND created_at::date <= $2::date
    `, [startDate, endDate]);
        const totalRevenue = round2(Number(revRes.rows[0]?.revenue || 0));
        // 2. Cost of Goods Sold (COGS) — uses snapshotted sale_items.unit_purchase_price
        const cogsRes = await query(`
      SELECT SUM(si.quantity * COALESCE(si.unit_purchase_price, p.purchase_price)) as cogs
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      JOIN products p ON si.product_id = p.id
      WHERE s.status = 'COMPLETED' AND s.created_at::date >= $1::date AND s.created_at::date <= $2::date
    `, [startDate, endDate]);
        const totalCogs = round2(Number(cogsRes.rows[0]?.cogs || 0));
        const grossProfit = round2(totalRevenue - totalCogs);
        // 3. Categorized Expenses
        const expRes = await query(`
      SELECT category, SUM(amount) as total
      FROM expenses
      WHERE expense_date::date >= $1::date AND expense_date::date <= $2::date
      GROUP BY category ORDER BY total DESC
    `, [startDate, endDate]);
        const expenseCategories = expRes.rows.map((e) => ({
            category: e.category,
            total: round2(Number(e.total)),
        }));
        const totalExpenses = round2(expenseCategories.reduce((sum, e) => sum + e.total, 0));
        const expensesByCategory = {};
        for (const exp of expenseCategories) {
            expensesByCategory[exp.category] = exp.total;
        }
        // 4. Salaries
        const salRes = await query(`SELECT SUM(total_amount) as total FROM salaries WHERE period >= $1 AND period <= $2`, [startMonth, endMonth]);
        const totalSalaries = round2(Number(salRes.rows[0]?.total || 0));
        const netProfit = round2(grossProfit - totalExpenses - totalSalaries);
        const marginPercentage = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;
        return sendSuccess(res, {
            period,
            startDate,
            endDate,
            totalRevenue,
            costOfGoodsSold: totalCogs,
            totalCostOfGoodsSold: totalCogs,
            grossProfit,
            totalExpenses,
            expensesByCategory,
            expenseBreakdown: expenseCategories,
            totalSalaries,
            netProfit,
            marginPercentage: Math.round(marginPercentage * 10) / 10,
        });
    }
    catch (err) {
        return sendError(res, err.message, 500);
    }
});
export default router;
