const assert = require('assert');
const { resolveEepromSize } = require('../virtualavr');
assert.equal(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:uno' }), 1024);
assert.equal(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:mega' }), 4096);
assert.equal(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:gemma' }), 512);
assert.equal(resolveEepromSize({ EEPROM_SIZE: '256' }), 256);
assert.throws(() => resolveEepromSize({ EEPROM_SIZE: '0' }));
console.log('eeprom-size checks passed');
