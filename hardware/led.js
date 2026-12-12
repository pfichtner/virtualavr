"use strict";

const avr8js = require("avr8js");
const { HardwareComponent } = require("./component");

// LED wired to an AVR output pin. Observes pin changes through the port
// listener and estimates PWM brightness (0-255) from the high-time share
// accumulated between manager ticks (cpu.cycles based, no wall clock).
class LedComponent extends HardwareComponent {
  constructor(config, context) {
    super(config, context);
    this.pin = this._requirePin(config);
    this.activeLow = config.activeLow === true;
    this._resolvePin(this.pin);
    this._on = false;
    this._pinState = avr8js.PinState.Input;
    this._brightness = 0;
    this._highCycles = 0;
    this._totalCycles = 0;
    this._lastCycles = null;
    this._listener = null;
  }

  initialize() {
    const { port } = this._portFor(this.pin);
    // Refresh on every port event, not only on value-bit changes: a
    // pinMode(OUTPUT) call changes DDR without changing the value byte,
    // and pinState() (Input -> Low/High) is what decides on/off.
    this._listener = () => {
      this._accumulate();
      this._refresh(true);
    };
    port.addListener(this._listener);
    if (this.context.cpu) {
      this._lastCycles = this.context.cpu.cycles;
    }
    this._refresh(false);
  }

  _isOn(pinState) {
    return this.activeLow
      ? pinState === avr8js.PinState.Low
      : pinState === avr8js.PinState.High;
  }

  _accumulate() {
    const now = this.context.cpu ? this.context.cpu.cycles : 0;
    if (this._lastCycles !== null && now > this._lastCycles) {
      const elapsed = now - this._lastCycles;
      this._totalCycles += elapsed;
      if (this._on) {
        this._highCycles += elapsed;
      }
    }
    this._lastCycles = now;
  }

  _refresh(notify) {
    const pinState = this._readPinState(this.pin);
    this._pinState = pinState;
    const on = this._isOn(pinState);
    if (on !== this._on) {
      this._on = on;
      if (this._totalCycles === 0) {
        // No PWM averaging window yet: report the plain digital level.
        this._brightness = on ? 255 : 0;
      }
      if (notify) {
        this._notifyStateChanged();
        this._emitEvent("toggle", this.getState());
        this._emitEvent(on ? "on" : "off", this.getState());
      }
    }
  }

  tick() {
    this._accumulate();
    let brightness;
    if (this._totalCycles > 0) {
      brightness = Math.round(
        (this._highCycles / this._totalCycles) * 255,
      );
    } else {
      brightness = this._on ? 255 : 0;
    }
    this._highCycles = 0;
    this._totalCycles = 0;
    if (brightness !== this._brightness) {
      this._brightness = brightness;
      this._notifyStateChanged();
    }
  }

  reset() {
    this._highCycles = 0;
    this._totalCycles = 0;
    if (this.context.cpu) {
      this._lastCycles = this.context.cpu.cycles;
    }
    this._refresh(false);
    this._brightness = this._on ? 255 : 0;
  }

  getState() {
    return {
      pin: this.pin,
      on: this._on,
      brightness: this._brightness,
      state: pinStateName(this._pinState),
    };
  }

   // An LED advertises "on", "off" and "toggle" events. Registration
   // reports the current on/off state right away (like pinMode for pins) so a
   // late subscriber learns a state it would otherwise miss.
  currentEventValue(event) {
    switch (event) {
      case "on":
        return this._on ? this.getState() : undefined;
      case "off":
        return this._on ? undefined : this.getState();
      case "toggle":
        return this.getState();
      default:
        return undefined;
   }
  }

  dispose() {
    if (this._listener) {
      const { port } = this._portFor(this.pin);
      port.removeListener(this._listener);
      this._listener = null;
    }
  }
}

function pinStateName(pinState) {
  switch (pinState) {
    case avr8js.PinState.High:
      return "high";
    case avr8js.PinState.Low:
      return "low";
    case avr8js.PinState.InputPullUp:
      return "input-pullup";
    default:
      return "input";
  }
}

module.exports = { LedComponent };
