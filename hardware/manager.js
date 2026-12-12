"use strict";

const { createDefaultRegistry } = require("./registry");

// Creates hardware components from configuration, connects them to the
// AVR context and manages their lifecycle. Deliberately free of any
// browser/WebSocket dependency: virtualavr.js subscribes to component
// state changes and forwards them to its clients.
class HardwareManager {
  constructor(context, registry) {
    if (!context || !context.ports || !context.pinToAvr) {
      throw new Error(
        "HardwareManager requires a context with ports and pinToAvr",
      );
    }
    this.context = context;
    this.registry = registry || createDefaultRegistry();
    this._components = new Map();
    this._stateListeners = [];
  }

  onComponentState(listener) {
    this._stateListeners.push(listener);
  }

    // Register a listener for a named component event (e.g. an led's "on",
    // "off" or "toggle"). The listener is invoked with the current value
    // right away (like pinMode publishes the current pin state), then on
    // every occurrence.
  onComponentEvent(id, event, listener) {
    const component = this._components.get(id);
    if (!component) {
      throw new Error(`Unknown component "${id}"`);
     }
    return component.on(event, listener);
   }

  configure(configs) {
    if (configs === undefined || configs === null) {
      return;
    }
    if (!Array.isArray(configs)) {
      throw new Error(
        "Hardware component configuration must be an array of components",
      );
    }
    for (const config of configs) {
      if (!config || typeof config !== "object") {
        throw new Error(
          "Each hardware component configuration must be an object",
        );
      }
      if (!config.id) {
        throw new Error(
          `Hardware component of type "${config.type}" requires an "id"`,
        );
      }
      if (this._components.has(config.id)) {
        throw new Error(`Duplicate component id "${config.id}"`);
      }
      let component;
      try {
        component = this.registry.create(config, this.context);
      } catch (e) {
        this.disposeAll();
        throw new Error(
          `Invalid component "${config.id}" (${config.type}): ${e.message}`,
        );
      }
      component.onStateChange((id, state) => {
        for (const listener of this._stateListeners) {
          listener(id, state);
        }
      });
      this._components.set(config.id, component);
    }
  }

  initializeAll() {
    for (const component of this._components.values()) {
      component.initialize();
    }
  }

  getComponent(id) {
    return this._components.get(id);
  }

  listComponents() {
    return Array.from(this._components.values()).map((component) => ({
      id: component.id,
      type: component.type,
      state: component.getState(),
    }));
  }

  setProperty(id, name, value) {
    const component = this._components.get(id);
    if (!component) {
      throw new Error(`Unknown component "${id}"`);
    }
    return component.setProperty(name, value);
  }

  tick() {
    for (const component of this._components.values()) {
      component.tick();
    }
  }

  resetAll() {
    for (const component of this._components.values()) {
      component.reset();
    }
  }

  disposeAll() {
    for (const component of this._components.values()) {
      component.dispose();
    }
    this._components.clear();
  }
}

module.exports = { HardwareManager };
