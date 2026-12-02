'use strict';
/** Resets data/db.json to the fictional demo data set. Stop the server first. */
const { loadConfig } = require('../src/config');
const { createStore } = require('../src/store');
const { buildSeed } = require('../src/seed');

const cfg = loadConfig();
const store = createStore(cfg.dataFile);
store.replaceAll(buildSeed(cfg));
const d = store.data;
console.log(`Seeded ${d.users.length} users, ${d.channels.length} channels, ${d.slots.length} slots, ${d.announcements.length} announcements -> ${cfg.dataFile}`);
