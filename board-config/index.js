const fs = require('fs');
const path = require('path');

const DEFAULT_FQBN = 'arduino:avr:uno';
const DEFAULT_EEPROM_SIZE = 1024;

// Well-known EEPROM sizes for FQBNs that have no board config yet (looked up by
// the base FQBN, menu options ignored), so an unconfigured Mega keeps its full
// 4096-byte ATmega2560 EEPROM instead of the 1024 default that would truncate
// a 4 KB EEPROM file. Drop a board-config/<board>.js instead for full support.
const KNOWN_FQBN_EEPROM = {
  'arduino:avr:mega': 4096,
};

// One config file per board: drop a new <board>.js in this directory and it is
// picked up automatically. Files are sorted by name so the discovery order is
// deterministic across runs and environments (fs.readdirSync is not ordered).
const boards = fs.readdirSync(__dirname)
  .filter(f => f.endsWith('.js') && f !== 'index.js')
  .sort()
  .map(f => require(path.join(__dirname, f)));

// Build the FQBN -> board index. A FQBN is a unique board identifier, so two
// files declaring the same one with different settings is a config error that
// would otherwise make pin/clock/port selection vary between runs: reject it
// and name the offender instead of silently keeping an arbitrary one.
function buildBoardByFqbn(boards) {
  const byFqbn = {};
  for (const board of boards) {
    if (byFqbn[board.fqbn]) {
      throw new Error(`Duplicate FQBN ${board.fqbn}: declared by more than one board config`);
    }
    byFqbn[board.fqbn] = board;
  }
  return byFqbn;
}
const boardByFqbn = buildBoardByFqbn(boards);

// EEPROM sizes (in bytes) of the MCUs the board configs are based on
const eepromByMcu = {};
for (const board of boards) {
  eepromByMcu[board.mcu] = board.eepromSize;
}

// Select the board config for a FQBN. Pins/clock/eeprom are taken from the
// matching board; unknown FQBNs fall back to the default board.
function resolveBoard(fqbn = process.env.BUILD_FQBN) {
  if (!fqbn) {
    return boardByFqbn[DEFAULT_FQBN];
  }
  const [packager, arch, board] = fqbn.split(':');
  const key = [packager, arch, board].join(':');
  return boardByFqbn[key] || boardByFqbn[DEFAULT_FQBN];
}

function findMcu(token) {
  if (!token) {
    return undefined;
  }
  if (eepromByMcu[token]) {
    return token;
  }
  if (/^\d+$/.test(token)) {
    // Board menu options like "chip=85" (ATTinyCore) or "cpu=8"
    return findMcu(`attiny${token}`) || findMcu(`atmega${token}`);
  }
  // Board menu options like "cpu=atmega328" (ATmega328P)
  return Object.keys(eepromByMcu)
    .filter(mcu => mcu.startsWith(token) || token.startsWith(mcu))
    .sort((a, b) => b.length - a.length)[0];
}

function resolveMcu(fqbn) {
  if (!fqbn) {
    return undefined;
  }
  const [packager, arch, board, ...options] = fqbn.split(':');
  if (!board) {
    return undefined;
  }
  const menuOption = /(?:^|,)(?:cpu|mcu|chip)=([^,]+)/.exec(options.join(','));
  if (menuOption) {
    const mcu = findMcu(menuOption[1].toLowerCase());
    if (mcu) {
      return mcu;
    }
  }
  const matched = boardByFqbn[[packager, arch, board].join(':')];
  return matched ? matched.mcu : undefined;
}

function resolveEepromSize(env = process.env) {
  if (env.EEPROM_SIZE) {
    const size = Number(env.EEPROM_SIZE);
    if (!Number.isInteger(size) || size <= 0) {
      throw new Error(`Invalid EEPROM_SIZE: ${env.EEPROM_SIZE}`);
    }
    return size;
  }
  const fqbn = env.BUILD_FQBN;
  const mcu = resolveMcu(fqbn);
  // Fall back to a well-known size for FQBNs without a board config, then
  // the default; the base FQBN (menu options ignored) matches resolveMcu.
  const base = fqbn && fqbn.split(':').slice(0, 3).join(':');
  return (mcu && eepromByMcu[mcu]) || KNOWN_FQBN_EEPROM[base] || DEFAULT_EEPROM_SIZE;
}

module.exports = {
  resolveBoard,
  resolveMcu,
  findMcu,
  resolveEepromSize,
  boardByFqbn,
  eepromByMcu,
  buildBoardByFqbn,
  DEFAULT_FQBN,
  DEFAULT_EEPROM_SIZE,
};
