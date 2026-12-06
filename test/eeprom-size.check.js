const assert = require('assert');
const { resolveEepromSize } = require('../virtualavr');
// The Mega (ATmega2560) is a known exception at 4096 even without a board
// config; other unconfigured FQBNs fall back to the default size (1024).
assert.equal(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:uno' }), 1024);
assert.equal(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:mega' }), 4096);
assert.equal(resolveEepromSize({ EEPROM_SIZE: '256' }), 256);
assert.throws(() => resolveEepromSize({ EEPROM_SIZE: '0' }));
console.log('eeprom-size checks passed');
