const assert = require('assert');
const { resolveEepromSize } = require('../virtualavr');
const { resolveMcu } = require('../board-config');
// The Mega (ATmega2560) is a known exception at 4096 even without a board
// config; other unconfigured FQBNs fall back to the default size (1024).
assert.equal(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:uno' }), 1024);
assert.equal(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:mega' }), 4096);
assert.equal(resolveEepromSize({ EEPROM_SIZE: '256' }), 256);
assert.throws(() => resolveEepromSize({ EEPROM_SIZE: '0' }));
// The Uno's configured EEPROM (1024) equals the default, so passing 1024 does not
// prove the FQBN resolved; assert it resolves to its configured MCU so a silent
// fallback to the default is caught.
assert.equal(resolveMcu('arduino:avr:uno'), 'atmega328p');
console.log('eeprom-size checks passed');
