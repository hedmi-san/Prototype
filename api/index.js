// Vercel Serverless Function entry point.
// Loads the single self-contained CommonJS bundle produced by `npm run build:vercel --prefix backend`.
const mod = require('../backend/dist/vercel-bundle.cjs');
module.exports = mod.default || mod;
