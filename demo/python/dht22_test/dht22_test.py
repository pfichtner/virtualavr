import json
import os
import queue
import threading
import time
import uuid

import pytest
import docker
import websocket

# The dht22 component configured on the container via HARDWARE_COMPONENTS.
COMPONENTS = [
    {"type": "dht22", "id": "sensor", "pin": 2, "temperature": 23.5, "humidity": 65},
]


class WebSocketListener:
    def __init__(self, ws):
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
                parsed = json.loads(message)
                print(f"Background listener received: {parsed}")
                self.queue.put(parsed)
            except Exception as e:
                print(f"Error in WebSocket listener: {e}")
                self.running = False

    def stop(self):
        self.running = False
        self.thread.join()

    def get_all_messages(self):
        return list(self.queue.queue)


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
        ports={"8080/tcp": None},
        volumes={os.path.abspath(sketch_dir): {"bind": "/sketch", "mode": "ro"}},
        environment={
            "FILENAME": sketch_file,
            "HARDWARE_COMPONENTS": json.dumps(COMPONENTS),
            "ENABLE_UNSAFE_INSTALL": "true",
          },
    )

    container.reload()
    host_port = container.attrs['NetworkSettings']['Ports']['8080/tcp'][0]['HostPort']
    print(f"Docker container is running with WebSocket bound to host port {host_port}")

    ws_url = f"ws://localhost:{host_port}"
    yield ws_url

    logs = container.logs().decode('utf-8')
    if logs:
        print(f"Container Logs\n{logs}")

    container.stop()
    container.remove(force=True)


@pytest.fixture
def ws_listener(docker_container):
    ws_url = docker_container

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

    listener = WebSocketListener(ws)
    listener.start()

    yield listener

    listener.stop()
    ws.close()


def send_ws_message(listener, message):
    reply_id = str(uuid.uuid4())
    message["replyId"] = reply_id
    listener.ws.send(json.dumps(message))
    print(f"Sent WebSocket message: {json.dumps(message)}")
    return reply_id


def wait_for_reply(listener, reply_id, timeout=20):
    start_time = time.time()
    while time.time() - start_time < timeout:
        for msg in listener.get_all_messages():
            if msg.get("replyId") == reply_id and msg.get("executed"):
                print(f"Received reply for replyId {reply_id}")
                return
        time.sleep(0.1)
    raise AssertionError(
        f"Reply for replyId {reply_id} not received within {timeout} seconds."
    )


def get_components(listener, timeout=20):
    """Query the configured components and return the first component's state."""
    reply_id = send_ws_message(listener, {"type": "getComponents"})
    wait_for_reply(listener, reply_id)
    start = time.time()
    while time.time() - start < timeout:
        for msg in listener.get_all_messages():
            if msg.get("replyId") == reply_id and msg.get("type") == "components":
                return msg["components"]
        time.sleep(0.1)
    raise AssertionError("No components message received within timeout.")


def set_component_property(listener, component_id, property, value):
    reply_id = send_ws_message(listener, {
        "type": "setComponentProperty",
        "id": component_id,
        "property": property,
        "value": value,
    })
    wait_for_reply(listener, reply_id)


def test_dht22_reports_configured_temperature_and_humidity(ws_listener):
    components = get_components(ws_listener)
    assert len(components) == 1
    state = components[0]["state"]
    assert components[0]["type"] == "dht22"
    assert components[0]["id"] == "sensor"
    assert components[0]["state"]["pin"] == "2"
    assert state["temperature"] == pytest.approx(23.5)
    assert state["humidity"] == pytest.approx(65.0)


def test_dht22_reflects_a_runtime_temperature_change(ws_listener):
    set_component_property(ws_listener, "sensor", "temperature", 30.0)
    components = get_components(ws_listener)
    assert components[0]["state"]["temperature"] == pytest.approx(30.0)
    # The humidity is untouched by the temperature change.
    assert components[0]["state"]["humidity"] == pytest.approx(65.0)
