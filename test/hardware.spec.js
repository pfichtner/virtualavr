const fs = require("fs");
const os = require("os");
const path = require("path");
const avr8js = require("avr8js");
const {
  HardwareComponent,
  ComponentRegistry,
  createDefaultRegistry,
  HardwareManager,
  diagramToComponents,
  parseComponentsConfig,
} = require("../hardware");

// Minimal AVRIOPort stand-in: records listeners/input drives and lets the
// test simulate AVR output changes on a pin bit.
function createMockPort() {
  return {
    _listeners: [],
    _outputByte: 0,
    _pinStates: new Array(8).fill(avr8js.PinState.Input),
    _inputLevels: new Array(8).fill(false),
    addListener(fn) {
      this._listeners.push(fn);
    },
    removeListener(fn) {
      this._listeners = this._listeners.filter((f) => f !== fn);
    },
    pinState(pin) {
      return this._pinStates[pin];
    },
    setPin(pin, value) {
      this._inputLevels[pin] = !!value;
    },
    driveOutput(pin, high) {
      const oldValue = this._outputByte;
      this._pinStates[pin] = high
        ? avr8js.PinState.High
        : avr8js.PinState.Low;
      if (high) {
        this._outputByte |= 1 << pin;
      } else {
        this._outputByte &= ~(1 << pin);
      }
      for (const fn of this._listeners) {
        fn(this._outputByte, oldValue);
      }
    },
  };
}

function createContext() {
  return {
    cpu: { cycles: 0 },
    adc: { channelValues: [] },
    ports: { B: createMockPort(), D: createMockPort() },
    pinToAvr: {
      "2": { port: "D", pin: 2 },
      "7": { port: "D", pin: 7 },
      "13": { port: "B", pin: 5 },
      A0: { port: "C", pin: 0 },
    },
    clockFrequency: 16e6,
  };
}

describe("ComponentRegistry", () => {
  it("pre-registers led, button and dht22", () => {
    const registry = createDefaultRegistry();
    expect(registry.listTypes()).toEqual(["button", "dht22", "led"]);
    expect(registry.has("led")).toBe(true);
    expect(registry.has("dht22")).toBe(true);
  });

  it("creates instances by type and rejects unknown types", () => {
    const registry = createDefaultRegistry();
    const context = createContext();
    const led = registry.create(
      { type: "led", id: "led1", pin: 13 },
      context,
    );
    expect(led.id).toBe("led1");
    expect(led.type).toBe("led");
    expect(() =>
      registry.create({ type: "nope", id: "x1" }, context),
    ).toThrow(/Unknown component type "nope"/);
    expect(() => registry.create({ id: "x1" }, context)).toThrow(/"type"/);
  });

  it("allows registering additional component types", () => {
    class DummyComponent extends HardwareComponent {
      getState() {
        return { dummy: true };
      }
    }
    const registry = new ComponentRegistry();
    registry.register("dummy", DummyComponent);
    const dummy = registry.create(
      { type: "dummy", id: "d1" },
      createContext(),
    );
    expect(dummy.getState()).toEqual({ dummy: true });
    expect(() => registry.register("dummy", DummyComponent)).toThrow(
      /already registered/,
    );
  });
});

describe("HardwareManager", () => {
  it("validates the configuration before creating components", () => {
    expect(() =>
      new HardwareManager(createContext()).configure("nope"),
    ).toThrow(/must be an array/);
    expect(() =>
      new HardwareManager(createContext()).configure([
        { type: "led", pin: 13 },
      ]),
    ).toThrow(/requires an "id"/);
    expect(() =>
      new HardwareManager(createContext()).configure([
        { type: "led", id: "led1", pin: 13 },
        { type: "led", id: "led1", pin: 13 },
      ]),
    ).toThrow(/Duplicate component id "led1"/);
    const manager = new HardwareManager(createContext());
    expect(() =>
      manager.configure([{ type: "led", id: "led1", pin: 99 }]),
    ).toThrow(/Unknown pin "99"/);
    // A failed configure disposes whatever was created before the error.
    expect(manager.listComponents()).toEqual([]);
  });

  it("rejects unknown component types", () => {
    const manager = new HardwareManager(createContext());
    expect(() =>
      manager.configure([
        { type: "nope", id: "temperature", pin: 2 },
      ]),
    ).toThrow(/Unknown component type "nope"/);
  });

  it("lists components with id, type and state", () => {
    const manager = new HardwareManager(createContext());
    manager.configure([
      { type: "led", id: "led1", pin: 13 },
      { type: "button", id: "button1", pin: 7 },
    ]);
    manager.initializeAll();
    const components = manager.listComponents();
    expect(components).toHaveLength(2);
    expect(components[0]).toMatchObject({
      id: "led1",
      type: "led",
      state: { pin: "13", on: false },
    });
    expect(components[1]).toMatchObject({
      id: "button1",
      type: "button",
      state: { pin: "7", pressed: false },
    });
  });

  it("throws when setting a property of an unknown component", () => {
    const manager = new HardwareManager(createContext());
    manager.configure([{ type: "button", id: "button1", pin: 7 }]);
    expect(() =>
      manager.setProperty("nope", "pressed", true),
    ).toThrow(/Unknown component "nope"/);
  });

  it("disposes components and removes their port listeners", () => {
    const context = createContext();
    const manager = new HardwareManager(context);
    manager.configure([{ type: "led", id: "led1", pin: 13 }]);
    manager.initializeAll();
    expect(context.ports.B._listeners).toHaveLength(1);
    manager.disposeAll();
    expect(context.ports.B._listeners).toHaveLength(0);
    expect(manager.listComponents()).toEqual([]);
  });
});

describe("LedComponent", () => {
  function setupLed(config = {}) {
    const context = createContext();
    const manager = new HardwareManager(context);
    const events = [];
    manager.onComponentState((id, state) => events.push({ id, state }));
    manager.configure([{ type: "led", id: "led1", pin: 13, ...config }]);
    manager.initializeAll();
    return { context, manager, events, led: manager.getComponent("led1") };
  }

  it("tracks digital on/off from the AVR output pin", () => {
    const { context, events, led } = setupLed();
    expect(led.getState()).toMatchObject({ on: false, brightness: 0 });

    context.ports.B.driveOutput(5, true);
    expect(led.getState()).toMatchObject({ on: true, brightness: 255 });
    expect(events).toEqual([
      {
        id: "led1",
        state: expect.objectContaining({ on: true, brightness: 255 }),
      },
    ]);

    context.ports.B.driveOutput(5, false);
    expect(led.getState()).toMatchObject({ on: false, brightness: 0 });
    expect(events).toHaveLength(2);
  });
  it("reports the current value to a newly registered event, then on change", () => {
    // Registering an event reports the current state right away (like
    // pinMode publishes the current pin state), so a late subscriber learns
    // a state that never changes afterwards.
    const { context, manager } = setupLed();
    const seen = [];
    manager.onComponentEvent("led1", "toggle", (id, state) =>
      seen.push({ id, state }),
    );
    // LED is off at rest: the registration already reported that.
    expect(seen).toEqual([
      { id: "led1", state: expect.objectContaining({ on: false }) },
    ]);

    context.ports.B.driveOutput(5, true);
    expect(seen).toHaveLength(2);
    expect(seen[1].state).toMatchObject({ on: true });

    context.ports.B.driveOutput(5, false);
    expect(seen).toHaveLength(3);
    expect(seen[2].state).toMatchObject({ on: false });
   });

  it("throws when listening for an unknown component", () => {
    const manager = new HardwareManager(createContext());
    manager.configure([{ type: "led", id: "led1", pin: 13 }]);
    expect(() =>
      manager.onComponentEvent("nope", "on", () => {}),
    ).toThrow(/Unknown component "nope"/);
   });


  it("supports active-low wiring", () => {
    const { context, led } = setupLed({ activeLow: true });
    context.ports.B.driveOutput(5, false);
    expect(led.getState().on).toBe(true);
    context.ports.B.driveOutput(5, true);
    expect(led.getState().on).toBe(false);
  });

  it("estimates PWM brightness from the high-time share", () => {
    const { context, manager, led } = setupLed();
    context.ports.B.driveOutput(5, true);
    context.cpu.cycles = 1000;
    context.ports.B.driveOutput(5, false);
    context.cpu.cycles = 4000;
    manager.tick();
    expect(led.getState().brightness).toBe(64); // 1000/4000 * 255
  });

  it("requires a pin", () => {
    const manager = new HardwareManager(createContext());
    expect(() =>
      manager.configure([{ type: "led", id: "led1" }]),
    ).toThrow(/requires a "pin"/);
  });
});

describe("ButtonComponent", () => {
  function setupButton(config = {}) {
    const context = createContext();
    const manager = new HardwareManager(context);
    const events = [];
    manager.onComponentState((id, state) => events.push({ id, state }));
    manager.configure([{ type: "button", id: "button1", pin: 7, ...config }]);
    manager.initializeAll();
    return { context, manager, events, button: manager.getComponent("button1") };
  }

  it("rests high with INPUT_PULLUP-style wiring and pulls low when pressed", () => {
    const { context, button } = setupButton();
    // Pin 7 is port D bit 7; released active-low button drives the line high.
    expect(context.ports.D._inputLevels[7]).toBe(true);
    expect(button.getState()).toMatchObject({ pressed: false, level: true });
  });

  it("can be pressed and released externally", () => {
    const { context, events, manager, button } = setupButton();
    expect(manager.setProperty("button1", "pressed", true)).toBe(true);
    expect(context.ports.D._inputLevels[7]).toBe(false);
    expect(button.getState()).toMatchObject({ pressed: true, level: false });
    expect(events).toEqual([
      { id: "button1", state: expect.objectContaining({ pressed: true }) },
    ]);

    expect(manager.setProperty("button1", "pressed", false)).toBe(true);
    expect(context.ports.D._inputLevels[7]).toBe(true);
    expect(button.getState().pressed).toBe(false);
  });

  it("supports active-high wiring", () => {
    const { context, manager } = setupButton({ activeLow: false });
    expect(context.ports.D._inputLevels[7]).toBe(false);
    manager.setProperty("button1", "pressed", true);
    expect(context.ports.D._inputLevels[7]).toBe(true);
  });

  it("rejects unknown properties and resets to the configured state", () => {
    const { manager, button } = setupButton({ pressed: true });
    expect(button.setProperty("brightness", 1)).toBe(false);
    expect(button.getState().pressed).toBe(true);
    manager.setProperty("button1", "pressed", false);
    button.reset();
    expect(button.getState().pressed).toBe(true);
  });
});

describe("parseComponentsConfig", () => {
  it("returns no components when unset", () => {
    expect(parseComponentsConfig({})).toEqual([]);
  });

  it("parses an inline JSON array and the issue's object shape", () => {
    expect(
      parseComponentsConfig({
        HARDWARE_COMPONENTS: '[{"type":"led","id":"led1","pin":13}]',
      }),
    ).toEqual([{ type: "led", id: "led1", pin: 13 }]);
    expect(
      parseComponentsConfig({
        HARDWARE_COMPONENTS: '{"components":[{"type":"led","id":"led1","pin":13}]}',
      }),
    ).toEqual([{ type: "led", id: "led1", pin: 13 }]);
  });

  it("reads the configuration from COMPONENTS_FILE", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "virtualavr-hw-"));
    const file = path.join(dir, "components.json");
    fs.writeFileSync(file, '[{"type":"button","id":"b1","pin":2}]');
    try {
      expect(parseComponentsConfig({ COMPONENTS_FILE: file })).toEqual([
        { type: "button", id: "b1", pin: 2 },
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects malformed configuration with a meaningful error", () => {
    expect(() =>
      parseComponentsConfig({ HARDWARE_COMPONENTS: "not json" }),
    ).toThrow(/Invalid components configuration in HARDWARE_COMPONENTS/);
    expect(() =>
      parseComponentsConfig({ HARDWARE_COMPONENTS: '{"board":"uno"}' }),
    ).toThrow(/must be a JSON array/);
  });
});

describe("diagramToComponents", () => {
  // Trimmed copy of test-artifacts/wokwi-zip/project.zip's diagram.json
  const diagram = {
    parts: [
      { type: "wokwi-arduino-uno", id: "uno" },
      { type: "wokwi-potentiometer", id: "pot1" },
      { type: "wokwi-led", id: "led1", attrs: { color: "red" } },
      { type: "wokwi-led", id: "led2", attrs: { color: "yellow" } },
      { type: "wokwi-led", id: "led3", attrs: { color: "green" } },
    ],
    connections: [
      ["uno:A0", "pot1:SIG"],
      ["uno:10", "led3:A"],
      ["uno:11", "led2:A"],
      // Wokwi may emit the Uno side second; both orders must work.
      ["led1:A", "uno:12"],
    ],
  };

  it("maps wokwi-led parts to led components on their Uno pins", () => {
    expect(diagramToComponents(diagram)).toEqual([
      { type: "led", id: "led1", pin: "12" },
      { type: "led", id: "led2", pin: "11" },
      { type: "led", id: "led3", pin: "10" },
    ]);
  });

  it("ignores parts that have no component implementation yet", () => {
    expect(
      diagramToComponents({ parts: [{ type: "wokwi-resistor", id: "r1" }], connections: [] }),
    ).toEqual([]);
  });

  it("rejects malformed diagrams instead of guessing", () => {
    expect(() => diagramToComponents(null)).toThrow(/"parts" and "connections"/);
    expect(() => diagramToComponents({ parts: [] })).toThrow(/"parts" and "connections"/);
    expect(() =>
      diagramToComponents({
        parts: [{ type: "wokwi-led", attrs: {} }],
        connections: [],
      }),
    ).toThrow(/without an "id"/);
    expect(() =>
      diagramToComponents({
        parts: [{ type: "wokwi-led", id: "led9" }],
        connections: [["uno:5V", "j2:J"]],
      }),
    ).toThrow(/No connection from the Arduino Uno to LED "led9"/);
  });
});

describe("real avr8js ports", () => {
  function createRealContext() {
    const cpu = new avr8js.CPU(new Uint16Array(16));
    const ports = { B: new avr8js.AVRIOPort(cpu, avr8js.portBConfig) };
    return {
      cpu,
      adc: null,
      ports,
      pinToAvr: { "13": { port: "B", pin: 5 } },
      clockFrequency: 16e6,
    };
  }

  it("drives an LED from a real AVRIOPort output", () => {
    const context = createRealContext();
    const manager = new HardwareManager(context);
    manager.configure([{ type: "led", id: "led1", pin: 13 }]);
    manager.initializeAll();
    const led = manager.getComponent("led1");
    expect(led.getState().on).toBe(false);

    const port = context.ports.B;
    context.cpu.data[avr8js.portBConfig.DDR] = 1 << 5;
    context.cpu.data[avr8js.portBConfig.PORT] = 1 << 5;
    port.writeGpio(1 << 5, 1 << 5);
    expect(led.getState()).toMatchObject({ on: true, state: "high" });
    manager.disposeAll();
  });

  it("drives a button input readable in the PIN register", () => {
    const context = createRealContext();
    const manager = new HardwareManager(context);
    manager.configure([{ type: "button", id: "button1", pin: 13 }]);
    manager.initializeAll();
    const pinRegister = avr8js.portBConfig.PIN;
    // Released active-low button: pull-up level high.
    expect(context.cpu.data[pinRegister] & (1 << 5)).not.toBe(0);
    manager.setProperty("button1", "pressed", true);
    expect(context.cpu.data[pinRegister] & (1 << 5)).toBe(0);
    manager.disposeAll();
  });
});
describe("Dht22Component", () => {
  function createRealContext() {
    const cpu = new avr8js.CPU(new Uint16Array(16));
    const ports = { B: new avr8js.AVRIOPort(cpu, avr8js.portBConfig) };
    return {
      cpu,
      adc: null,
      ports,
      pinToAvr: { "13": { port: "B", pin: 5 } },
      clockFrequency: 16e6,
     };
    }

    // Drives the host start (pull low, release) and decodes the 40-bit reply.
  function readDht22(temperature, humidity) {
    const context = createRealContext();
    const manager = new HardwareManager(context);
    manager.configure([
          { type: "dht22", id: "temp", pin: 13, temperature, humidity },
         ]);
    manager.initializeAll();
    const cpu = context.cpu;
    const { DDR, PIN } = avr8js.portBConfig;
    const bit = 1 << 5;
         // Host start: drive the data line low, then release it to input.
    cpu.writeData(DDR, bit);
    cpu.writeData(DDR, 0);
    const base = cpu.cycles;
         // Decode 40 bits MSB-first, sampling the wire mid-high of each bit.
    let low = 190;
    const bytes = [];
    for (let b = 0; b < 5; b++) {
      let value = 0;
      for (let k = 0; k < 8; k++) {
        cpu.cycles = base + Math.round(16 * (low + 80));
        while (cpu.nextClockEvent && cpu.nextClockEvent.cycles <= cpu.cycles) {
          cpu.tick();
           }
        const high = (cpu.data[PIN] & bit) !== 0;
        value = (value << 1) | (high ? 1 : 0);
        low += 50 + (high ? 70 : 26);
         }
      bytes.push(value);
       }
    manager.disposeAll();
    const temp16 = (bytes[2] << 8) | bytes[3];
    // DHT22 temperature: sign-magnitude in tenths (bit 15 = sign).
    const tempValue = ((temp16 & 0x7fff) / 10) * (temp16 & 0x8000 ? -1 : 1);
    const humidityValue = ((bytes[0] << 8) | bytes[1]) / 10;
    const checksum = (bytes[0] + bytes[1] + bytes[2] + bytes[3]) & 0xff;
    return {
        temperature: tempValue,
        humidity: humidityValue,
        bytes,
        checksumOk: checksum === bytes[4],
       };
     }

  it("decodes a 40-bit DHT22 response into temperature and humidity", () => {
    const result = readDht22(23.5, 65);
    expect(result.checksumOk).toBe(true);
    expect(result.temperature).toBeCloseTo(23.5, 5);
    expect(result.humidity).toBeCloseTo(65, 5);
    expect(result.bytes).toHaveLength(5);
     });

  it("decodes a negative temperature (sign-magnitude)", () => {
    const result = readDht22(-5.5, 40);
    expect(result.checksumOk).toBe(true);
    expect(result.temperature).toBeCloseTo(-5.5, 5);
    expect(result.humidity).toBeCloseTo(40, 5);
     });

  it("reports a runtime temperature change on the next read", () => {
    const context = createRealContext();
    const manager = new HardwareManager(context);
    manager.configure([
          { type: "dht22", id: "temp", pin: 13, temperature: 23.5, humidity: 65 },
         ]);
    manager.initializeAll();
    expect(manager.getComponent("temp").getState()).toMatchObject({
       temperature: 23.5, humidity: 65,
        });
    expect(manager.setProperty("temp", "temperature", 30)).toBe(true);
    expect(manager.getComponent("temp").getState().temperature).toBe(30);
    manager.disposeAll();
     });

  it("produces a deterministic response for the same configuration", () => {
    expect(readDht22(23.5, 65)).toEqual(readDht22(23.5, 65));
     });
});
