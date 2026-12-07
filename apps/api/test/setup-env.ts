import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// Carrega .env e aponta para o banco de testes.
const envFile = join(__dirname, '..', '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
  }
}
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://themis_app:themis_app@localhost:5432/themis_test';
process.env.DATABASE_OWNER_URL = process.env.TEST_DATABASE_OWNER_URL ?? 'postgresql://themis_owner:themis_owner@localhost:5432/themis_test';
process.env.SMTP_HOST = 'test';
process.env.THROTTLE_DISABLED = '1';
process.env.APP_URL = 'http://app.test';
process.env.SECRETS_KEY ??= Buffer.alloc(32, 7).toString('base64');
