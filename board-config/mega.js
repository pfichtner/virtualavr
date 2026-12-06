// Arduino Mega 2560 (arduino:avr:mega): an ATmega2560 with 54 digital pins,
// 16 analog inputs (A0-A15) and a 4 KB EEPROM. 16 MHz clock.
//
// The ATmega2560 spreads its I/O across ports B,C,D,E,G,H (digital) plus F,K
// (analog). A12-A15 reuse the PD4-PD7 bits already used by D4/D5/D53/D52, a
// long-standing Mega quirk: the shared pins appear under both names here.
// PWM-capable pins are D3-D11.
module.exports = {
    fqbn: 'arduino:avr:mega',
    mcu: 'atmega2560',
    clockFrequency: 16e6, // 16 MHz
    eepromSize: 4096,
    // Ports whose pin states are watched (handlePort) and that can be driven by
    // fakePinState. F and K are analog-only (A0-A11), so they are not digital.
    digitalPorts: ['B', 'C', 'D', 'E', 'G', 'H'],
    // Ports whose pins can be driven as ADC channels (adc.channelValues). D
    // carries both digital pins and A12-A15, so it appears in both lists.
    analogPorts: ['D', 'F', 'K'],
    pinMappings: {
        // 0-5: port D (UART0 is D0/D1); D3-D5 are PWM.
        '0': { port: 'D', pin: 0 },
        '1': { port: 'D', pin: 1 },
        '2': { port: 'D', pin: 2 },
        '3': { port: 'D', pin: 3 },
        '4': { port: 'D', pin: 4 },
        '5': { port: 'D', pin: 5 },
        // 6-13: port E; D6-D11 are PWM.
        '6': { port: 'E', pin: 6 },
        '7': { port: 'E', pin: 7 },
        '8': { port: 'E', pin: 4 },
        '9': { port: 'E', pin: 5 },
        '10': { port: 'E', pin: 3 },
        '11': { port: 'E', pin: 2 },
        '12': { port: 'E', pin: 1 },
        '13': { port: 'E', pin: 0 },
        // 14-21: port B (also the serial/USB I2C and SPI block)
        '14': { port: 'B', pin: 0 },
        '15': { port: 'B', pin: 1 },
        '16': { port: 'B', pin: 2 },
        '17': { port: 'B', pin: 3 },
        '18': { port: 'B', pin: 4 },
        '19': { port: 'B', pin: 5 },
        '20': { port: 'B', pin: 6 },
        '21': { port: 'B', pin: 7 },
        // 22-25: port G
        '22': { port: 'G', pin: 15 },
        '23': { port: 'G', pin: 14 },
        '24': { port: 'G', pin: 13 },
        '25': { port: 'G', pin: 12 },
        // 26-27: port E
        '26': { port: 'E', pin: 13 },
        '27': { port: 'E', pin: 12 },
        // 28-34: port H (UART3 and UART2 block)
        '28': { port: 'H', pin: 6 },
        '29': { port: 'H', pin: 5 },
        '30': { port: 'H', pin: 4 },
        '31': { port: 'H', pin: 3 },
        '32': { port: 'H', pin: 2 },
        '33': { port: 'H', pin: 1 },
        '34': { port: 'H', pin: 0 },
        // 35-39: port G (UART1 block)
        '35': { port: 'G', pin: 16 },
        '36': { port: 'G', pin: 17 },
        '37': { port: 'G', pin: 18 },
        '38': { port: 'G', pin: 19 },
        '39': { port: 'G', pin: 10 },
        // 40-41: port E (UART0 CTS/RTS)
        '40': { port: 'E', pin: 10 },
        '41': { port: 'E', pin: 11 },
        // 42-43: port E (I2C SCL/SDA)
        '42': { port: 'E', pin: 8 },
        '43': { port: 'E', pin: 9 },
        // 44-51: port C
        '44': { port: 'C', pin: 0 },
        '45': { port: 'C', pin: 1 },
        '46': { port: 'C', pin: 2 },
        '47': { port: 'C', pin: 3 },
        '48': { port: 'C', pin: 4 },
        '49': { port: 'C', pin: 5 },
        '50': { port: 'C', pin: 6 },
        '51': { port: 'C', pin: 7 },
        // 52-53: port D (reuse PD7/PD6, the same bits as A15/A14)
        '52': { port: 'D', pin: 7 },
        '53': { port: 'D', pin: 6 },
        // A0-A7: port F
        'A0': { port: 'F', pin: 0 },
        'A1': { port: 'F', pin: 1 },
        'A2': { port: 'F', pin: 2 },
        'A3': { port: 'F', pin: 3 },
        'A4': { port: 'F', pin: 4 },
        'A5': { port: 'F', pin: 5 },
        'A6': { port: 'F', pin: 6 },
        'A7': { port: 'F', pin: 7 },
        // A8-A11: port K
        'A8': { port: 'K', pin: 0 },
        'A9': { port: 'K', pin: 1 },
        'A10': { port: 'K', pin: 2 },
        'A11': { port: 'K', pin: 3 },
        // A12-A15 reuse PD4-PD7 (Mega quirk: also D4/D5/D53/D52).
        'A12': { port: 'D', pin: 4 },
        'A13': { port: 'D', pin: 5 },
        'A14': { port: 'D', pin: 6 },
        'A15': { port: 'D', pin: 7 },
    },
};
