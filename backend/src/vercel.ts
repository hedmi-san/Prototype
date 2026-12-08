import type { IncomingMessage, ServerResponse } from 'node:http';
import app, { initDatabase } from './app.js';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const url = req.url || '';
  const isHealthCheck = url === '/api/health' || url === '/health' || url === '/actuator/health';

  if (!isHealthCheck) {
    try {
      await initDatabase();
    } catch (err: any) {
      console.error('Database initialization failed:', err);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          success: false,
          message: 'Database unavailable',
          hasDatabaseUrl: Boolean(
            process.env.DATABASE_URL || process.env.INTERNAL_DATABASE_URL || process.env.POSTGRES_URL
          ),
        })
      );
      return;
    }
  }

  return app(req as any, res as any);
}
