"use strict";

const { LedComponent } = require("./led");
const { ButtonComponent } = require("./button");
const { Dht22Component } = require("./dht22");

// Maps component type names to their implementations, so new peripherals
// can be added without touching the core simulator or the manager.
class ComponentRegistry {
  constructor() {
    this._types = new Map();
  }

  register(type, ComponentClass) {
    if (typeof type !== "string" || !type) {
      throw new Error("Component type must be a non-empty string");
    }
    if (typeof ComponentClass !== "function") {
      throw new Error(`Component class for type "${type}" must be a class`);
    }
    if (this._types.has(type)) {
      throw new Error(`Component type "${type}" is already registered`);
    }
    this._types.set(type, ComponentClass);
  }

  has(type) {
    return this._types.has(type);
  }

  get(type) {
    const ComponentClass = this._types.get(type);
    if (!ComponentClass) {
      const known = this.listTypes();
      throw new Error(
        `Unknown component type "${type}". Registered types: ${
          known.length > 0 ? known.join(", ") : "(none)"
        }`,
      );
    }
    return ComponentClass;
  }

  create(config, context) {
    if (!config || typeof config !== "object" || !config.type) {
      throw new Error(
        'Hardware component configuration requires a "type"',
      );
    }
    const ComponentClass = this.get(config.type);
    return new ComponentClass(config, context);
  }

  listTypes() {
    return Array.from(this._types.keys()).sort();
  }
}

// A fresh registry with the Phase 1 components pre-registered. Callers can
// register additional types on it before handing it to a HardwareManager.
function createDefaultRegistry() {
  const registry = new ComponentRegistry();
  registry.register("led", LedComponent);
  registry.register("button", ButtonComponent);
  registry.register("dht22", Dht22Component);
  return registry;
}

module.exports = { ComponentRegistry, createDefaultRegistry };
