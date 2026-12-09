import pg from 'pg';
import dotenv from 'dotenv';
import path from 'node:path';
dotenv.config();
// Also load Neon credentials written by `neon init` to the repo root (.env.local) in local dev.
if (!process.env.VERCEL) {
    dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
    dotenv.config({ path: path.resolve(process.cwd(), '..', '.env.local') });
}
// Parse NUMERIC / DECIMAL (1700) as float so calculations return JS numbers
pg.types.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)));
// Parse BIGINT (20) as integer
pg.types.setTypeParser(20, (val) => (val === null ? null : parseInt(val, 10)));
const host = process.env.PGHOST || 'localhost';
const port = Number(process.env.PGPORT) || 5432;
const user = process.env.PGUSER || 'postgres';
const password = process.env.PGPASSWORD || 'root';
const database = process.env.PGDATABASE || 'distributor_db';
const rawConnectionString = process.env.DATABASE_URL || process.env.INTERNAL_DATABASE_URL || process.env.POSTGRES_URL;
function normalizeConnectionString(raw) {
    if (!raw)
        return undefined;
    const trimmed = raw.trim();
    if (!trimmed)
        return undefined;
    try {
        const parsed = new URL(trimmed);
        const sslmode = parsed.searchParams.get('sslmode');
        if (sslmode && ['prefer', 'require', 'verify-ca'].includes(sslmode) && !parsed.searchParams.has('uselibpqcompat')) {
            parsed.searchParams.set('sslmode', 'verify-full');
            return parsed.toString();
        }
    }
    catch {
        // Keep original if URL parsing fails
    }
    return trimmed;
}
const connectionString = normalizeConnectionString(rawConnectionString);
const isLocalConnection = !connectionString
    ? (host === 'localhost' || host === '127.0.0.1')
    : (connectionString.includes('localhost') || connectionString.includes('127.0.0.1'));
/**
 * Ensure target database exists; if not, create it via admin connection
 */
export async function ensureDatabaseExists() {
    if (connectionString) {
        console.log('Using managed PostgreSQL connection URL (skipping automatic DB creation check).');
        return;
    }
    const adminClient = new pg.Client({
        host,
        port,
        user,
        password,
        database: 'postgres',
        ssl: isLocalConnection ? false : { rejectUnauthorized: false },
    });
    try {
        await adminClient.connect();
        const res = await adminClient.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
        if (res.rowCount === 0) {
            console.log(`Database "${database}" not found. Creating it now...`);
            // Escape database name safely
            await adminClient.query(`CREATE DATABASE "${database.replace(/"/g, '""')}"`);
            console.log(`Database "${database}" created successfully.`);
        }
    }
    catch (err) {
        console.warn('Database existence check note:', err?.message || err);
    }
    finally {
        try {
            await adminClient.end();
        }
        catch { }
    }
}
const hasExplicitSslMode = Boolean(connectionString && /[?&]sslmode=/i.test(connectionString));
export const pool = connectionString
    ? new pg.Pool({
        connectionString,
        ...(hasExplicitSslMode ? {} : { ssl: isLocalConnection ? false : { rejectUnauthorized: false } }),
        max: process.env.VERCEL ? 3 : 20,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
    })
    : new pg.Pool({
        host,
        port,
        user,
        password,
        database,
        ssl: isLocalConnection ? false : { rejectUnauthorized: false },
        max: process.env.VERCEL ? 3 : 20,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
    });
pool.on('error', (err) => {
    console.error('Unexpected error on idle PostgreSQL client', err);
});
export async function query(text, params) {
    return pool.query(text, params);
}
export async function runTransaction(fn) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
    }
    catch (error) {
        await client.query('ROLLBACK');
        throw error;
    }
    finally {
        client.release();
    }
}
