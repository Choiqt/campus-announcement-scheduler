'use strict';
/**
 * Configuration loader.
 * - Reads backend/.env (if present) without third-party libraries.
 * - Real environment variables always win over the file.
 * - Fails fast with a clear message when a required secret is missing or weak,
 *   so the service never starts with an insecure default.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

class ConfigError extends Error {
  constructor(problems) {
    super('Invalid configuration:\n  - ' + problems.join('\n  - '));
    this.problems = problems;
  }
}

function parseEnvFile(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return parseEnvFile(fs.readFileSync(file, 'utf8'));
}

function int(v, def) {
  if (v === undefined || v === null || v === '') return def;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
}

function bool(v, def) {
  if (v === undefined || v === '') return def;
  return String(v).toLowerCase() === 'true';
}

/**
 * @param {object} [opts]
 * @param {object} [opts.env] explicit variables (used by tests); skips the .env file
 */
function loadConfig(opts = {}) {
  const fileVars = opts.env ? {} : loadEnvFile(path.join(ROOT, '.env'));
  const env = { ...fileVars, ...process.env, ...(opts.env || {}) };
  const problems = [];

  const secret = (key, minLen) => {
    const v = env[key];
    if (!v || v.startsWith('__')) {
      problems.push(`${key} is not set. Run "npm run setup" to generate a local .env file.`);
      return '';
    }
    if (minLen && v.length < minLen) problems.push(`${key} must be at least ${minLen} characters.`);
    return v;
  };

  const appEnv = env.APP_ENV || 'development';
  const gatewayPort = int(env.GATEWAY_PORT, 8090);

  const tokenSecret = secret('TOKEN_SECRET', 32);
  const gatewaySecret = secret('GATEWAY_SHARED_SECRET', 32);
  const dataKeyB64 = secret('DATA_ENCRYPTION_KEY');
  let dataKey = null;
  if (dataKeyB64) {
    dataKey = Buffer.from(dataKeyB64, 'base64');
    if (dataKey.length !== 32) problems.push('DATA_ENCRYPTION_KEY must decode (base64) to exactly 32 bytes.');
  }

  const offset = env.CAMPUS_UTC_OFFSET || '+08:00';
  if (!/^[+-]\d{2}:\d{2}$/.test(offset)) problems.push('CAMPUS_UTC_OFFSET must look like +08:00');

  const cfg = {
    root: ROOT,
    appEnv,
    isProduction: appEnv === 'production',
    host: env.HOST || '127.0.0.1',
    port: int(env.PORT, 8080),
    tlsCertFile: env.TLS_CERT_FILE || '',
    tlsKeyFile: env.TLS_KEY_FILE || '',

    tokenSecret,
    gatewaySecret,
    dataKey,
    demoPassword: env.DEMO_PASSWORD && !env.DEMO_PASSWORD.startsWith('__') ? env.DEMO_PASSWORD : '',

    startMockGateway: bool(env.START_MOCK_GATEWAY, true),
    gatewayPort,
    gatewayUrl: env.GATEWAY_URL || `http://127.0.0.1:${gatewayPort}`,

    dataFile: path.resolve(ROOT, env.DATA_FILE || 'data/db.json'),
    logFile: env.LOG_FILE === '' ? '' : path.resolve(ROOT, env.LOG_FILE || 'logs/app.log'),
    logToConsole: bool(env.LOG_TO_CONSOLE, true),
    staticDir: path.resolve(ROOT, env.STATIC_DIR || '../frontend/build/web'),

    corsOrigins: (env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    corsAllowLocalhost: bool(env.CORS_ALLOW_LOCALHOST, appEnv !== 'production'),

    campusUtcOffset: offset,
    slotDaysAhead: int(env.SLOT_DAYS_AHEAD, 14),
    minLeadHours: int(env.MIN_LEAD_HOURS, 2),
    reviewCutoffMinutes: int(env.REVIEW_CUTOFF_MINUTES, 60),
    publishWindowHours: int(env.PUBLISH_WINDOW_HOURS, 48),
    maxPendingPerOrganizer: int(env.MAX_PENDING_PER_ORGANIZER, 5),
    tokenTtlMinutes: int(env.TOKEN_TTL_MINUTES, 120),

    jobIntervalSeconds: int(env.JOB_INTERVAL_SECONDS, 30),
    retry: {
      maxAttempts: int(env.RETRY_MAX_ATTEMPTS, 3),
      baseDelayMs: int(env.RETRY_BASE_DELAY_MS, 250),
      maxDelayMs: int(env.RETRY_MAX_DELAY_MS, 2000),
      timeoutMs: int(env.GATEWAY_TIMEOUT_MS, 2000),
    },
    breaker: {
      failureThreshold: int(env.BREAKER_FAILURE_THRESHOLD, 5),
      cooldownMs: int(env.BREAKER_COOLDOWN_MS, 30000),
    },
    publishingLeaseMs: int(env.PUBLISHING_LEASE_MS, 5 * 60 * 1000),

    maxBodyBytes: int(env.MAX_BODY_BYTES, 16384),
    rateLimit: {
      loginPerMinute: int(env.RATE_LIMIT_LOGIN_PER_MINUTE, 10),
      generalPerMinute: int(env.RATE_LIMIT_GENERAL_PER_MINUTE, 600),
    },
    lockout: {
      threshold: int(env.LOGIN_LOCKOUT_THRESHOLD, 5),
      minutes: int(env.LOGIN_LOCKOUT_MINUTES, 5),
    },
  };

  if (cfg.isProduction && cfg.corsAllowLocalhost) problems.push('CORS_ALLOW_LOCALHOST must be false when APP_ENV=production.');
  if (cfg.retry.maxAttempts < 1 || cfg.retry.maxAttempts > 10) problems.push('RETRY_MAX_ATTEMPTS must be between 1 and 10 (bounded retries).');

  if (problems.length) throw new ConfigError(problems);
  return cfg;
}

module.exports = { loadConfig, ConfigError, parseEnvFile, ROOT };
