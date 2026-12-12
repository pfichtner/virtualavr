[![Publish Docker image](https://github.com/pfichtner/virtualavr/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/pfichtner/virtualavr/actions/workflows/docker-publish.yml)
[![Docker Image CI](https://github.com/pfichtner/virtualavr/actions/workflows/docker-image.yml/badge.svg)](https://github.com/pfichtner/virtualavr/actions/workflows/docker-image.yml)
[![Docker Image Size](https://img.shields.io/docker/image-size/pfichtner/virtualavr)](https://hub.docker.com/r/pfichtner/virtualavr/)
[![Docker Image Version](https://img.shields.io/docker/v/pfichtner/virtualavr)](https://hub.docker.com/r/pfichtner/virtualavr/)
[![Docker Pulls](https://img.shields.io/docker/pulls/pfichtner/virtualavr.svg?maxAge=604800)](https://hub.docker.com/r/pfichtner/virtualavr/)

### virtualavr

An AVR/Arduino Simulator based on [avr8js](https://github.com/wokwi/avr8js) to enable automated tests.
- You want to test your microcontroller program on an integration level without flashing a real microprocessor every time? 
- You want to test some code that interacts with a microprocessor but you want to test without having real hardware connected and flashed (e.g. on a ci server)?

This is where virtualavr comes into play

virtualavr comes as a Docker image that provides a virtual AVR including a virtual serial device which you can connect to just like to real hardware. 


Start the container (will load the included blink sketch)
```docker run -v /dev:/dev -d pfichtner/virtualavr```

Connect to virtual serial device
```minicom -D /dev/virtualavr0```

Full example, you can pass the devicename as well the code that gets compiled and the executed on the virtual AVR
```docker run -p8080:8080 -e VIRTUALDEVICE=/dev/ttyUSB0 -e FILENAME=myArduinoSketch.ino -v /dev:/dev -v /path/of/the/sketch:/sketch -d pfichtner/virtualavr```

Environment variables supported
- VIRTUALDEVICE the full path of the virtual device that socat creates (defaults to /dev/virtualavr0)
- DEVICEUSER user the VIRTUALDEVICE belongs to (default root)
- DEVICEGROUP group the VIRTUALDEVICE belongs to (default dialout)
- DEVICEMODE file mode of the VIRTUALDEVICE (default 660)
- OVERWRITE_VIRTUALDEVICE set to something not empty if and already existing device (e.g. /dev/ttyUSB0) should be overwritten/replaced). If the device gets overwritten it does not get restored by the container! So this should be used if you created the device/file for the purpose of providing it for the use with a virtualavr instance)
- FILENAME the name of the ino/hex/zip file (defaults to sketch.ino). Zipfile content is wokwi structure (sketch.ino, libraries.txt). If the filename ends with '.hex' it gets passed to virtualavr directly
- BAUDRATE baudrate to use (defaults to 9600). Hint: If haven't seen problems when baudrate differs from the really used one
- VERBOSITY verbosity args for socat e.g. "-d -d -v" see man socat for more infos. That way you can see what is "copied" by socat from serial line to avr8js/node and vice versa
- PAUSE_ON_START virtualavr will start in pause mode. See commands for pausing/unpausing
- REALTIME if set to "true", synchronizes the emulation with the wall-clock time (16MHz). Reduces host CPU usage significantly (default "false")
- INSTRUCTION_CHUNK_SIZE number of instructions to execute per event-loop chunk (default 500000)
- PUBLISH_MILLIS analog values gets published each millis on change (default 250)
- BATCH_MILLIS outgoing WebSocket messages are collected for this many milliseconds before being flushed. Maintains compatibility by sending individual messages (default 0, which means no batching)
- MIN_DIFF_TO_PUBLISH only publish analog values if they differ more than this value (default 0)
- BUILD_FQBN Fully Qualified Board Name to use for compile (default "arduino:avr:uno")
- BUILD_EXTRA_FLAGS to set/overwrite defines, e.g. '-DSLEEP_MILLIS=100 -DMESSAGE_TEXT="Hello World"'
- EEPROM_FILE path to a file where the EEPROM content is stored. If set, EEPROM data persists across restarts; otherwise it is volatile memory
- EEPROM_SIZE optional; size of EEPROM in bytes. If unset, determined by the board (BUILD_FQBN) — e.g. ATmega328P → 1024, ATmega2560 → 4096 — and falls back to 1024 for unknown boards
- HARDWARE_COMPONENTS JSON array of simulated hardware components, see [Hardware components](#hardware-components)
- COMPONENTS_FILE path to a JSON file with hardware components; takes precedence over HARDWARE_COMPONENTS
- ENABLE_UNSAFE_INSTALL if set to "true", allows installing libraries from Git URLs or ZIP files, which are considered unsafe because they bypass the library manager's verification, see https://arduino.github.io/arduino-cli/1.3/configuration/#configuration-keys
- SERIAL_TCP_LISTEN — Listen on a TCP port for a serial client instead of creating a PTY (no host-side socat needed), see [SERIAL_TCP_LISTEN](#serial_tcp_listen--tcp-serial-listen-mode)
- WS_TOKEN if set, WebSocket clients must pass the matching token as the `token` query parameter; if unset, no authentication is required
- WATCH if set to "true", monitors the sketch file(s) in `/sketch` for changes and automatically recompiles/reloads the firmware (default "false"). The reload happens in place: the simulator process, the serial device and all WebSocket connections (including their pin subscriptions) stay untouched — clients do not observe a disconnect — and the pause state (`PAUSE_ON_START` / `control` pause) is kept across a reload; only `cpuTime` restarts
- WATCH_INTERVAL polling interval in seconds for file change detection (default 1); after a recompile the running simulator picks up the new hex file within this interval. `cpuTime` restarts at 0 with each reload while clients keep their received pin history

The environment variables supported by an image are listed in the file `/usr/local/share/virtualavr/supported-env` (one name per line, `#` starts a comment). Tooling such as the Java testcontainers module may read this file to validate that a requested feature is supported before relying on it.

# Screencast of usage
The screencast is not uptodate!!!
- The prefered way of setting pin states is no more "fakePinState" but "pinState"
- You now have to enable the reporting of pin states by sending a websocket message ```{ "type": "pinMode", "pin": "13", "mode": "digital" }```
<a href="http://pfichtner.github.io/assets/virtualavr-asciinema/"><img src="https://pfichtner.github.io/assets/virtualavr-asciinema/asciinema-poster.png" /></a>

# Websocket messages
## Sent by virtualavr
- Changes when listening for digital pin state changes ```{ 'type': 'pinState', 'pin': '13', 'state': true }```
- Changes when listening for analog pin state changes ```{ 'type': 'pinState', 'pin': 'A0', 'state': 42 }```
- When data is received via serial line and serial debug is enabled ```{ 'type': 'serialDebug', 'direction': 'RX', 'bytes': (bytes received) }```
- When data is send via serial line and serial debug is enabled ```{ 'type': 'serialDebug', 'direction': 'TX', 'bytes': (bytes send) }```
- Component state changes, broadcast only for components that registered a listener with `listenComponent` ```{ 'type': 'componentState', 'id': 'led1', 'state': { 'pin': '13', 'on': true, 'brightness': 255 } }```
- Reply to a getComponents request ```{ 'type': 'components', 'components': [ { 'id': 'led1', 'type': 'led', 'state': { ... } } ] }```
- All messages have a "cpuTime" attribute that contains the seconds (floating point number) the microcontroller cpu is running. 
- Messages to virtualavr which include a "replyId" are replied by virtualavr after they have been processed. The reply message  is the original message send to virtualavr complemented by an "executed" attribute that is "true". So clients know when their async message has been processed, e.g. when a pin state/value was changed actually. 

## Accepted by virtualavr
- Set the mode for which pin what messages should be send: ```{ "type": "pinMode", "pin": "12", "mode": "analog" }``` (supported modes: analog (or alternative pwm), digital, any other value means off)
- Set a pin to the passed state/value ```{ "type": "pinState", "pin": "12", "state": true }```
- Set a (PWM) pin to the passed state/value ```{ "type": "pinState", "pin": "12", "state": 42 }```
- Pause or unpause virtualavr ```{ "type": "control", "action": "pause|unpause" }```
- Enable/disable serial debug ```{ "type": "serialDebug", "state": true|false }```
- List the configured hardware components and their current state ```{ "type": "getComponents" }``` (see [Hardware components](#hardware-components))
- Change a hardware component property, e.g. press a button ```{ "type": "setComponentProperty", "id": "button1", "property": "pressed", "value": true }```
- Register a listener for a hardware component's named event (e.g. an led's `on`/`off`/`toggle`) ```{ "type": "listenComponent", "id": "led1", "event": "on" }``` — reports the current value right away, then on every occurrence (like `pinMode` publishes the current pin state; default event is `toggle`)
- Any message that has an "replyId" gets replied by virtualavr (see [Sent by virtualavr](#sent-by-virtualavr))

# Hardware components
Experimental, part of issue #476 (framework, LED, button, and DHT22; LCD1602 and others follow). Simulated peripherals are connected to the AVR pins and can be inspected and driven through the WebSocket API, without any graphical frontend. When no components are configured, simulator behaviour is unchanged.

Configure components as JSON, either inline in `HARDWARE_COMPONENTS` or in a file referenced by `COMPONENTS_FILE` (a plain array or an object with a `components` array):
```
docker run -e HARDWARE_COMPONENTS='[{"type":"led","id":"led1","pin":13},{"type":"button","id":"button1","pin":7,"activeLow":true}]' ...
```
Invalid configurations (unknown type, unknown pin, duplicate id, missing pin) fail simulator startup with an error naming the offending component.

Wokwi circuits: if the sketch is a Wokwi export (a `.zip` containing `diagram.json`) or a `diagram.json` sits next to the sketch file, the entrypoint derives the components from the diagram automatically (currently `wokwi-led` parts wired to Uno pins become `led` components) — no `HARDWARE_COMPONENTS` needed. A diagram always takes precedence over `HARDWARE_COMPONENTS`/`COMPONENTS_FILE`, and an invalid diagram fails container startup.

Supported component types:
- `led`: `{ "type": "led", "id": "led1", "pin": 13, "activeLow": false }` — reports `on` and PWM `brightness` (0-255) in its state and advertises `on`/`off`/`toggle` events (broadcast as `componentState` once a listener is registered).
- `button`: `{ "type": "button", "id": "button1", "pin": 7, "activeLow": true }` — `activeLow` defaults to `true` (line rests high, e.g. `INPUT_PULLUP`, and is pulled low while pressed); press/release it with `setComponentProperty` (`pressed`).
- `dht22`: `{ "type": "dht22", "id": "temperature", "pin": 2, "temperature": 23.5, "humidity": 65 }` — a single-wire temperature/humidity sensor that a sketch reads through the Adafruit `DHT.h` library. The component drives the 40-bit reply on the data pin in simulated time, so the values are deterministic and independent of any graphical frontend; they appear in the state as `temperature` and `humidity` and can be changed at runtime with `setComponentProperty` (`temperature`, `humidity`).

Component state can be queried with `{ "type": "getComponents" }` (replied as `{ "type": "components", "components": [...] }`) and pushed on change as `{ "type": "componentState", "id": ..., "state": ... }` — but only after a listener is registered with `listenComponent` (which also reports the current value right away, like `pinMode`, so a late subscriber does not miss a state that never changes afterwards). Requesting an unknown component or event is answered with `{ "type": "error", "message": ... }`.

# Serial connection modes
virtualavr can expose the simulated serial port in two ways:

| Mode | Enable via | Direction | Host prerequisites | Typical use |
|------|------------|-----------|--------------------|-------------|
| PTY (default) | — | container creates a PTY, host opens it | ```-v /dev:/dev``` bind mount | Linux hosts, classic serial clients (minicom, pyserial) |
| TCP listen ([details](#serial_tcp_listen--tcp-serial-listen-mode)) | ```SERIAL_TCP_LISTEN=port``` | container listens, serial client connects in | none — just publish the port (```-p```) | Firmata drivers / any TCP serial client, all OSes |

## SERIAL_TCP_LISTEN — TCP Serial Listen Mode
```SERIAL_TCP_LISTEN``` makes the container listen on a TCP port instead of creating a PTY inside the container. Clients connect to the published port and speak the serial protocol directly over the TCP socket — no PTY is involved anywhere (not in the container, not on the host), so no host-side socat is needed and it works on every OS Docker supports (including macOS/Windows where host PTYs are problematic).

```
docker run -e SERIAL_TCP_LISTEN=3030 -e FILENAME=myArduinoSketch.ino -p 3030:3030 -p 8080:8080 -v /path/of/the/sketch:/sketch -d pfichtner/virtualavr
```
A client can now connect to port 3030 (e.g. a Firmata driver using a TCP transport) and exchange serial data with the simulated AVR, while the WebSocket on port 8080 is used for pin control as usual.

Notes
- A single client at a time is supported (no socat ```fork```): the one connecting client talks to the one simulated AVR. When the client disconnects, socat exits and the entrypoint starts listening again after about a second, so the container survives reconnects (the simulator restarts when the next client connects).
- The WebSocket port (8080) still needs to be published separately (```-p 8080:8080```) if pin control from the host is wanted. The node/WebSocket server starts only when the first TCP serial client connects (no ```fork```), so the built-in Docker HEALTHCHECK is skipped in this mode (it would report unhealthy until a client connects).

**Migrating from the removed ```SERIAL_TCP``` mode**: run the container with ```SERIAL_TCP_LISTEN=<port>``` and publish the port. If your tool needs a real serial device file, bridge it on the host with
```
socat pty,raw,echo=0,link=/dev/virtualavr tcp:localhost:<port>
```
and point your tool at ```/dev/virtualavr```.

The testcontainers module for virtualavr requires an image that supports ```SERIAL_TCP_LISTEN```, so module and image have to be upgraded together. The module checks this and fails with ```Image '...' does not support the requested feature(s): SERIAL_TCP_LISTEN``` when the image is too old.

# Testing your sketch within your prefered programming language
Because virtualavr offers a websocket server to interact with you can write your tests with any language that supports websocket communication (there shouldn't be many language without). 
So here's an example of a Java (JUnit5) Test using a dedicated testcontainers module for virtualavr is available on Maven Central.

[![Maven Central](https://img.shields.io/maven-central/v/io.github.pfichtner/testcontainers-virtualavr.svg)](https://search.maven.org/artifact/io.github.pfichtner/testcontainers-virtualavr)

This allows you to write Java integration tests that automatically start a virtual AVR simulator inside a Testcontainers-managed Docker container.
The library provides:
- a VirtualAvrContainer Testcontainers module
- a typed VirtualAvrConnection API for interacting with the simulator
- convenience helpers for pin states, reporting modes, and timing
- automatic WebSocket reconnection (restoring pin subscriptions) if the simulator process goes away (crash recovery; note that WATCH reloads do not drop the connection, they happen in place)
- feature validation: feature setters (e.g. `withEepromFile`, `withWatch`) verify that the used image actually supports the required environment variable by reading the image's capability file (`/usr/local/share/virtualavr/supported-env`). A feature the image is known to not support fails fast; if the image does not report its supported env vars (e.g. an image predating the capability file) this fails fast as well by default — use `withStrictFeatureCheck(false)` to only log a warning in that case

```
<dependency>
    <groupId>io.github.pfichtner</groupId>
    <artifactId>testcontainers-virtualavr</artifactId>
    <version>0.0.4</version>
</dependency>
```

```java
private static final String INTERNAL_LED = "13";

@Container
VirtualAvrContainer<?> virtualavr = new VirtualAvrContainer<>() //
					.withSketchFile(new File("blink.ino"));

@Test
void awaitHasBlinkedAtLeastThreeTimes() {
  VirtualAvrConnection virtualAvr = virtualavr.avr();
  virtualAvr.pinReportMode(INTERNAL_LED, DIGITAL);
  await().until(() -> count(virtualAvr.pinStates(), PinState.on(INTERNAL_LED)) >= 3
		  && count(virtualAvr.pinStates(), PinState.off(INTERNAL_LED)) >= 3);
}
```

```python
@pytest.fixture
def docker_container():
    client = docker.from_env()
    container = client.containers.run(
        "pfichtner/virtualavr",
        detach=True,
        auto_remove=True,
        ports={"8080/tcp": None},  # Map container's websocket port to a random free port on the host
        volumes={
            os.path.abspath(os.path.join(os.getcwd(), "ArdulinkProtocol")): {"bind": "/sketch", "mode": "ro"},
            "/dev/": {"bind": "/dev/", "mode": "rw"}
        },
        environment={
            "VIRTUALDEVICE": SERIAL_PORT,
            "FILENAME": "ArdulinkProtocol.ino",
            "DEVICEUSER": str(os.getuid())
        }
    )

    ws_url = f"ws://localhost:{container.attrs['NetworkSettings']['Ports']['8080/tcp'][0]['HostPort']}"
    yield container, ws_url
    container.remove(force=True)

def test_can_switch_digital_pin_on_and_off(docker_container):
    container, ws_url = docker_container
    ws = websocket.create_connection(ws_url, timeout=WS_TIMEOUT)
    send_ws_message(ws, {"type": "pinMode", "pin": "12", "mode": "digital"})

    with serial.Serial(SERIAL_PORT, SERIAL_BAUDRATE, timeout=SERIAL_TIMEOUT) as ser:
        send_serial_message(ser, "alp://ppsw/12/1")
        wait_for_ws_message(ws, {"type": "pinState", "pin": "12", "state": True})

    ws.close()
```
For a complete python example see https://github.com/pfichtner/virtualavr/tree/main/demo/python


```Cucumber
Scenario: Noise level is within 90% of the reference, green led is on
  Given the pin 10 is monitored
  And the pin 11 is monitored
  And the pin 12 is monitored
  When pin A0 is set to 1000
  And pin A1 is set to 900
  Then pin 10 should be on
  And pin 11 should be off
  And pin 12 should be off
```
For a complete python gherkin example see https://github.com/pfichtner/virtualavr/tree/main/demo/python-gherkin

# What's inside? How does it work? 
- The heart is [avr8js](https://github.com/wokwi/avr8js)
- virtualavr.js runs inside a node process, and links nodejs' ~stdin/stdout~ filedescriptor (fd) 3/4 to avr8js' virtual serial port
- [socat](http://www.dest-unreach.org/socat/) creates a virtual serial port on the local machine (better said inside the docker container) and links this virtual serial port (RX/TX) to nodejs' ~stdin/stdout~ filedescriptor (fd) 3/4. That way you get a virtual serial port which is connected to the serial port of the simulator (avr8js)
- Due to the whole thing is packaged inside a docker container the serial port is inside that docker container, too (and only). So you have to do volume mounts (-v /dev:/dev) so that you get access to the "in-docker-device" on your local computer 
- Virtualavr starts a websocket server you can connect to. Using that websocket connection you can control the states of the analog/digital pins as well cou get informed about things hapening on the virtual AVR e.g. state changes of the pins 

![virtualavr.png](docs/images/virtualavr.png)


# Todos
- Add an example (jest?): How to test firmware, e.g. firmware reading DHT22 values and writing infos/warnings to console/SSD1306
- We could use WS also to load firmware
- Possibility to define component layout, e.g. add a DHT22
- JS Callbacks for pin states/Components, e.g. DHT22
- Java-Bindings for pin states/Components, e.g. DHT22 (IPC, using websockets?)
- Could we implement upload? So that you can upload the compiled firmware to running container / /dev/virtualdevice?
  Could we use arduino firmware? https://github.com/arduino/ArduinoCore-avr/tree/master/bootloaders/atmega : If this works? Do we have to upload elf binaries?

# License
This project is licensed under the Apache License 2.0. See the [LICENSE](LICENSE) file for details.
