// Arduino Nano (arduino:avr:nano): an Uno clone — same ATmega328P, pin map,
// clock and EEPROM. Reuse the Uno's config; only the FQBN differs.
const uno = require('./uno');

module.exports = {
     ...uno,
     fqbn: 'arduino:avr:nano',
};
