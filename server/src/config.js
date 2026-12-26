import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(serverDir, '..');

dotenv.config({ path: path.join(rootDir, '.env') });
dotenv.config({ path: path.join(serverDir, '.env') });

export const config = {
  rootDir,
  serverDir,
  clientDistDir: path.join(rootDir, 'client', 'dist'),
  port: Number(process.env.PORT || 3000),
  instanceId: process.env.INSTANCE_ID || `api-${process.pid}`,
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-live-dev-secret-2026',
  databaseUrl: process.env.DATABASE_URL || process.env.POSTGRES_URL || '',
  sqlitePath: path.resolve(rootDir, process.env.SQLITE_PATH || './data/krikbuzz.db'),
  redisUrl: process.env.REDIS_URL || '',
  simulatorEnabled: process.env.SIMULATOR_ENABLED !== 'false',
  simulatorIntervalMs: Math.max(500, Number(process.env.SIMULATOR_INTERVAL_MS || 2500)),
  demoOversLimit: Math.max(2, Number(process.env.DEMO_OVERS_LIMIT || 5)),
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'Admin@12345',
  adminName: process.env.ADMIN_NAME || 'Match Admin',
  fanDemoEmail: (process.env.DEMO_FAN_EMAIL || 'fan@krikbuzz.live').toLowerCase(),
  fanDemoPassword: process.env.DEMO_FAN_PASSWORD || 'Fan@12345',
  fanDemoName: process.env.DEMO_FAN_NAME || 'Aarav Sharma',
  ai: {
    provider: (process.env.AI_PROVIDER || 'auto').toLowerCase(),
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    groqApiKey: process.env.GROQ_API_KEY || '',
    groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
    openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
    openrouterModel: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.1-8b-instruct:free',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    timeoutMs: Number(process.env.AI_TIMEOUT_MS || 3500),
  },
};
