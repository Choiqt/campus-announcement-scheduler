'use strict';
/**
 * Entry point. Starts:
 *   - the mock Campus Display Gateway on GATEWAY_PORT (lab stand-in for the external service)
 *   - the API (+ compiled Flutter Web client) on PORT
 *   - the scheduled automation job
 */
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { loadConfig, ConfigError } = require('./config');
const { createLogger } = require('./logger');
const { createStore } = require('./store');
const { createPublisher } = require('./services/publisher');
const { createScheduler } = require('./services/scheduler');
const { createGateway } = require('./gateway/mockGateway');
const { createApp, VERSION } = require('./app');
const { buildSeed } = require('./seed');
const { ensureSlots } = require('./services/slots');

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => { server.off('error', reject); resolve(server.address().port); });
  });
}

/**
 * Builds and starts every component. Used by `npm start` and by the tests.
 * @param {object} cfg configuration from loadConfig()
 * @param {object} [opts] { memoryStore, startScheduler }
 */
async function startServices(cfg, opts = {}) {
  const logger = createLogger({ file: cfg.logFile, console: cfg.logToConsole });
  const store = createStore(cfg.dataFile, { memory: Boolean(opts.memoryStore) });

  if (!store.data.meta.seededAt) {
    store.replaceAll(buildSeed(cfg));
    logger.info('store.seeded', { file: store.stats().file });
  } else {
    store.update((d) => ensureSlots(d, { now: Date.now(), daysAhead: cfg.slotDaysAhead, offset: cfg.campusUtcOffset }));
  }

  let gateway = null;
  let gatewayServer = null;
  if (cfg.startMockGateway) {
    gateway = createGateway({ secret: cfg.gatewaySecret, logger });
    gatewayServer = gateway.server;
    const gp = await listen(gatewayServer, cfg.gatewayPort, '127.0.0.1');
    if (cfg.gatewayPort === 0) cfg.gatewayUrl = `http://127.0.0.1:${gp}`;
    logger.info('gateway.listening', { url: cfg.gatewayUrl });
  }

  const publisher = createPublisher(cfg, logger);
  const scheduler = createScheduler({ cfg, store, publisher, logger });
  const app = createApp({ cfg, store, logger, publisher, scheduler, gateway });

  const useTls = cfg.tlsCertFile && cfg.tlsKeyFile;
  const server = useTls
    ? https.createServer({ cert: fs.readFileSync(cfg.tlsCertFile), key: fs.readFileSync(cfg.tlsKeyFile) }, app.handler)
    : http.createServer(app.handler);
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  const port = await listen(server, cfg.port, cfg.host);
  const baseUrl = `${useTls ? 'https' : 'http'}://${cfg.host === '0.0.0.0' ? 'localhost' : cfg.host}:${port}`;
  logger.info('api.listening', { url: baseUrl, env: cfg.appEnv, version: VERSION });

  if (opts.startScheduler !== false) scheduler.start();

  async function stop() {
    scheduler.stop();
    await new Promise((r) => server.close(r));
    if (gatewayServer) { gatewayServer.closeAllConnections?.(); await new Promise((r) => gatewayServer.close(r)); }
    server.closeAllConnections?.();
    await logger.close();
  }

  return { cfg, store, logger, publisher, scheduler, gateway, app, server, port, baseUrl, stop };
}

if (require.main === module) {
  let cfg;
  try {
    cfg = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`\n${e.message}\n`);
      process.exit(1);
    }
    throw e;
  }
  startServices(cfg).then((svc) => {
    console.log(`\n  Campus Announcement Scheduler ${VERSION}`);
    console.log(`  App + API : ${svc.baseUrl}`);
    console.log(`  Gateway   : ${cfg.gatewayUrl} (mock, lab only)`);
    console.log(`  Data file : ${svc.store.stats().file}`);
    console.log('  Press Ctrl+C to stop.\n');
    const shutdown = (sig) => {
      svc.logger.info('api.shutdown', { signal: sig });
      svc.stop().then(() => process.exit(0));
      setTimeout(() => process.exit(0), 3000).unref();
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }).catch((e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port already in use: ${e.message}` : e);
    process.exit(1);
  });
}

module.exports = { startServices };
