const os = require('os')
const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const { performance } = require('perf_hooks');
const avr8js = require('avr8js');
const intelhex = require('intel-hex');

const ws = require('ws');

const PUBLISH_MILLIS = Number(process.env.PUBLISH_MILLIS) || 250;
const BATCH_MILLIS = Number(process.env.BATCH_MILLIS) || 0;
const INSTRUCTION_CHUNK_SIZE = Number(process.env.INSTRUCTION_CHUNK_SIZE) || 500000;
const REALTIME = process.env.REALTIME === 'true';
const MIN_DIFF_TO_PUBLISH = Number(process.env.MIN_DIFF_TO_PUBLISH) || 0;
let isPaused = !!process.env.PAUSE_ON_START;
const WS_TOKEN = process.env.WS_TOKEN || '';

// Open custom file descriptors (fd 3/4 are provided by socat, they may be
// shared with the parent process, so they must not be closed by the streams)
const input = fs.createReadStream(null, { fd: 3, autoClose: false });
const output = fs.createWriteStream(null, { fd: 4, autoClose: false });
input.on('error', error => process.stderr.write(`serial input (fd 3) unavailable: ${error.message}\n`));
output.on('error', error => process.stderr.write(`serial output (fd 4) unavailable: ${error.message}\n`));

let messageQueue = [];
var cpu;
var adc;
const ports = {};
const listeningModes = {};
const activeAnalogListeners = new Set();
// Serial input state of the *current* firmware run. The input stream and its
// handler live at module level so that a firmware reload does not stack
// duplicate listeners; each run (re)points usart/callback at its own instances.
const serialState = { buff: [], usart: null, sending: false, callback: null };
var serialDebug;
var lastPublish = new Date();

// Registered exactly once: runCode only (re)points serialState at the current
// firmware's usart/callback, so a reload cannot stack duplicate handlers.
input.on('data', data => {
        var bytes = Array.prototype.slice.call(data, 0);
        for (let i = 0; i < bytes.length; i++) serialState.buff.push(bytes[i]);
        if (!serialState.sending && serialState.usart) {
            serialState.sending = true;
            sendNextChar();
        }
        if (serialDebug && serialState.callback) {
            serialState.callback({ type: 'serialDebug', direction: 'RX', bytes: bytes });
        }
});

const clockFrequency = 16e6;  // 16 MHz
const unoPinMappings = {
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
};
// TODO use pwmFrequency


/**
 * Precomputed lookup tables for O(1) pin mapping.
 * 
 * pinToAvr: Maps Arduino pin names (e.g., '13', 'A0', 'D13') to their AVR port and pin bit.
 * portAvrPinToArduino: Maps AVR port names to an array of Arduino pin names, indexed by bit.
 */
const pinToAvr = {};
const portAvrPinToArduino = {};

for (const [arduinoPin, mapping] of Object.entries(unoPinMappings)) {
    pinToAvr[arduinoPin] = mapping;
    // Support 'D' prefix for digital pins (e.g., 'D13')
    if (!arduinoPin.startsWith('A')) {
        pinToAvr['D' + arduinoPin] = mapping;
    }

    if (!portAvrPinToArduino[mapping.port]) {
        portAvrPinToArduino[mapping.port] = [];
    }
    portAvrPinToArduino[mapping.port][mapping.pin] = arduinoPin;
}

const pinToIndex = {};
let pinCounter = 0;
for (const arduinoPin of Object.keys(unoPinMappings)) {
    pinToIndex[arduinoPin] = pinCounter++;
    if (!arduinoPin.startsWith('A')) pinToIndex['D' + arduinoPin] = pinToIndex[arduinoPin];
}
const NUM_PINS = pinCounter;
const FIELDS_PER_PIN = 5;
const LAST_STATE_OFFSET = 0;
const LAST_STATE_CYCLES_OFFSET = 1;
const LAST_UPDATE_CYCLES_OFFSET = 2;
const LAST_STATE_PUBLISHED_OFFSET = 3;
const PIN_HIGH_CYCLES_OFFSET = 4;

const args = process.argv.slice(2);

const DEFAULT_EEPROM_SIZE = 1024;

// EEPROM sizes (in bytes) of the MCUs the supported FQBNs are based on
const EEPROM_SIZE_BY_MCU = {
    atmega328p: 1024,
    atmega32u4: 1024,
    atmega2560: 4096,
    atmega1280: 4096,
    atmega168: 512,
    atmega88: 512,
    atmega8: 512,
    atmega48: 256,
    attiny85: 512,
    attiny84: 512,
    attiny45: 256,
    attiny44: 256,
    attiny25: 128,
    attiny24: 128,
};

// Default MCU per FQBN (PACKAGER:ARCH:BOARD) for boards that do not select
// one through their "cpu"/"mcu"/"chip" menu option
const MCU_BY_FQBN = {
    'arduino:avr:uno': 'atmega328p',
    'arduino:avr:nano': 'atmega328p',
    'arduino:avr:mega': 'atmega2560',
    'arduino:avr:pro': 'atmega328p',
    'arduino:avr:mini': 'atmega328p',
    'arduino:avr:ethernet': 'atmega328p',
    'arduino:avr:fio': 'atmega328p',
    'arduino:avr:micro': 'atmega32u4',
    'arduino:avr:leonardo': 'atmega32u4',
    'arduino:avr:yun': 'atmega32u4',
    'arduino:avr:gemma': 'attiny85',
};

function findMcu(token) {
    if (!token) {
        return undefined;
    }
    if (EEPROM_SIZE_BY_MCU[token]) {
        return token;
    }
    if (/^\d+$/.test(token)) {
        // Board menu options like "chip=85" (ATTinyCore) or "cpu=8"
        return findMcu(`attiny${token}`) || findMcu(`atmega${token}`);
    }
    // Board menu options like "cpu=atmega328" (ATmega328P)
    return Object.keys(EEPROM_SIZE_BY_MCU)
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
    return MCU_BY_FQBN[[packager, arch, board].join(':')];
}

function resolveEepromSize(env = process.env) {
    if (env.EEPROM_SIZE) {
        const size = Number(env.EEPROM_SIZE);
        if (!Number.isInteger(size) || size <= 0) {
            throw new Error(`Invalid EEPROM_SIZE: ${env.EEPROM_SIZE}`);
        }
        return size;
    }
    const mcu = resolveMcu(env.BUILD_FQBN);
    return (mcu && EEPROM_SIZE_BY_MCU[mcu]) || DEFAULT_EEPROM_SIZE;
}

/**
 * EEPROM backend that keeps its content in a file so that EEPROM values
 * survive a restart of the simulation.
 */
class PersistentEEPROMBackend extends avr8js.EEPROMMemoryBackend {
    constructor(size, filePath) {
        super(size);
        this.filePath = filePath;
        const directory = path.dirname(filePath);
        if (directory) {
            fs.mkdirSync(directory, { recursive: true });
        }
        if (fs.existsSync(filePath)) {
            this.memory.set(fs.readFileSync(filePath).subarray(0, size));
        }
    }

    writeMemory(addr, value) {
        super.writeMemory(addr, value);
        this.persist();
    }

    eraseMemory(addr) {
        super.eraseMemory(addr);
        this.persist();
    }

    persist() {
          // Write in place: a renameSync over a single-file bind mount would hide the new
          // bytes behind the mount point and never reach the host file, breaking persistence.
        fs.writeFileSync(this.filePath, this.memory);
    }
}

let shouldStop = false;

function stop() {
    shouldStop = true;
}

const runCode = async (hexContent, portCallback) => {
    const { data } = intelhex.parse(fs.readFileSync(hexContent));
    const progData = new Uint8Array(data);

    // Set up the simulation
    cpu = new avr8js.CPU(new Uint16Array(progData.buffer));
    adc = new avr8js.AVRADC(cpu, avr8js.adcConfig);

    // (Re)create the ports for every run: they are bound to this run's CPU, so
    // ports left over from a previous (reloaded) firmware must not be reused.
    for (const portName of Object.keys(ports)) {
        delete ports[portName];
    }
    for (const mapping of Object.values(unoPinMappings)) {
        const portName = mapping.port;
        if (!ports[portName]) {
            ports[portName] = new avr8js.AVRIOPort(cpu, avr8js[`port${portName}Config`]);
        }
    }

    const portStates = new Float64Array(NUM_PINS * FIELDS_PER_PIN);
    const handlePort = (portName, portCallback) => {        
        const port = ports[portName];
        const arduinoPins = portAvrPinToArduino[portName] || [];
        let lastValue = 0;
        port.addListener((value) => {
            const changed = value ^ lastValue;
            if (changed === 0) {
                return;
            }
            lastValue = value;

            for (let i = 0; i < arduinoPins.length; i++) {
                if (changed & (1 << i)) {
                    const arduinoPin = arduinoPins[i];
                    const state = port.pinState(i) === avr8js.PinState.High;
                    const idx = pinToIndex[arduinoPin] * FIELDS_PER_PIN;

                    const lastState = portStates[idx + LAST_STATE_OFFSET] === 1;
                    if (lastState !== state) {
                        if (lastState) {
                            portStates[idx + PIN_HIGH_CYCLES_OFFSET] += (cpu.cycles - portStates[idx + LAST_STATE_CYCLES_OFFSET]);
                        }
                        portStates[idx + LAST_STATE_OFFSET] = state ? 1 : 0;
                        portStates[idx + LAST_STATE_CYCLES_OFFSET] = cpu.cycles;
                        if (listeningModes[arduinoPin] === 'digital') {
                            const cpuTime = (cpu.cycles / clockFrequency).toFixed(6);
                            portCallback({ type: 'pinState', pin: arduinoPin, state: state, cpuTime: cpuTime });
                            portStates[idx + LAST_STATE_PUBLISHED_OFFSET] = state ? 1 : 0;
                        }
                    }
                }
            }
        });
    };
    handlePort('B', portCallback);
    handlePort('D', portCallback);

    const usart = new avr8js.AVRUSART(cpu, avr8js.usart0Config, clockFrequency);
    // Coalesce serial TX into one write per tick (cuts GC pressure on busy
    // Serial.print loops). shortcut: no drain/backpressure handling — add it if a
    // client reads slowly enough to fill the fd 4 buffer.
    const txQueue = [];
    let txScheduled = false;
    const flushTx = () => {
        if (txQueue.length === 0) return;
        output.write(Buffer.from(txQueue));
        txQueue.length = 0;
        txScheduled = false;
    };
    usart.onByteTransmit = data => {
        txQueue.push(data);
        if (serialDebug) {
            portCallback({ type: 'serialDebug', direction: 'TX', bytes: [data] });
        }
        if (!txScheduled) {
            txScheduled = true;
            setImmediate(flushTx);
        }
    };
    usart.onRxComplete = () => sendNextChar();
    // Point the module-level serial input at this run's usart. Bytes buffered
    // while no firmware was running (e.g. during a reload) are drained now.
    serialState.usart = usart;
    serialState.callback = portCallback;
    serialState.sending = false;
    if (serialState.buff.length > 0) {
        serialState.sending = true;
        sendNextChar();
    }

    new avr8js.AVRTimer(cpu, avr8js.timer0Config);
    new avr8js.AVRTimer(cpu, avr8js.timer1Config);
    new avr8js.AVRTimer(cpu, avr8js.timer2Config);

    const eepromSize = resolveEepromSize();
    const eepromFile = process.env.EEPROM_FILE;
    const eepromBackend = eepromFile
        ? new PersistentEEPROMBackend(eepromSize, eepromFile)
        : new avr8js.EEPROMMemoryBackend(eepromSize);
    new avr8js.AVREEPROM(cpu, eepromBackend, avr8js.eepromConfig);

    let syncStartTime = performance.now();
    let syncStartCycles = cpu.cycles;
    let lastRealtimeCheck = syncStartTime;

    while (!shouldStop) {
        if (!isPaused) {
            if (REALTIME) {
                const now = performance.now();
                if (now - lastRealtimeCheck > 1) { // 1ms threshold
                    const elapsedMs = now - syncStartTime;
                    const targetCycles = Math.floor((elapsedMs * clockFrequency) / 1000);
                    let cyclesToRun = targetCycles - (cpu.cycles - syncStartCycles);

                    if (cyclesToRun > 0) {
                        const maxBurst = clockFrequency / 10;
                        if (cyclesToRun > maxBurst) {
                            cyclesToRun = maxBurst;
                            syncStartTime = now;
                            syncStartCycles = cpu.cycles;
                        }

                        while (cyclesToRun > 0 && !isPaused) {
                            const prevCycles = cpu.cycles;
                            avr8js.avrInstruction(cpu);
                            cpu.tick();
                            cyclesToRun -= (cpu.cycles - prevCycles);
                        }
                    }
                    lastRealtimeCheck = now;
                }
            } else {
                for (let i = 0; i < INSTRUCTION_CHUNK_SIZE; i++) {
                    avr8js.avrInstruction(cpu);
                    cpu.tick();
                }
            }
        } else {
            syncStartTime = performance.now();
            syncStartCycles = cpu.cycles;
            lastRealtimeCheck = syncStartTime;
        }
        await new Promise(resolve => setTimeout(resolve));

        try {
            while (messageQueue.length > 0) {
                processMessage(messageQueue.shift(), portCallback);
            }
        } catch (e) {
            console.error(e);
        }

        const now = new Date();
        if (now - lastPublish > PUBLISH_MILLIS) {
            lastPublish = now;

            for (const arduinoPin of activeAnalogListeners) {
                const mapping = pinToAvr[arduinoPin];
                if (!mapping) continue;

                const port = ports[mapping.port];
                const avrPin = mapping.pin;
                const idx = pinToIndex[arduinoPin] * FIELDS_PER_PIN;

                if (port.pinState(avrPin) === avr8js.PinState.High) {
                    portStates[idx + PIN_HIGH_CYCLES_OFFSET] += (cpu.cycles - portStates[idx + LAST_STATE_CYCLES_OFFSET]);
                }

                const cyclesSinceUpdate = cpu.cycles - portStates[idx + LAST_UPDATE_CYCLES_OFFSET];
                if (cyclesSinceUpdate > 0) {
                    const state = Math.round(portStates[idx + PIN_HIGH_CYCLES_OFFSET] / cyclesSinceUpdate * 255);
                    if (Math.abs(state - portStates[idx + LAST_STATE_PUBLISHED_OFFSET]) > MIN_DIFF_TO_PUBLISH) {
                        const cpuTime = (cpu.cycles / clockFrequency).toFixed(6);
                        portCallback({ type: 'pinState', pin: arduinoPin, state: state, cpuTime: cpuTime });
                        portStates[idx + LAST_STATE_PUBLISHED_OFFSET] = state;
                    }
                }
                
                portStates[idx + LAST_UPDATE_CYCLES_OFFSET] = cpu.cycles;
                portStates[idx + LAST_STATE_CYCLES_OFFSET] = cpu.cycles;
                portStates[idx + PIN_HIGH_CYCLES_OFFSET] = 0;
            }
        }
    }
    flushTx();
}

function sendNextChar() {
    if (serialState.buff.length > 0 && serialState.usart) {
        const ch = serialState.buff.shift();
        serialState.usart.writeByte(ch);
    } else {
        serialState.sending = false;
    }
}

function sendMessage(msg) {
    messageQueue.push(msg);
}

function processMessage(msg, callbackPinState) {
    if (!msg || typeof msg !== 'object') return;
    // { "type": "pinMode", "pin": "12", "mode": "analog" }
    const mapping = pinToAvr[msg.pin];
    if (msg.type === 'pinMode') {
        if (msg.mode === 'analog' || msg.mode === 'pwm') {
            listeningModes[msg.pin] = 'analog';
            activeAnalogListeners.add(msg.pin);
        } else if (msg.mode === 'digital') {
            listeningModes[msg.pin] = 'digital';
            activeAnalogListeners.delete(msg.pin);
            const cpuTime = (cpu.cycles / clockFrequency).toFixed(6);
            // Immediately publish the current state
            if (mapping && (mapping.port === 'B' || mapping.port === 'D')) {
                const state = ports[mapping.port].pinState(mapping.pin) === avr8js.PinState.High;
                callbackPinState({ type: 'pinState', pin: msg.pin, state: state, cpuTime: cpuTime });
            }
        } else {
            listeningModes[msg.pin] = undefined;
            activeAnalogListeners.delete(msg.pin);
        }
    } else if (msg.type === 'fakePinState' || msg.type === 'pinState') {
        if (typeof msg.state === 'boolean') {
            // { "type": "pinState", "pin": "12", "state": true }
            if (mapping && (mapping.port === 'B' || mapping.port === 'D')) {
                ports[mapping.port].setPin(mapping.pin, msg.state);
            }
        } else if (typeof msg.state === 'number') {
            // { "type": "pinState", "pin": "12", "state": 42 }
            if (mapping && (mapping.port === 'C' || mapping.port === 'D')) {
                adc.channelValues[mapping.pin] = msg.state * 5 / 1024;
            }
        }
    } else if (msg.type === 'control') {
        if (msg.action === 'play' || msg.action === 'unpause') {
            isPaused = false;
        } else if (msg.action === 'pause') {
            isPaused = true;
        } else if (msg.action === 'reload') {
            shouldStop = true;
        }
    } else if (msg.type === 'serialDebug') {
        serialDebug = msg.state;
    }
    if (msg.replyId) {
        callbackPinState({ ...msg, executed: true });
    }
}

function main() {
    const hexPath = args.length == 0 ? 'sketch.ino' : args[0];

    // const callback = (pin, state) => {};
    const wss = new ws.WebSocketServer({
        port: 8080,
        perMessageDeflate: {
            concurrencyLimit: 2, // Limits zlib concurrency for perf.
            threshold: 1024 // Size (in bytes) below which messages should not be compressed if context takeover is disabled.
        }
    });

    const pendingMessages = [];
    let batchTimer = null;

    const flushMessages = () => {
        if (pendingMessages.length > 0) {
            pendingMessages.forEach(msg => {
                const json = JSON.stringify(msg);
                wss.clients.forEach(client => {
                    if (client.readyState === ws.WebSocket.OPEN) {
                        client.send(json);
                    }
                });
            });
            pendingMessages.length = 0;
        }
        batchTimer = null;
    };

    const callbackPinState = (msg) => {
        if (BATCH_MILLIS > 0) {
            pendingMessages.push(msg);
            if (!batchTimer) {
                batchTimer = setTimeout(flushMessages, BATCH_MILLIS);
            }
        } else {
            const json = JSON.stringify(msg);
            wss.clients.forEach(client => {
                if (client.readyState === ws.WebSocket.OPEN) {
                    client.send(json);
                }
            });
        }
    };

    wss.on('connection', function connection(ws, req) {
        if (WS_TOKEN) {
            let token = null;
            try {
                token = new URL(req.url, 'ws://localhost').searchParams.get('token');
            } catch (e) {
                console.error('WebSocket connection rejected: unparseable request URL');
                ws.terminate();
                return;
            }
            if (token !== WS_TOKEN) {
                console.error('WebSocket connection rejected: invalid token');
                ws.terminate();
                return;
            }
        }
        ws.on('message', function message(data) {
            if (data) {
                try {
                    sendMessage(JSON.parse(data));
                } catch (e) {
                    console.error(`Failed to parse JSON: ${data}, Error: ${e.message}`);
                }
            }
        });
    });

    let runPromise = runCode(hexPath, callbackPinState);
    let reloading = false;
    let reloadQueued = false;
    let shuttingDown = false;

    // Hot-reload the firmware in place: stop the running simulation loop and
    // start a new one with the (recompiled) hex file. The process, the
    // WebSocket server, the serial bridge and all pin subscriptions stay
    // alive, so clients do not observe a disconnect.
    const reload = async () => {
        if (reloading) {
            reloadQueued = true;
            return;
        }
        reloading = true;
        try {
            do {
                reloadQueued = false;
                console.log(`Reloading firmware from ${hexPath}...`);
                shouldStop = true;
                serialState.usart = null;
                await runPromise;
                if (shuttingDown) {
                    return;
                }
                shouldStop = false;
                runPromise = runCode(hexPath, callbackPinState);
                callbackPinState({ type: 'firmwareReload' });
            } while (reloadQueued && !shuttingDown);
        } finally {
            reloading = false;
        }
    };

    // WATCH mode: the entrypoint recompiles into the same hex file (atomic
    // rename), so polling its mtime is enough to pick up new firmware.
    if (process.env.WATCH === 'true') {
        const watchInterval = Math.max(100, (Number(process.env.WATCH_INTERVAL) || 1) * 1000);
        fs.watchFile(hexPath, { interval: watchInterval }, (curr, prev) => {
            if (curr.mtimeMs && curr.mtimeMs !== prev.mtimeMs) {
                reload();
            }
        });
    }

    // Graceful shutdown on SIGTERM/SIGINT
    const shutdown = () => {
        if (batchTimer) clearTimeout(batchTimer);
        console.log('Shutting down gracefully...');
        shuttingDown = true;
        fs.unwatchFile(hexPath);
        shouldStop = true;
        serialState.usart = null;
        wss.close(() => {
            process.exit(0);
        });
        // Force exit after timeout
        setTimeout(() => process.exit(1), 5000);
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
}

if (require.main === module) {
    main();
}

module.exports = {
    runCode,
    sendMessage,
    resolveEepromSize,
    stop
}
