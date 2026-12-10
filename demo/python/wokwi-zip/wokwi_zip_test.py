import pytest
import docker
import threading
import websocket
import json
import time
import queue
import os
import uuid

# Adapted from demo/python/noise_indicator_light_test: same sketch and the
# same three scenarios, but the assertions read the simulated LED
# *components* (derived by the simulator from the diagram.json inside
# project.zip) instead of the raw Arduino pin states.
#
# Diagram wiring (test-artifacts/wokwi-zip/project.zip):
#   uno:12 -> led1 (red), uno:11 -> led2 (yellow), uno:10 -> led3 (green)
# No component configuration is passed to the container: the entrypoint
# derives the LEDs from diagram.json and the test only queries their state.

# Constants used in the test
REF_PIN = "A0"
VALUE_PIN = "A1"
RED_LED_ID = "led1"
YELLOW_LED_ID = "led2"
GREEN_LED_ID = "led3"


class WebSocketListener:
    def __init__(self, ws):
        """
        Initialize the WebSocketListener with the WebSocket connection
        :param ws: WebSocket object
        """
        self.ws = ws
        self.queue = queue.Queue()
        self.running = True

    def start(self):
        self.thread = threading.Thread(target=self._listen, daemon=True)
        self.thread.start()

    def _listen(self):
        while self.running:
            try:
                message = self.ws.recv()
                parsed_message = json.loads(message)
                print(f"Background listener received: {parsed_message}")
                self.queue.put(parsed_message)
            except Exception as e:
                print(f"Error in WebSocket listener: {e}")
                self.running = False

    def stop(self):
        self.running = False
        self.thread.join()

    def get_message(self, timeout=None):
        try:
            return self.queue.get(timeout=timeout)
        except queue.Empty:
            return None

    def get_all_messages(self):
        """
        Retrieve all messages from the queue without removing them.
        Returns a list of messages in the queue.
        """
        return list(self.queue.queue)  # Return a copy of the current messages in the queue


@pytest.fixture
def docker_container():
    client = docker.from_env()

    sketch_path = os.getenv("SKETCH_FILE")
    if not sketch_path:
        raise ValueError("Environment variable 'SKETCH_FILE' is not set.")
    sketch_dir, sketch_file = os.path.split(sketch_path)

    print("Starting Docker container...")
    docker_image_tag = os.getenv("DOCKER_IMAGE_TAG", "latest")
    container = client.containers.run(
        f"pfichtner/virtualavr:{docker_image_tag}",
        detach=True,
        auto_remove=False,
        ports={"8080/tcp": None},  # Map container port to a random free port on the host
        volumes={os.path.abspath(sketch_dir): {"bind": "/sketch", "mode": "ro"}},
        # Nothing else to configure: the entrypoint derives the LED hardware
        # components from the diagram.json inside the sketch zip.
        environment={"FILENAME": sketch_file},
    )

    # Retrieve the dynamically assigned host port
    container.reload()  # Ensure the latest state of the container
    host_port = container.attrs["NetworkSettings"]["Ports"]["8080/tcp"][0]["HostPort"]
    print(f"Docker container is running with WebSocket bound to host port {host_port}")

    ws_url = f"ws://localhost:{host_port}"
    yield ws_url

    logs = container.logs().decode("utf-8")
    if logs:
        print(f"Container Logs\n{logs}")

    container.stop()
    container.remove(force=True)


@pytest.fixture
def ws_listener(docker_container):
    """
    Starts a global WebSocket listener after the Docker container is ready.
    Retries connection until the WebSocket server is reachable.
    """
    ws_url = docker_container

    # Retry connection to WebSocket
    for _ in range(20):
        try:
            ws = websocket.create_connection(ws_url, timeout=5)
            print(f"WebSocket connection established to {ws_url}")
            break
        except Exception as e:
            print(f"Retrying WebSocket connection: {e}")
            time.sleep(1)
    else:
        pytest.fail("Failed to establish WebSocket connection after retries")

    # Start the WebSocket listener
    listener = WebSocketListener(ws)
    listener.start()

    yield listener

    # Stop the listener and close the WebSocket
    listener.stop()
    ws.close()


def send_ws_message(listener, message=None):
    """
    Send a WebSocket message using the listener's WebSocket instance.
    """
    if message:
        reply_id = str(uuid.uuid4())
        message["replyId"] = reply_id
        listener.ws.send(json.dumps(message))
        print(f"Sent WebSocket message: {json.dumps(message)}")
        return reply_id


def wait_for_reply(listener, reply_id, timeout=20):
    start_time = time.time()
    while time.time() - start_time < timeout:
        messages = listener.get_all_messages()
        for msg in messages:
            if msg.get("replyId") == reply_id and msg.get("executed"):
                print(f"Received reply for replyId {reply_id}")
                return
        time.sleep(0.1)
    raise AssertionError(f"Reply for replyId {reply_id} not received within {timeout} seconds.")


def set_pin_state(ws, pin, state):
    reply_id = send_ws_message(ws, {"type": "pinState", "pin": pin, "state": state})
    wait_for_reply(ws, reply_id)


def get_component_states(listener, timeout=20):
    """
    Query the simulator for the current hardware component states.

    Polling (instead of only listening for componentState notifications) is
    required for correctness: notifications fire only on change, but an LED
    can already be in its expected state before the test connects (the
    sketch boots with analog inputs at 0, i.e. green on) and never change.
    """
    reply_id = send_ws_message(listener, {"type": "getComponents"})
    start_time = time.time()
    while time.time() - start_time < timeout:
        for msg in listener.get_all_messages():
            if (
                msg.get("type") == "components"
                and msg.get("replyId") == reply_id
                and msg.get("executed")
            ):
                return {c["id"]: c["state"] for c in msg.get("components", [])}
        time.sleep(0.05)
    pytest.fail(f"No components reply received within {timeout} seconds.")


def wait_for_led_state(listener, led_id, expected_on, timeout=20):
    """
    Wait until the simulated LED component reports the expected on/off state.
    """
    start_time = time.time()
    states = {}
    while time.time() - start_time < timeout:
        states = get_component_states(listener, timeout=5)
        if led_id not in states:
            pytest.fail(
                f"LED component {led_id} not found in simulator components: {sorted(states)}"
            )
        if states[led_id].get("on") == expected_on:
            return states[led_id]
        time.sleep(0.1)
    pytest.fail(
        f"LED {led_id} did not reach on={expected_on} within {timeout} seconds; "
        f"last component states: {states}"
    )


def test_whenTheNoiseLevelIsWithin90PercentOfTheReferenceThenTheGreenLedIsOn(ws_listener):
    ref = 1000
    set_pin_state(ws_listener, REF_PIN, ref)
    set_pin_state(ws_listener, VALUE_PIN, int(ref * 0.9))

    wait_for_led_state(ws_listener, GREEN_LED_ID, True)
    wait_for_led_state(ws_listener, YELLOW_LED_ID, False)
    wait_for_led_state(ws_listener, RED_LED_ID, False)


def test_whenTheNoiseLevelIsSlightlyAbove90PercentOfTheReferenceThenTheYellowLedIsOn(ws_listener):
    ref = 1000
    set_pin_state(ws_listener, REF_PIN, ref)
    set_pin_state(ws_listener, VALUE_PIN, int(ref * 0.9 + 1))

    wait_for_led_state(ws_listener, GREEN_LED_ID, False)
    wait_for_led_state(ws_listener, YELLOW_LED_ID, True)
    wait_for_led_state(ws_listener, RED_LED_ID, False)


def test_whenThenNoiseLevelExceedsTheReferenceThenTheRedLedIsOn(ws_listener):
    someValue = 1023
    set_pin_state(ws_listener, REF_PIN, someValue - 1)
    set_pin_state(ws_listener, VALUE_PIN, someValue)

    wait_for_led_state(ws_listener, GREEN_LED_ID, False)
    wait_for_led_state(ws_listener, YELLOW_LED_ID, False)
    wait_for_led_state(ws_listener, RED_LED_ID, True)
