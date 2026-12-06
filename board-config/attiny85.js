// ATtiny85 (arduino:avr:attiny85): an 8-pin MCU with six I/O pins, all on port
// B, and no ADC. 8 MHz internal clock, 512-byte EEPROM.
// Pins 3 (OC1B) and 5 (OC0B) are PWM-capable.
module.exports = {
   fqbn: 'arduino:avr:attiny85',
   mcu: 'attiny85',
   clockFrequency: 8e6, // 8 MHz internal
   eepromSize: 512,
     // No analog input on the ATtiny85; all six pins live on port B.
   digitalPorts: ['B'],
   analogPorts: [],
   pinMappings: {
          '0': { port: 'B', pin: 0 },
          '1': { port: 'B', pin: 1 },
          '2': { port: 'B', pin: 2 },
          '3': { port: 'B', pin: 3 }, // PWM (Timer 1, OC1B)
          '4': { port: 'B', pin: 4 },
          '5': { port: 'B', pin: 5 }, // PWM (Timer 0, OC0B)
    },
};
