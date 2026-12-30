"use strict";

const { HardwareComponent } = require("./component");

// Push button driving an AVR input pin. With the default activeLow
// configuration the line rests high (e.g. INPUT_PULLUP) and is pulled low
// while pressed, matching the usual Arduino button wiring.
class ButtonComponent extends HardwareComponent {
  constructor(config, context) {
    super(config, context);
    this.pin = this._requirePin(config);
    this.activeLow = config.activeLow !== false;
    this._resolvePin(this.pin);
    this._pressed = config.pressed === true;
  }

  initialize() {
    this._drive();
  }

  _level() {
    return this.activeLow ? !this._pressed : this._pressed;
  }

  _drive() {
    this._drivePin(this.pin, this._level());
  }

  getState() {
    return {
      pin: this.pin,
      pressed: this._pressed,
      level: this._level(),
    };
  }

  setProperty(name, value) {
    if (name !== "pressed") {
      return false;
    }
    const pressed = !!value;
    if (pressed === this._pressed) {
      return true;
    }
    this._pressed = pressed;
    this._drive();
    this._notifyStateChanged();
    return true;
  }

  reset() {
    const pressed = this.config.pressed === true;
    const changed = pressed !== this._pressed;
    this._pressed = pressed;
    this._drive();
    if (changed) {
      this._notifyStateChanged();
    }
  }

  dispose() {
    // Nothing to unsubscribe: the button only drives its pin.
  }
}

module.exports = { ButtonComponent };
