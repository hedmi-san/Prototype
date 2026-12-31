import { query } from './database.js';
export async function initSchema() {
    try {
        await query(`CREATE EXTENSION IF NOT EXISTS pg_trgm;`);
    }
    catch (err) {
        console.warn('pg_trgm extension could not be enabled:', err);
    }
    await query(`
    CREATE TABLE IF NOT EXISTS roles (
      id SERIAL PRIMARY KEY,
      name VARCHAR(50) NOT NULL UNIQUE,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(50) NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name VARCHAR(100) NOT NULL,
      role_id INTEGER NOT NULL REFERENCES roles(id),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS categories (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS products (
      id SERIAL PRIMARY KEY,
      reference VARCHAR(50) NOT NULL UNIQUE,
      name VARCHAR(255) NOT NULL,
      brand VARCHAR(100) NOT NULL DEFAULT '',
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      description TEXT,
      purchase_price NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      sale_price NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      retail_price NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      repairer_price NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      min_stock_alert INTEGER NOT NULL DEFAULT 1,
      unit VARCHAR(50) NOT NULL DEFAULT 'PIECE',
      box_size INTEGER NOT NULL DEFAULT 0,
      tva NUMERIC(5, 2) NOT NULL DEFAULT 19.00,
      facture_price NUMERIC(14, 2) DEFAULT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS product_images (
      product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
      mime_type VARCHAR(50) NOT NULL,
      data BYTEA NOT NULL,
      size_bytes INTEGER NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS stock (
      id SERIAL PRIMARY KEY,
      product_id INTEGER NOT NULL UNIQUE REFERENCES products(id) ON DELETE CASCADE,
      physical_quantity INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id SERIAL PRIMARY KEY,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      movement_type VARCHAR(50) NOT NULL,
      quantity_change INTEGER NOT NULL,
      reference VARCHAR(100) NOT NULL,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS employees (
      id SERIAL PRIMARY KEY,
      full_name VARCHAR(100) NOT NULL,
      national_id VARCHAR(50) NOT NULL,
      phone VARCHAR(50),
      position VARCHAR(100) NOT NULL,
      base_salary NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      status VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      hire_date DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS clients (
      id SERIAL PRIMARY KEY,
      code VARCHAR(50) NOT NULL UNIQUE,
      name VARCHAR(255) NOT NULL,
      phone VARCHAR(150),
      email VARCHAR(100),
      address TEXT,
      rc VARCHAR(100),
      nif VARCHAR(100),
      art VARCHAR(100),
      activite TEXT,
      nis VARCHAR(100),
      num_fiscal VARCHAR(100),
      opening_balance NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      current_balance NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sales (
      id SERIAL PRIMARY KEY,
      invoice_number VARCHAR(50) NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      customer_name VARCHAR(100) DEFAULT 'Standard Retail Customer',
      customer_phone VARCHAR(50),
      total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      paid_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      advance_deducted NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      payment_status VARCHAR(50) NOT NULL DEFAULT 'PAID',
      status VARCHAR(50) NOT NULL DEFAULT 'COMPLETED',
      sale_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id SERIAL PRIMARY KEY,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      unit_price NUMERIC(14, 2) NOT NULL,
      unit_purchase_price NUMERIC(14, 2) DEFAULT NULL,
      subtotal NUMERIC(14, 2) NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id SERIAL PRIMARY KEY,
      category VARCHAR(100) NOT NULL,
      amount NUMERIC(14, 2) NOT NULL,
      description TEXT,
      expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS salaries (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      period VARCHAR(20) NOT NULL,
      base_salary NUMERIC(14, 2) NOT NULL,
      bonus1 NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      bonus2 NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      total_amount NUMERIC(14, 2) NOT NULL,
      payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      action VARCHAR(100) NOT NULL,
      entity_type VARCHAR(100) NOT NULL,
      entity_id VARCHAR(100) NOT NULL,
      old_values TEXT,
      new_values TEXT,
      description TEXT NOT NULL,
      ip_address VARCHAR(50),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS client_transactions (
      id SERIAL PRIMARY KEY,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
      type VARCHAR(50) NOT NULL,
      reference_type VARCHAR(50),
      reference_id INTEGER,
      debit NUMERIC(14, 2) NOT NULL DEFAULT 0.0 CHECK(debit >= 0),
      credit NUMERIC(14, 2) NOT NULL DEFAULT 0.0 CHECK(credit >= 0),
      running_balance NUMERIC(14, 2) NOT NULL,
      description TEXT NOT NULL,
      transaction_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS client_payments (
      id SERIAL PRIMARY KEY,
      payment_number VARCHAR(50) NOT NULL UNIQUE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
      amount NUMERIC(14, 2) NOT NULL CHECK(amount > 0),
      payment_method VARCHAR(50) NOT NULL DEFAULT 'CASH',
      reference_number VARCHAR(100),
      payment_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      notes TEXT,
      transaction_id INTEGER REFERENCES client_transactions(id) ON DELETE RESTRICT,
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS payment_allocations (
      id SERIAL PRIMARY KEY,
      payment_id INTEGER NOT NULL REFERENCES client_payments(id) ON DELETE CASCADE,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      allocated_amount NUMERIC(14, 2) NOT NULL CHECK(allocated_amount > 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS client_refunds (
      id SERIAL PRIMARY KEY,
      refund_number VARCHAR(50) NOT NULL UNIQUE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
      amount NUMERIC(14, 2) NOT NULL CHECK(amount > 0),
      refund_method VARCHAR(50) NOT NULL DEFAULT 'CASH',
      notes TEXT,
      transaction_id INTEGER REFERENCES client_transactions(id) ON DELETE RESTRICT,
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS factures (
      id SERIAL PRIMARY KEY,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
      facture_number VARCHAR(50) NOT NULL UNIQUE,
      facture_date DATE NOT NULL DEFAULT CURRENT_DATE,
      client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      client_name VARCHAR(255) NOT NULL,
      client_address TEXT,
      client_rc VARCHAR(100),
      client_nif VARCHAR(100),
      client_art VARCHAR(100),
      client_activite TEXT,
      client_nis VARCHAR(100),
      reglement VARCHAR(50) NOT NULL DEFAULT 'Espèce',
      total_ht NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      total_tva NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      timbre NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      total_remise NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      total_ttc NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      situation VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
      situation_notes TEXT,
      situation_date TIMESTAMPTZ,
      moyen_transport VARCHAR(100),
      camion_numero VARCHAR(50),
      chauffeur VARCHAR(100),
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS facture_items (
      id SERIAL PRIMARY KEY,
      facture_id INTEGER NOT NULL REFERENCES factures(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      code VARCHAR(50) NOT NULL,
      designation VARCHAR(255) NOT NULL,
      um VARCHAR(50) NOT NULL DEFAULT 'PCS',
      tva_rate NUMERIC(5, 2) NOT NULL DEFAULT 19.00,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      unit_price NUMERIC(14, 2) NOT NULL,
      remise_pct NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
      total NUMERIC(14, 2) NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_settings (
      id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      short_name VARCHAR(100) NOT NULL DEFAULT 'Mon Entreprise',
      legal_name VARCHAR(255) NOT NULL DEFAULT 'Mon Entreprise',
      facture_name VARCHAR(255) NOT NULL DEFAULT '',
      tagline VARCHAR(255) NOT NULL DEFAULT '',
      activity VARCHAR(255) NOT NULL DEFAULT '',
      capital VARCHAR(100) NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      phone VARCHAR(150) NOT NULL DEFAULT '',
      email VARCHAR(150) NOT NULL DEFAULT '',
      rc VARCHAR(100) NOT NULL DEFAULT '',
      nif VARCHAR(100) NOT NULL DEFAULT '',
      art VARCHAR(100) NOT NULL DEFAULT '',
      nis VARCHAR(100) NOT NULL DEFAULT '',
      logo_data_url TEXT,
      default_brand VARCHAR(100) NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id SERIAL PRIMARY KEY,
      code VARCHAR(50) NOT NULL UNIQUE,
      name VARCHAR(255) NOT NULL,
      phone VARCHAR(150),
      email VARCHAR(100),
      address TEXT,
      rc VARCHAR(100),
      nif VARCHAR(100),
      art VARCHAR(100),
      activite TEXT,
      nis VARCHAR(100),
      num_fiscal VARCHAR(100),
      opening_balance NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      current_balance NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS purchases (
      id SERIAL PRIMARY KEY,
      purchase_number VARCHAR(50) NOT NULL UNIQUE,
      supplier_invoice_number VARCHAR(100),
      user_id INTEGER NOT NULL REFERENCES users(id),
      supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
      supplier_name VARCHAR(255) DEFAULT 'Fournisseur Divers / Comptant',
      supplier_phone VARCHAR(150),
      total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      paid_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      advance_deducted NUMERIC(14, 2) NOT NULL DEFAULT 0.0,
      payment_status VARCHAR(50) NOT NULL DEFAULT 'PAID',
      status VARCHAR(50) NOT NULL DEFAULT 'COMPLETED',
      notes TEXT,
      purchase_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      confirmed_at TIMESTAMPTZ DEFAULT NULL,
      received_at TIMESTAMPTZ DEFAULT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS purchase_items (
      id SERIAL PRIMARY KEY,
      purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      unit_price NUMERIC(14, 2) NOT NULL CHECK(unit_price >= 0),
      subtotal NUMERIC(14, 2) NOT NULL,
      update_product_price BOOLEAN NOT NULL DEFAULT FALSE
    );

    CREATE TABLE IF NOT EXISTS supplier_transactions (
      id SERIAL PRIMARY KEY,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
      type VARCHAR(50) NOT NULL,
      reference_type VARCHAR(50),
      reference_id INTEGER,
      debit NUMERIC(14, 2) NOT NULL DEFAULT 0.0 CHECK(debit >= 0),
      credit NUMERIC(14, 2) NOT NULL DEFAULT 0.0 CHECK(credit >= 0),
      running_balance NUMERIC(14, 2) NOT NULL,
      description TEXT NOT NULL,
      transaction_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS supplier_payments (
      id SERIAL PRIMARY KEY,
      payment_number VARCHAR(50) NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
      amount NUMERIC(14, 2) NOT NULL CHECK(amount > 0),
      payment_method VARCHAR(50) NOT NULL DEFAULT 'CASH',
      reference_number VARCHAR(100),
      payment_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      notes TEXT,
      transaction_id INTEGER REFERENCES supplier_transactions(id) ON DELETE RESTRICT,
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS supplier_payment_allocations (
      id SERIAL PRIMARY KEY,
      payment_id INTEGER NOT NULL REFERENCES supplier_payments(id) ON DELETE CASCADE,
      purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      allocated_amount NUMERIC(14, 2) NOT NULL CHECK(allocated_amount > 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS supplier_refunds (
      id SERIAL PRIMARY KEY,
      refund_number VARCHAR(50) NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
      amount NUMERIC(14, 2) NOT NULL CHECK(amount > 0),
      refund_method VARCHAR(50) NOT NULL DEFAULT 'CASH',
      notes TEXT,
      transaction_id INTEGER REFERENCES supplier_transactions(id) ON DELETE RESTRICT,
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
    // Idempotent single-store migration for existing multi-warehouse databases
    await query(`
    -- 1. Migrate SUPER_MANAGER role users to MANAGER and drop SUPER_MANAGER role
    DO $$
    DECLARE
      manager_role_id INTEGER;
      super_role_id INTEGER;
    BEGIN
      SELECT id INTO manager_role_id FROM roles WHERE name = 'MANAGER';
      SELECT id INTO super_role_id FROM roles WHERE name = 'SUPER_MANAGER';
      IF super_role_id IS NOT NULL AND manager_role_id IS NOT NULL THEN
        UPDATE users SET role_id = manager_role_id WHERE role_id = super_role_id;
        DELETE FROM roles WHERE id = super_role_id;
      END IF;
    END $$;

    -- 2. Consolidate multi-warehouse stock rows by summing physical_quantity per product_id
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'stock' AND column_name = 'warehouse_id'
      ) THEN
        WITH aggregated AS (
          SELECT
            product_id,
            MIN(id) AS keep_id,
            SUM(physical_quantity) AS total_qty,
            MAX(updated_at) AS latest_update
          FROM stock
          GROUP BY product_id
        )
        UPDATE stock s
        SET physical_quantity = a.total_qty,
            updated_at = a.latest_update
        FROM aggregated a
        WHERE s.id = a.keep_id;

        DELETE FROM stock s
        WHERE s.id NOT IN (
          SELECT MIN(id) FROM stock GROUP BY product_id
        );

        ALTER TABLE stock DROP COLUMN IF EXISTS warehouse_id CASCADE;
        ALTER TABLE stock DROP COLUMN IF EXISTS reserved_quantity CASCADE;

        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = 'stock'::regclass AND contype = 'u'
            AND conname = 'stock_product_id_key'
        ) THEN
          ALTER TABLE stock ADD CONSTRAINT stock_product_id_key UNIQUE (product_id);
        END IF;
      END IF;
    END $$;

    -- 3. Drop obsolete multi-warehouse & transfer tables
    DROP TABLE IF EXISTS stock_reservations CASCADE;
    DROP TABLE IF EXISTS sale_fulfillment_lines CASCADE;
    DROP TABLE IF EXISTS transfer_items CASCADE;
    DROP TABLE IF EXISTS transfers CASCADE;
    DROP TABLE IF EXISTS notifications CASCADE;
    DROP TABLE IF EXISTS inter_warehouse_settlements CASCADE;

    -- 4. Drop warehouse_id and inter-warehouse columns from remaining tables
    ALTER TABLE users DROP COLUMN IF EXISTS warehouse_id CASCADE;
    ALTER TABLE stock DROP COLUMN IF EXISTS reserved_quantity CASCADE;
    ALTER TABLE stock_movements DROP COLUMN IF EXISTS warehouse_id CASCADE;
    ALTER TABLE employees DROP COLUMN IF EXISTS warehouse_id CASCADE;
    ALTER TABLE sales DROP COLUMN IF EXISTS warehouse_id CASCADE;
    ALTER TABLE sales DROP COLUMN IF EXISTS origin_warehouse_id CASCADE;
    ALTER TABLE sales DROP COLUMN IF EXISTS has_inter_warehouse_fulfillment CASCADE;
    ALTER TABLE expenses DROP COLUMN IF EXISTS warehouse_id CASCADE;
    ALTER TABLE salaries DROP COLUMN IF EXISTS warehouse_id CASCADE;
    ALTER TABLE audit_logs DROP COLUMN IF EXISTS warehouse_id CASCADE;
    ALTER TABLE client_transactions DROP COLUMN IF EXISTS warehouse_id CASCADE;
    ALTER TABLE client_payments DROP COLUMN IF EXISTS warehouse_id CASCADE;
    ALTER TABLE client_refunds DROP COLUMN IF EXISTS warehouse_id CASCADE;
    ALTER TABLE company_settings DROP COLUMN IF EXISTS showroom_prefix_enabled CASCADE;

    -- 5. Drop warehouses table
    DROP TABLE IF EXISTS warehouses CASCADE;
  `);
    // Standard column migrations for existing databases
    await query(`
    ALTER TABLE sales ADD COLUMN IF NOT EXISTS employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL;
    ALTER TABLE sales ADD COLUMN IF NOT EXISTS client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL;
    ALTER TABLE sales ADD COLUMN IF NOT EXISTS payment_status VARCHAR(50) NOT NULL DEFAULT 'PAID';
    ALTER TABLE sales ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.0;
    ALTER TABLE sales ADD COLUMN IF NOT EXISTS advance_deducted NUMERIC(14, 2) NOT NULL DEFAULT 0.0;
    UPDATE sales SET paid_amount = total_amount WHERE paid_amount = 0 AND status = 'COMPLETED';
    UPDATE sales SET paid_amount = total_amount WHERE paid_amount > total_amount;
    UPDATE payment_allocations pa SET allocated_amount = LEAST(pa.allocated_amount, s.total_amount) FROM sales s WHERE pa.sale_id = s.id;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS status VARCHAR(50) NOT NULL DEFAULT 'ACTIVE';
    UPDATE employees SET status = CASE WHEN active = FALSE THEN 'TERMINATED' ELSE 'ACTIVE' END WHERE status IS NULL OR status = '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS box_size INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS tva NUMERIC(5, 2) NOT NULL DEFAULT 19.00;
    ALTER TABLE products DROP COLUMN IF EXISTS category;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL;
    ALTER TABLE products ALTER COLUMN min_stock_alert SET DEFAULT 1;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS facture_price NUMERIC(14, 2) DEFAULT NULL;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS retail_price NUMERIC(14, 2) NOT NULL DEFAULT 0.0;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS repairer_price NUMERIC(14, 2) NOT NULL DEFAULT 0.0;
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS rc VARCHAR(100);
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS nif VARCHAR(100);
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS art VARCHAR(100);
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS activite TEXT;
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS nis VARCHAR(100);
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS num_fiscal VARCHAR(100);
    ALTER TABLE clients ALTER COLUMN phone TYPE VARCHAR(150);
    ALTER TABLE factures ADD COLUMN IF NOT EXISTS client_nis VARCHAR(100);
    ALTER TABLE products ALTER COLUMN brand SET DEFAULT '';
    ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS unit_purchase_price NUMERIC(14, 2) DEFAULT NULL;
    UPDATE sale_items si
    SET unit_purchase_price = p.purchase_price
    FROM products p
    WHERE si.product_id = p.id AND si.unit_purchase_price IS NULL;
    ALTER TABLE purchases ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ DEFAULT NULL;
    ALTER TABLE purchases ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ DEFAULT NULL;
    UPDATE purchases
    SET received_at = COALESCE(purchase_date, created_at)
    WHERE status = 'COMPLETED' AND received_at IS NULL;
  `);
    // Drop non-negative check constraint on stock.physical_quantity to allow negative stock on POS sales/edits
    await query(`
    DO $$
    DECLARE
      con_name TEXT;
    BEGIN
      FOR con_name IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON c.conrelid = t.oid
        WHERE t.relname = 'stock'
          AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid) ILIKE '%physical_quantity%'
      LOOP
        EXECUTE format('ALTER TABLE stock DROP CONSTRAINT IF EXISTS %I', con_name);
      END LOOP;
    END $$;
  `);
    // Ensure singleton company settings row exists with neutral defaults
    await query(`
    INSERT INTO company_settings (id, short_name, legal_name, default_brand)
    VALUES (1, 'Mon Entreprise', 'Mon Entreprise', '')
    ON CONFLICT (id) DO NOTHING;
  `);
    // Ensure default walk-in client exists
    await query(`
    INSERT INTO clients (code, name, phone, email, address, opening_balance, current_balance, is_default, active)
    VALUES ('CLT-COMPTOIR', 'Client Passager / Comptoir', 'N/A', '', 'Comptoir Vente Directe', 0.0, 0.0, TRUE, TRUE)
    ON CONFLICT (code) DO NOTHING;
  `);
    // Ensure default cash-only supplier exists
    await query(`
    INSERT INTO suppliers (code, name, phone, email, address, opening_balance, current_balance, is_default, active)
    VALUES ('FRN-DIVERS', 'Fournisseur Divers / Comptant', '', '', 'Achat Direct au Comptant', 0.0, 0.0, TRUE, TRUE)
    ON CONFLICT (code) DO NOTHING;
  `);
    // Performance indexes (single-store)
    await query(`
    CREATE INDEX IF NOT EXISTS idx_sales_sale_date ON sales(sale_date);
    CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at);
    CREATE INDEX IF NOT EXISTS idx_sales_employee_id ON sales(employee_id);
    CREATE INDEX IF NOT EXISTS idx_sales_client_id ON sales(client_id);
    CREATE INDEX IF NOT EXISTS idx_sales_payment_status ON sales(payment_status);
    CREATE INDEX IF NOT EXISTS idx_sales_advance_deducted ON sales(advance_deducted);
    CREATE INDEX IF NOT EXISTS idx_clients_code ON clients(code);
    CREATE INDEX IF NOT EXISTS idx_clients_name ON clients(name);
    CREATE INDEX IF NOT EXISTS idx_clients_active ON clients(active);
    CREATE INDEX IF NOT EXISTS idx_clients_rc ON clients(rc);
    CREATE INDEX IF NOT EXISTS idx_clients_art ON clients(art);
    CREATE INDEX IF NOT EXISTS idx_clients_num_fiscal ON clients(num_fiscal);
    CREATE INDEX IF NOT EXISTS idx_client_transactions_client_date ON client_transactions(client_id, transaction_date);
    CREATE INDEX IF NOT EXISTS idx_clients_trgm_search ON clients USING gin ((name || ' ' || code || ' ' || COALESCE(phone, '')) gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_client_transactions_ref ON client_transactions(reference_type, reference_id);
    CREATE INDEX IF NOT EXISTS idx_client_payments_client_date ON client_payments(client_id, payment_date);
    CREATE INDEX IF NOT EXISTS idx_client_refunds_client_id ON client_refunds(client_id);
    CREATE INDEX IF NOT EXISTS idx_client_refunds_created ON client_refunds(created_at);
    CREATE INDEX IF NOT EXISTS idx_payment_allocations_payment_id ON payment_allocations(payment_id);
    CREATE INDEX IF NOT EXISTS idx_payment_allocations_sale_id ON payment_allocations(sale_id);
    CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(status);
    CREATE INDEX IF NOT EXISTS idx_sale_items_sale_id ON sale_items(sale_id);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON stock_movements(created_at);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_type_created ON stock_movements(movement_type, created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created ON audit_logs(action, created_at);
    CREATE INDEX IF NOT EXISTS idx_stock_product_id ON stock(product_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_name_lower ON categories (LOWER(TRIM(name)));
    CREATE INDEX IF NOT EXISTS idx_products_category_id ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_products_active ON products(active);
    CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
    CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand);
    CREATE INDEX IF NOT EXISTS idx_products_sale_price ON products(sale_price);
    CREATE INDEX IF NOT EXISTS idx_products_retail_price ON products(retail_price);
    CREATE INDEX IF NOT EXISTS idx_products_repairer_price ON products(repairer_price);
    CREATE INDEX IF NOT EXISTS idx_products_purchase_price ON products(purchase_price);
    CREATE INDEX IF NOT EXISTS idx_products_search ON products(reference, name, brand);
    CREATE INDEX IF NOT EXISTS idx_factures_sale_id ON factures(sale_id);
    CREATE INDEX IF NOT EXISTS idx_factures_client_id ON factures(client_id);
    CREATE INDEX IF NOT EXISTS idx_factures_number ON factures(facture_number);
    CREATE INDEX IF NOT EXISTS idx_factures_date ON factures(facture_date);
    CREATE INDEX IF NOT EXISTS idx_factures_situation ON factures(situation);
    CREATE INDEX IF NOT EXISTS idx_facture_items_facture_id ON facture_items(facture_id);
    CREATE INDEX IF NOT EXISTS idx_suppliers_code ON suppliers(code);
    CREATE INDEX IF NOT EXISTS idx_suppliers_name ON suppliers(name);
    CREATE INDEX IF NOT EXISTS idx_suppliers_active ON suppliers(active);
    CREATE INDEX IF NOT EXISTS idx_suppliers_trgm_search ON suppliers USING gin ((name || ' ' || code || ' ' || COALESCE(phone, '')) gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_purchases_purchase_date ON purchases(purchase_date);
    CREATE INDEX IF NOT EXISTS idx_purchases_created_at ON purchases(created_at);
    CREATE INDEX IF NOT EXISTS idx_purchases_supplier_id ON purchases(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_purchases_payment_status ON purchases(payment_status);
    CREATE INDEX IF NOT EXISTS idx_purchases_status ON purchases(status);
    CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase_id ON purchase_items(purchase_id);
    CREATE INDEX IF NOT EXISTS idx_purchase_items_product_id ON purchase_items(product_id);
    CREATE INDEX IF NOT EXISTS idx_supplier_transactions_supplier_date ON supplier_transactions(supplier_id, transaction_date);
    CREATE INDEX IF NOT EXISTS idx_supplier_transactions_ref ON supplier_transactions(reference_type, reference_id);
    CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier_date ON supplier_payments(supplier_id, payment_date);
    CREATE INDEX IF NOT EXISTS idx_supplier_payment_allocations_payment_id ON supplier_payment_allocations(payment_id);
    CREATE INDEX IF NOT EXISTS idx_supplier_payment_allocations_purchase_id ON supplier_payment_allocations(purchase_id);
    CREATE INDEX IF NOT EXISTS idx_supplier_refunds_supplier_id ON supplier_refunds(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_supplier_refunds_created ON supplier_refunds(created_at);
  `);
}
