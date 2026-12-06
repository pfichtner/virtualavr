const assert = require('assert');
const { resolveEepromSize } = require('../virtualavr');
// Only the Uno has a board config yet; unconfigured FQBNs fall back to the
// default EEPROM size (1024). Add a config under board-config/ to change that.
assert.equal(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:uno' }), 1024);
assert.equal(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:mega' }), 1024);
assert.equal(resolveEepromSize({ EEPROM_SIZE: '256' }), 256);
assert.throws(() => resolveEepromSize({ EEPROM_SIZE: '0' }));
console.log('eeprom-size checks passed');
