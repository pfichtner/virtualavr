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
});
