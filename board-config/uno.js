// Board configuration for the Arduino Uno (arduino:avr:uno).
// Drop a new <board>.js in this directory to add another board; index.js
// auto-discovers it. A board declares everything virtualavr.js needs about it:
// its MCU, clock, EEPROM size, the ports to watch and the Arduino->AVR pin map.
module.exports = {
     fqbn: 'arduino:avr:uno',
     mcu: 'atmega328p',
     clockFrequency: 16e6, // 16 MHz
     eepromSize: 1024,
     // Ports to attach digital pin-state listeners to (handlePort), and ports
     // whose pins can be driven as ADC channels (adc.channelValues).
     digitalPorts: ['B', 'D'],
     analogPorts: ['C', 'D'],
     pinMappings: {
          '0': { port: 'D', pin: 0 },
          '1': { port: 'D', pin: 1 },
          '2': { port: 'D', pin: 2 },
          '3': { port: 'D', pin: 3, pwmFrequency: 490 }, // PWM (Timer 2)
          '4': { port: 'D', pin: 4 },
          '5': { port: 'D', pin: 5, pwmFrequency: 980 }, // PWM (Timer 0)
          '6': { port: 'D', pin: 6, pwmFrequency: 980 }, // PWM (Timer 0)
          '7': { port: 'D', pin: 7 },
          '8': { port: 'B', pin: 0 },
          '9': { port: 'B', pin: 1, pwmFrequency: 490 }, // PWM (Timer 1)
          '10': { port: 'B', pin: 2, pwmFrequency: 490 }, // PWM (Timer 1)
          '11': { port: 'B', pin: 3, pwmFrequency: 490 }, // PWM (Timer 2)
          '12': { port: 'B', pin: 4 },
          '13': { port: 'B', pin: 5 },
          'A0': { port: 'C', pin: 0 },
          'A1': { port: 'C', pin: 1 },
          'A2': { port: 'C', pin: 2 },
          'A3': { port: 'C', pin: 3 },
          'A4': { port: 'C', pin: 4 },
          'A5': { port: 'C', pin: 5 },
     },
     // TODO use pwmFrequency
};
