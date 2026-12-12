"use strict";

const avr8js = require("avr8js");
const { HardwareComponent } = require("./component");

// DHT22 temperature/humidity sensor over a single wire (issue #476, Phase 2).
//
// The sketch (e.g. the Adafruit DHT.h library) drives the data pin itself: it
// pulls the line low for ~1ms, releases it, and the sensor then takes the wire
// and replies on the same pin: 80us low + 80us high acknowledge, followed by 40
// bits (50us low, then 26us for '0' or 70us for '1'), MSB first.
//
// All of that timing lives in simulated time. The component watches the data
// pin for the host's start (a low that is then released) and then drives the
// reply with setPin(), exactly like ButtonComponent drives an input pin, using
// cpu.addClockEvent() so pin transitions stay deterministic and never depend
// on wall-clock timers or WebSocket round trips.
class Dht22Component extends HardwareComponent {
  constructor(config, context) {
    super(config, context);
    this.pin = this._requirePin(config);
    this._resolvePin(this.pin);
    this._temperature =
      config.temperature !== undefined ? Number(config.temperature) : 23.5;
    this._humidity =
      config.humidity !== undefined ? Number(config.humidity) : 65;
    this._cyclesPerUs = (this.context.clockFrequency || 16e6) / 1e6;
    this._listening = false;
    this._lowStartCycles = null;
    this._gen = 0;
    this._listener = null;
  }

  initialize() {
    const { port } = this._portFor(this.pin);
    this._listener = () => this._observe();
    port.addListener(this._listener);
  }

   // Called by the port listener on every host write to the data pin. A low
   // pull that is then released is the host's start signal.
  _observe() {
    if (this._listening) return;
    const { port, avrPin } = this._portFor(this.pin);
    const state = port.pinState(avrPin);
    if (state === avr8js.PinState.Low) {
      if (this._lowStartCycles === null) {
        this._lowStartCycles = this._cycles();
      }
      return;
    }
    // The host released the line after pulling it low: that is the start.
    if (this._lowStartCycles !== null) {
      this._lowStartCycles = null;
      this._beginResponse();
    }
  }

  _cycles() {
    return this.context.cpu ? this.context.cpu.cycles : 0;
  }

   // Drives the whole DHT22 reply on the data pin in simulated time. The host
   // has switched the pin to input, so setPin() is what the sketch reads back.
  _beginResponse() {
    if (!this.context.cpu || typeof this.context.cpu.addClockEvent !== "function") {
      return;
    }
    this._listening = true;
    const gen = ++this._gen;
    const bytes = this._payloadBytes();
    const cpu = this.context.cpu;
    const schedule = (offsetUs, high) => {
      const at = Math.max(1, Math.round(this._cyclesPerUs * offsetUs));
      cpu.addClockEvent(() => {
        if (this._gen !== gen) return; // stale after reset/dispose
        this._drivePin(this.pin, high);
      }, at);
    };
    // Acknowledge: 80us low, 80us high.
    schedule(30, false);
    schedule(110, true);
    // 40 bits, MSB first: 50us low + 26us('0')/70us('1') high.
    let offset = 190;
    for (let i = 0; i < 40; i++) {
      const bit = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
      schedule(offset, false);
      schedule(offset + 50, true);
      offset += 50 + (bit ? 70 : 26);
    }
    schedule(offset, false); // terminate the final high so its edge is measurable
    // Leave the wire high and stop listening when the last bit's high ends.
    cpu.addClockEvent(() => {
      if (this._gen !== gen) return;
      this._listening = false;
    }, Math.max(1, Math.round(this._cyclesPerUs * offset)));
  }

   // 5 bytes: humidity (16-bit, tenths of %), temperature (sign bit +
   // 15-bit magnitude in tenths of °C), checksum (sum of the first four,
   // low byte) — the format the Adafruit DHT library decodes for DHT22.
  _payloadBytes() {
    const humidity = Math.round(this._humidity * 10);
    const temperature = signMagnitudeTenths(this._temperature);
    const bytes = [
      (humidity >> 8) & 0xff,
      humidity & 0xff,
      (temperature >> 8) & 0xff,
      temperature & 0xff,
    ];
    bytes.push((bytes[0] + bytes[1] + bytes[2] + bytes[3]) & 0xff);
    return bytes;
  }

  getState() {
    return {
      pin: this.pin,
      temperature: this._temperature,
      humidity: this._humidity,
    };
  }

  setProperty(name, value) {
    if (name === "temperature") {
      this._temperature = Number(value);
      this._notifyStateChanged();
      return true;
    }
    if (name === "humidity") {
      this._humidity = Number(value);
      this._notifyStateChanged();
      return true;
    }
    return false;
  }

  reset() {
    this._temperature =
      this.config.temperature !== undefined ? Number(this.config.temperature) : 23.5;
    this._humidity =
      this.config.humidity !== undefined ? Number(this.config.humidity) : 65;
    this._gen++; // cancel any in-flight response
    this._listening = false;
    this._lowStartCycles = null;
    this._notifyStateChanged();
  }

  dispose() {
    this._gen++;
    if (this._listener) {
      const { port } = this._portFor(this.pin);
      port.removeListener(this._listener);
      this._listener = null;
    }
  }
}

// DHT22 temperature is transmitted sign-magnitude in tenths of a degree:
// bit 15 is the sign, bits 0-14 the magnitude (e.g. -5.5 -> 0x8000 | 55).
function signMagnitudeTenths(temperature) {
  const magnitude = Math.round(Math.abs(temperature) * 10) & 0x7fff;
  return temperature < 0 ? magnitude | 0x8000 : magnitude;
}

module.exports = { Dht22Component };
