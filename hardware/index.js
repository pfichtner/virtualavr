"use strict";

const fs = require("fs");
const { HardwareComponent } = require("./component");
const { ComponentRegistry, createDefaultRegistry } = require("./registry");
const { HardwareManager } = require("./manager");
const { LedComponent } = require("./led");
const { ButtonComponent } = require("./button");
const { Dht22Component } = require("./dht22");
const { diagramToComponents } = require("./diagram");

// Hardware components are configured either inline as JSON in
// HARDWARE_COMPONENTS or in a JSON file referenced by COMPONENTS_FILE.
// The value may be a plain array of component configs or an object with
// a "components" array (the shape shown in issue #476). Unset means no
// components, which preserves the pre-existing simulator behaviour.
function parseComponentsConfig(env = process.env) {
  if (env.COMPONENTS_FILE) {
    const raw = fs.readFileSync(env.COMPONENTS_FILE, "utf8");
    return parseComponentsJson(raw, `COMPONENTS_FILE ${env.COMPONENTS_FILE}`);
  }
  if (env.HARDWARE_COMPONENTS) {
    return parseComponentsJson(
      env.HARDWARE_COMPONENTS,
      "HARDWARE_COMPONENTS",
    );
  }
  return [];
}

function parseComponentsJson(raw, source) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(
      `Invalid components configuration in ${source}: ${e.message}`,
    );
  }
  const configs = Array.isArray(parsed) ? parsed : parsed && parsed.components;
  if (!Array.isArray(configs)) {
    throw new Error(
      `Components configuration in ${source} must be a JSON array or an object with a "components" array`,
    );
  }
  return configs;
}

module.exports = {
  HardwareComponent,
  ComponentRegistry,
  createDefaultRegistry,
  HardwareManager,
  LedComponent,
  ButtonComponent,
  Dht22Component,
  diagramToComponents,
  parseComponentsConfig,
};
