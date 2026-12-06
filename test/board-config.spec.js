const { resolveBoard, resolveEepromSize, buildBoardByFqbn } = require('../board-config');

describe('board-config', () => {
  it('resolves the Uno by FQBN', () => {
    const board = resolveBoard('arduino:avr:uno');
    expect(board.fqbn).toBe('arduino:avr:uno');
    expect(board.mcu).toBe('atmega328p');
    expect(board.clockFrequency).toBe(16e6);
    expect(board.eepromSize).toBe(1024);
    expect(Object.keys(board.pinMappings)).toHaveLength(20);
  });

  it('auto-discovers the Nano as an Uno clone', () => {
    const nano = resolveBoard('arduino:avr:nano');
    expect(nano.fqbn).toBe('arduino:avr:nano');
    // same ATmega328P: identical clock/eeprom and a shared (not copied) pin map
    expect(nano.mcu).toBe('atmega328p');
    expect(nano.clockFrequency).toBe(16e6);
    expect(nano.eepromSize).toBe(1024);
    expect(nano.pinMappings).toBe(resolveBoard('arduino:avr:uno').pinMappings);
  });

  it('resolves the ATtiny85 by FQBN', () => {
    const attiny = resolveBoard('arduino:avr:attiny85');
    expect(attiny.fqbn).toBe('arduino:avr:attiny85');
    expect(attiny.mcu).toBe('attiny85');
    expect(attiny.clockFrequency).toBe(8e6);
    expect(attiny.eepromSize).toBe(512);
    expect(attiny.digitalPorts).toEqual(['B']);
    expect(attiny.analogPorts).toEqual([]);
    expect(Object.keys(attiny.pinMappings)).toHaveLength(6);
   });

  it('resolves the ATtiny85 EEPROM size from its FQBN', () => {
    expect(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:attiny85' })).toBe(512);
   });

  it('falls back to the default board for unknown FQBNs', () => {
    expect(resolveBoard('arduino:avr:doesnotexist').fqbn).toBe('arduino:avr:uno');
  });

  it('resolves EEPROM size from FQBN or the EEPROM_SIZE override', () => {
    expect(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:uno' })).toBe(1024);
    expect(resolveEepromSize({ BUILD_FQBN: 'arduino:avr:mega' })).toBe(4096);
    expect(resolveEepromSize({ EEPROM_SIZE: '256' })).toBe(256);
    expect(() => resolveEepromSize({ EEPROM_SIZE: '0' })).toThrow();
  });

  it('rejects duplicate FQBNs instead of keeping an arbitrary one', () => {
    expect(() => buildBoardByFqbn([
      { fqbn: 'arduino:avr:uno', mcu: 'atmega328p' },
      { fqbn: 'arduino:avr:uno', mcu: 'atmega328p', clockFrequency: 8e6 },
    ])).toThrow(/Duplicate FQBN/);
    });
  it('resolves the Mega by FQBN', () => {
    const mega = resolveBoard('arduino:avr:mega');
    expect(mega.fqbn).toBe('arduino:avr:mega');
    expect(mega.mcu).toBe('atmega2560');
    expect(mega.clockFrequency).toBe(16e6);
    expect(mega.eepromSize).toBe(4096);
    expect(mega.digitalPorts).toEqual(['B', 'C', 'D', 'E', 'G', 'H']);
    expect(mega.analogPorts).toEqual(['D', 'F', 'K']);
    expect(Object.keys(mega.pinMappings)).toHaveLength(70);
   });
});
