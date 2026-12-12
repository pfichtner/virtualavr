"use strict";

const fs = require("fs");

// Converts a Wokwi diagram.json into hardware component configs.
// Currently only wokwi-led parts wired to an Arduino Uno pin are mapped;
// every other part (potentiometers, resistors, junctions, ...) is ignored
// until its simulation lands in a later phase. An LED that is not wired to
// the Uno, or a led part without an id, is a malformed diagram and throws.
function diagramToComponents(diagram) {
  if (
    !diagram ||
    !Array.isArray(diagram.parts) ||
    !Array.isArray(diagram.connections)
  ) {
    throw new Error(
      'diagram.json must contain "parts" and "connections" arrays',
    );
  }

  const unoPinFor = (partId) => {
    for (const connection of diagram.connections) {
      if (!Array.isArray(connection) || connection.length < 2) {
        continue;
      }
      const [a, b] = connection;
      if (typeof a !== "string" || typeof b !== "string") {
        continue;
      }
      // Connections are ["uno:<pin>", "<part>:<pin>", ...] in either order.
      if (a.startsWith("uno:") && b.startsWith(partId + ":")) {
        return a.slice("uno:".length);
      }
      if (b.startsWith("uno:") && a.startsWith(partId + ":")) {
        return b.slice("uno:".length);
      }
    }
    return null;
  };

  const components = [];
  for (const part of diagram.parts) {
    if (!part || part.type !== "wokwi-led") {
      continue;
    }
    if (!part.id) {
      throw new Error('wokwi-led part without an "id" in diagram.json');
    }
    const pin = unoPinFor(part.id);
    if (!pin) {
      throw new Error(
        `No connection from the Arduino Uno to LED "${part.id}" in diagram.json`,
      );
    }
    components.push({ type: "led", id: part.id, pin });
  }
  return components;
}

// CLI: reads diagram.json from stdin, writes the component configs as JSON
// to stdout. The entrypoint pipes the diagram through this and exports the
// result as HARDWARE_COMPONENTS, so no intermediate file is needed.
if (require.main === module) {
  try {
    const diagram = JSON.parse(fs.readFileSync(0, "utf8"));
    process.stdout.write(JSON.stringify(diagramToComponents(diagram)));
  } catch (e) {
    console.error(`Invalid diagram.json: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { diagramToComponents };
