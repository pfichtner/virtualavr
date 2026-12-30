const fs = require("fs");
const path = require("path");
const { performance } = require("perf_hooks");
const avr8js = require("avr8js");
const intelhex = require("intel-hex");

const ws = require("ws");
const { HardwareManager, parseComponentsConfig } = require("./hardware");

const PUBLISH_MILLIS = Number(process.env.PUBLISH_MILLIS) || 250;
const BATCH_MILLIS = Number(process.env.BATCH_MILLIS) || 0;
const INSTRUCTION_CHUNK_SIZE =
  Number(process.env.INSTRUCTION_CHUNK_SIZE) || 500000;
const REALTIME = process.env.REALTIME === "true";
const MIN_DIFF_TO_PUBLISH = Number(process.env.MIN_DIFF_TO_PUBLISH) || 0;
let isPaused = !!process.env.PAUSE_ON_START;
const WS_TOKEN = process.env.WS_TOKEN || "";

// Open custom file descriptors (fd 3/4 are provided by socat, they may be
// shared with the parent process, so they must not be closed by the streams)
const input = fs.createReadStream(null, { fd: 3, autoClose: false });
const output = fs.createWriteStream(null, { fd: 4, autoClose: false });
input.on("error", (error) =>
  process.stderr.write(`serial input (fd 3) unavailable: ${error.message}\n`),
);
output.on("error", (error) =>
  process.stderr.write(`serial output (fd 4) unavailable: ${error.message}\n`),
);

const messageQueue = [];
let cpu;
let adc;
// Hardware components of the current firmware run (see hardware/). Null
// when no components are configured, which is the default.
let hardwareManager = null;
const ports = {};
const listeningModes = {};
const activeAnalogListeners = new Set();
// Serial input state of the *current* firmware run. The input stream and its
// handler live at module level so that a firmware reload does not stack
// duplicate listeners; each run (re)points usart/callback at its own instances.
const serialState = { buff: [], usart: null, sending: false, callback: null };
let serialDebug;
let lastPublish = new Date();

// Registered exactly once: runCode only (re)points serialState at the current
// firmware's usart/callback, so a reload cannot stack duplicate handlers.
input.on("data", (data) => {
  const bytes = Array.prototype.slice.call(data, 0);
  for (let i = 0; i < bytes.length; i++) serialState.buff.push(bytes[i]);
  if (!serialState.sending && serialState.usart) {
    serialState.sending = true;
    sendNextChar();
  }
  if (serialDebug && serialState.callback) {
    serialState.callback({
      type: "serialDebug",
      direction: "RX",
      bytes: bytes,
    });
  }
});

// Board-specific config (pins, clock, EEPROM, ports) lives in board-config/.
// The active board is chosen by BUILD_FQBN (default arduino:avr:uno); see
// board-config/index.js. resolveEepromSize is re-exported below for tests.
const { resolveBoard, resolveEepromSize } = require("./board-config");
const board = resolveBoard();
const clockFrequency = board.clockFrequency;
const pinMappings = board.pinMappings;

/**
 * Precomputed lookup tables for O(1) pin mapping.
 *
 * pinToAvr: Maps Arduino pin names (e.g., '13', 'A0', 'D13') to their AVR port and pin bit.
 * portAvrPinToArduino: Maps AVR port names to an array of Arduino pin names, indexed by bit.
 */
const pinToAvr = {};
const portAvrPinToArduino = {};

for (const [arduinoPin, mapping] of Object.entries(pinMappings)) {
  pinToAvr[arduinoPin] = mapping;
  // Support 'D' prefix for digital pins (e.g., 'D13')
  if (!arduinoPin.startsWith("A")) {
    pinToAvr["D" + arduinoPin] = mapping;
  }

  if (!portAvrPinToArduino[mapping.port]) {
    portAvrPinToArduino[mapping.port] = [];
  }
  portAvrPinToArduino[mapping.port][mapping.pin] = arduinoPin;
}

const pinToIndex = {};
let pinCounter = 0;
for (const arduinoPin of Object.keys(pinMappings)) {
  pinToIndex[arduinoPin] = pinCounter++;
  if (!arduinoPin.startsWith("A"))
    pinToIndex["D" + arduinoPin] = pinToIndex[arduinoPin];
}
const NUM_PINS = pinCounter;
const FIELDS_PER_PIN = 5;
const LAST_STATE_OFFSET = 0;
const LAST_STATE_CYCLES_OFFSET = 1;
const LAST_UPDATE_CYCLES_OFFSET = 2;
const LAST_STATE_PUBLISHED_OFFSET = 3;
const PIN_HIGH_CYCLES_OFFSET = 4;

const args = process.argv.slice(2);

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
  for (const mapping of Object.values(pinMappings)) {
    const portName = mapping.port;
    if (!ports[portName]) {
      ports[portName] = new avr8js.AVRIOPort(
        cpu,
        avr8js[`port${portName}Config`],
      );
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
              portStates[idx + PIN_HIGH_CYCLES_OFFSET] +=
                cpu.cycles - portStates[idx + LAST_STATE_CYCLES_OFFSET];
            }
            portStates[idx + LAST_STATE_OFFSET] = state ? 1 : 0;
            portStates[idx + LAST_STATE_CYCLES_OFFSET] = cpu.cycles;
            if (listeningModes[arduinoPin] === "digital") {
              const cpuTime = (cpu.cycles / clockFrequency).toFixed(6);
              portCallback({
                type: "pinState",
                pin: arduinoPin,
                state: state,
                cpuTime: cpuTime,
              });
              portStates[idx + LAST_STATE_PUBLISHED_OFFSET] = state ? 1 : 0;
            }
          }
        }
      }
    });
  };
  for (const portName of board.digitalPorts) {
    handlePort(portName, portCallback);
  }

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
  usart.onByteTransmit = (data) => {
    txQueue.push(data);
    if (serialDebug) {
      portCallback({ type: "serialDebug", direction: "TX", bytes: [data] });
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

  // Hardware peripherals (hardware/): (re)created for every run like the
  // ports above, since they are bound to this run's CPU. With no
  // HARDWARE_COMPONENTS/COMPONENTS_FILE configured this stays empty and
  // simulator behaviour is unchanged.
  if (hardwareManager) {
    hardwareManager.disposeAll();
    hardwareManager = null;
  }
  hardwareManager = new HardwareManager({
    cpu,
    adc,
    ports,
    pinToAvr,
    clockFrequency,
  });
  hardwareManager.configure(parseComponentsConfig());
  hardwareManager.initializeAll();

  let syncStartTime = performance.now();
  let syncStartCycles = cpu.cycles;
  let lastRealtimeCheck = syncStartTime;

  while (!shouldStop) {
    if (!isPaused) {
      if (REALTIME) {
        const now = performance.now();
        if (now - lastRealtimeCheck > 1) {
          // 1ms threshold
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
              cyclesToRun -= cpu.cycles - prevCycles;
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
    await new Promise((resolve) => setTimeout(resolve));

    try {
      while (messageQueue.length > 0) {
        processMessage(messageQueue.shift(), portCallback);
      }
    } catch (e) {
      console.error(e);
    }

    if (hardwareManager) {
      hardwareManager.tick();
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
          portStates[idx + PIN_HIGH_CYCLES_OFFSET] +=
            cpu.cycles - portStates[idx + LAST_STATE_CYCLES_OFFSET];
        }

        const cyclesSinceUpdate =
          cpu.cycles - portStates[idx + LAST_UPDATE_CYCLES_OFFSET];
        if (cyclesSinceUpdate > 0) {
          const state = Math.round(
            (portStates[idx + PIN_HIGH_CYCLES_OFFSET] / cyclesSinceUpdate) *
              255,
          );
          if (
            Math.abs(state - portStates[idx + LAST_STATE_PUBLISHED_OFFSET]) >
            MIN_DIFF_TO_PUBLISH
          ) {
            const cpuTime = (cpu.cycles / clockFrequency).toFixed(6);
            portCallback({
              type: "pinState",
              pin: arduinoPin,
              state: state,
              cpuTime: cpuTime,
            });
            portStates[idx + LAST_STATE_PUBLISHED_OFFSET] = state;
          }
        }

        portStates[idx + LAST_UPDATE_CYCLES_OFFSET] = cpu.cycles;
        portStates[idx + LAST_STATE_CYCLES_OFFSET] = cpu.cycles;
        portStates[idx + PIN_HIGH_CYCLES_OFFSET] = 0;
      }
    }
  }
  if (hardwareManager) {
    hardwareManager.disposeAll();
    hardwareManager = null;
  }
  flushTx();
};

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
  if (!msg || typeof msg !== "object") return;
  // { "type": "pinMode", "pin": "12", "mode": "analog" }
  const mapping = pinToAvr[msg.pin];
  if (msg.type === "pinMode") {
    if (msg.mode === "analog" || msg.mode === "pwm") {
      listeningModes[msg.pin] = "analog";
      activeAnalogListeners.add(msg.pin);
    } else if (msg.mode === "digital") {
      listeningModes[msg.pin] = "digital";
      activeAnalogListeners.delete(msg.pin);
      const cpuTime = (cpu.cycles / clockFrequency).toFixed(6);
      // Immediately publish the current state
      if (mapping && board.digitalPorts.includes(mapping.port)) {
        const state =
          ports[mapping.port].pinState(mapping.pin) === avr8js.PinState.High;
        callbackPinState({
          type: "pinState",
          pin: msg.pin,
          state: state,
          cpuTime: cpuTime,
        });
      }
    } else {
      listeningModes[msg.pin] = undefined;
      activeAnalogListeners.delete(msg.pin);
    }
  } else if (msg.type === "fakePinState" || msg.type === "pinState") {
    if (typeof msg.state === "boolean") {
      // { "type": "pinState", "pin": "12", "state": true }
      if (mapping && board.digitalPorts.includes(mapping.port)) {
        ports[mapping.port].setPin(mapping.pin, msg.state);
      }
    } else if (typeof msg.state === "number") {
      // { "type": "pinState", "pin": "12", "state": 42 }
      if (mapping && board.analogPorts.includes(mapping.port)) {
        adc.channelValues[mapping.pin] = (msg.state * 5) / 1024;
      }
    }
  } else if (msg.type === "control") {
    if (msg.action === "play" || msg.action === "unpause") {
      isPaused = false;
    } else if (msg.action === "pause") {
      isPaused = true;
    } else if (msg.action === "reload") {
      shouldStop = true;
    }
  } else if (msg.type === "serialDebug") {
    serialDebug = msg.state;
  } else if (msg.type === "getComponents") {
    callbackPinState({
      type: "components",
      components: hardwareManager ? hardwareManager.listComponents() : [],
      ...(msg.replyId ? { replyId: msg.replyId, executed: true } : {}),
    });
    return;
  } else if (msg.type === "setComponentProperty") {
    let error = null;
    let executed = false;
    if (!hardwareManager) {
      error = "No hardware components are configured";
    } else {
      try {
        executed =
          hardwareManager.setProperty(msg.id, msg.property, msg.value) !==
          false;
        if (!executed) {
          error = `Component "${msg.id}" does not support property "${msg.property}"`;
        }
      } catch (e) {
        error = e.message;
      }
    }
    if (error) {
      callbackPinState({
        type: "error",
        id: msg.id,
        message: error,
        ...(msg.replyId ? { replyId: msg.replyId, executed: false } : {}),
      });
    } else if (msg.replyId) {
      callbackPinState({ ...msg, executed: true });
    }
    return;
    } else if (msg.type === "listenComponent") {
     // Register a listener for a component's named event (e.g. an
     // led's "on"/"off"/"toggle"); like pinMode it reports the
     // current value right away, then on every occurrence.
    let error = null;
    if (!hardwareManager) {
      error = "No hardware components are configured";
     } else {
      try {
        hardwareManager.onComponentEvent(
          msg.id,
          msg.event || "toggle",
             (id, state) =>
              callbackPinState({ type: "componentState", id, state }),
            );
      } catch (e) {
          error = e.message;
           }
     }
    if (error) {
      callbackPinState({
        type: "error",
        id: msg.id,
        message: error,
             ...(msg.replyId ? { replyId: msg.replyId, executed: false } : {}),
          });
     } else if (msg.replyId) {
      callbackPinState({ ...msg, executed: true });
     }
    return;
    }
  if (msg.replyId) {
    callbackPinState({ ...msg, executed: true });
  }
}

function main() {
  const hexPath = args.length === 0 ? "sketch.ino" : args[0];

  // const callback = (pin, state) => {};
  const wss = new ws.WebSocketServer({
    port: 8080,
    perMessageDeflate: {
      concurrencyLimit: 2, // Limits zlib concurrency for perf.
      threshold: 1024, // Size (in bytes) below which messages should not be compressed if context takeover is disabled.
    },
  });

  const pendingMessages = [];
  let batchTimer = null;

  const flushMessages = () => {
    if (pendingMessages.length > 0) {
      pendingMessages.forEach((msg) => {
        const json = JSON.stringify(msg);
        wss.clients.forEach((client) => {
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
      wss.clients.forEach((client) => {
        if (client.readyState === ws.WebSocket.OPEN) {
          client.send(json);
        }
      });
    }
  };

  wss.on("connection", function connection(ws, req) {
    if (WS_TOKEN) {
      let token = null;
      try {
        token = new URL(req.url, "ws://localhost").searchParams.get("token");
      } catch {
        console.error("WebSocket connection rejected: unparseable request URL");
        ws.terminate();
        return;
      }
      if (token !== WS_TOKEN) {
        console.error("WebSocket connection rejected: invalid token");
        ws.terminate();
        return;
      }
    }
    ws.on("message", function message(data) {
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
        callbackPinState({ type: "firmwareReload" });
      } while (reloadQueued && !shuttingDown);
    } finally {
      reloading = false;
    }
  };

  // WATCH mode: the entrypoint recompiles into the same hex file (atomic
  // rename), so polling its mtime is enough to pick up new firmware.
  if (process.env.WATCH === "true") {
    const watchInterval = Math.max(
      100,
      (Number(process.env.WATCH_INTERVAL) || 1) * 1000,
    );
    fs.watchFile(hexPath, { interval: watchInterval }, (curr, prev) => {
      if (curr.mtimeMs && curr.mtimeMs !== prev.mtimeMs) {
        reload();
      }
    });
  }

  // Graceful shutdown on SIGTERM/SIGINT
  const shutdown = () => {
    if (batchTimer) clearTimeout(batchTimer);
    console.log("Shutting down gracefully...");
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

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

if (require.main === module) {
  main();
}

module.exports = {
  runCode,
  sendMessage,
  resolveEepromSize,
  stop,
};
