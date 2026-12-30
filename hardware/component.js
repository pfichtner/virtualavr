"use strict";

// Base class for simulated hardware peripherals (see issue #476, Phase 1).
//
// A component receives the simulator context provided by the hardware
// manager ({ cpu, adc, ports, pinToAvr, clockFrequency }) and talks to the
// AVR only through avr8js APIs:
//   - port.pinState(pin)      read a GPIO pin state (avr8js.PinState)
//   - port.setPin(pin, bool)  drive an input pin (readable in the PIN reg)
//   - port.addListener(fn)    observe AVR output changes on a port
//   - cpu.cycles              current simulation cycle count (for timing)
//   - adc.channelValues[ch]   analog input voltages (future components)
//
// Timing-sensitive protocols (DHT22, ...) must schedule pin transitions
// with cpu.addClockEvent() so they stay in simulated time; they must never
// depend on wall-clock timers or WebSocket round trips. That is Phase 2.
class HardwareComponent {
  constructor(config, context) {
    if (!config || typeof config !== "object") {
      throw new Error("Hardware component configuration must be an object");
    }
    if (!config.id) {
      throw new Error(
        `Hardware component of type "${config.type}" requires an "id"`,
      );
    }
    if (!context || !context.ports || !context.pinToAvr) {
      throw new Error(
        "HardwareComponent requires a context with ports and pinToAvr",
      );
    }
    this.config = config;
    this.id = config.id;
    this.type = config.type;
    this.context = context;
    this._stateListeners = [];
    this._eventListeners = new Map();
  }

  initialize() {}

  reset() {}

  getState() {
    return {};
  }

  // Returns true when the property was accepted, false when unsupported.
  setProperty(name, value) {
    return false;
  }

  // Called by the hardware manager on every simulation loop iteration.
  tick() {}

  dispose() {}

  onStateChange(listener) {
    this._stateListeners.push(listener);
  }

  _notifyStateChanged() {
    const state = this.getState();
    for (const listener of this._stateListeners) {
      listener(this.id, state);
    }
  }

   // Register a listener for a named event (e.g. an LED's "on"/"off"/"toggle").
   // Invoked with the event's current value right away (like pinMode publishes
   // the current pin state), so a late subscriber learns a state it would
   // otherwise miss, then on every occurrence.
  on(event, listener) {
    const listeners = this._eventListeners.get(event);
    if (listeners) {
      listeners.push(listener);
     } else {
      this._eventListeners.set(event, [listener]);
     }
    const current = this.currentEventValue(event);
    if (current !== undefined) {
      listener(this.id, current);
     }
   }

   // Current value for a named event, or undefined when the event reports
   // nothing yet (the base class has none; subclasses override it).
  currentEventValue() {
    return undefined;
   }

   _emitEvent(event, value) {
    const listeners = this._eventListeners.get(event);
    if (listeners) {
      for (const listener of listeners) {
       listener(this.id, value);
      }
     }
   }

  _resolvePin(pinName) {
    const mapping = this.context.pinToAvr[pinName];
    if (!mapping) {
      throw new Error(
        `Unknown pin "${pinName}" for component "${this.id}" (${this.type})`,
      );
    }
    return mapping;
  }

  _portFor(pinName) {
    const mapping = this._resolvePin(pinName);
    const port = this.context.ports[mapping.port];
    if (!port) {
      throw new Error(
        `Port "${mapping.port}" for pin "${pinName}" of component "${this.id}" (${this.type}) is not available on this board`,
      );
    }
    return { port, avrPin: mapping.pin, mapping };
  }

  _readPinState(pinName) {
    const { port, avrPin } = this._portFor(pinName);
    return port.pinState(avrPin);
  }

  _drivePin(pinName, high) {
    const { port, avrPin } = this._portFor(pinName);
    port.setPin(avrPin, !!high);
  }

  _requirePin(config) {
    if (config.pin === undefined || config.pin === null) {
      throw new Error(
        `Component "${this.id}" (${this.type}) requires a "pin"`,
      );
    }
    return String(config.pin);
  }
}

module.exports = { HardwareComponent };
