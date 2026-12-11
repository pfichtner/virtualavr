#!/bin/bash
set -e  # Exit immediately if any command exits with a non-zero status

# Set Docker Image Tag
export DOCKER_IMAGE_TAG=$(date +'%s-snapshot')
echo "Docker image tag: $DOCKER_IMAGE_TAG"

# Function to clean up the Docker image
cleanup() {
  echo "Cleaning up Docker image: pfichtner/virtualavr:$DOCKER_IMAGE_TAG"
  docker rmi -f pfichtner/virtualavr:$DOCKER_IMAGE_TAG || echo "Image removal failed. It may not exist."
}

# Set trap to run cleanup on script exit (success or failure)
trap cleanup EXIT

# Build the Docker image
docker build . --file Dockerfile --tag pfichtner/virtualavr:$DOCKER_IMAGE_TAG

# Run Java tests
echo "Running Java tests..."
mvn -B -DTESTCONTAINERS_HUB_IMAGE_NAME_PREFIX=localhost \
    -Dvirtualavr.docker.tag=$DOCKER_IMAGE_TAG \
    -Dtest=com.github.pfichtner.testcontainers.virtualavr.tests.*IT,com.github.pfichtner.testcontainers.virtualavr.demo.*IT,com.github.pfichtner.testcontainers.virtualavr.VirtualAvrContainerFeatureCheckTest verify --file demo/java/sketchtest/pom.xml


# Run Java demo
echo "Running Java demo..."
mvn -B -DTESTCONTAINERS_HUB_IMAGE_NAME_PREFIX=localhost \
    -Dvirtualavr.docker.tag=$DOCKER_IMAGE_TAG \
    -Dvirtualavr.sketchfile=../../../test-artifacts/ino-file/noiselevelindicator/noiselevelindicator.ino \
    '-Dtest=com.github.pfichtner.testcontainers.virtualavr.demo.NoiseLevelIndicatorTest' verify --file demo/java/sketchtest/pom.xml

echo "Running Java demo (dht22 component)..."
mvn -B -DTESTCONTAINERS_HUB_IMAGE_NAME_PREFIX=localhost \
      -Dvirtualavr.docker.tag=$DOCKER_IMAGE_TAG \
      -Dvirtualavr.dht22.sketchfile=../../../test-artifacts/ino-file/dht22/dht22.ino \
      '-Dtest=com.github.pfichtner.testcontainers.virtualavr.demo.Dht22Test' verify --file demo/java/sketchtest/pom.xml

if [ "$SKIP_PIP_INSTALL" != "true" ]; then
	python -m pip install --upgrade pip
	pip install -r demo/python/noise_indicator_light_test/requirements.txt -r demo/python/wokwi-zip/requirements.txt -r demo/python/neo_pixels_test/requirements.txt -r demo/python/websocket_auth_test/requirements.txt -r demo/python/dht22_test/requirements.txt -r tests/watch-reload/requirements.txt
fi

echo "Running Python tests (ino-file)..."
export SKETCH_FILE=test-artifacts/ino-file/noiselevelindicator/noiselevelindicator.ino
pytest demo/python/noise_indicator_light_test -v --junit-xml=demo/python/ino-file/test-results/pytest.xml
echo "Running Python tests (ino-file, but pass directory)..."
export SKETCH_FILE=test-artifacts/ino-file/noiselevelindicator
pytest demo/python/noise_indicator_light_test -v --junit-xml=demo/python/ino-file-but-dir-as-arg/test-results/pytest.xml
echo "Running Python tests (sketch with relative symlinks)..."
export SKETCH_FILE=test-artifacts/symlinked-sketch/noiselevelindicator
pytest demo/python/noise_indicator_light_test -v --junit-xml=demo/python/symlinked-sketch/test-results/pytest.xml
echo "Running Python tests (hex-file)..."
export SKETCH_FILE=test-artifacts/hex-file/noiselevelindicator.ino.hex 
pytest demo/python/noise_indicator_light_test -v --junit-xml=demo/python/hex-file/test-results/pytest.xml
echo "Running Python tests (wokwi-zip, LED component states from diagram.json)..."
export SKETCH_FILE=test-artifacts/wokwi-zip/project.zip
pytest demo/python/wokwi-zip -v --junit-xml=demo/python/wokwi-zip/test-results/pytest.xml

echo "Running Python tests (install from github)..."
export SKETCH_FILE=test-artifacts/dl-from-github/TestNeoPixel
pytest demo/python/neo_pixels_test -v --junit-xml=demo/python/install-from-github/test-results/pytest.xml

echo "Running Python tests (websocket auth)..."
export SKETCH_FILE=test-artifacts/ino-file/noiselevelindicator/noiselevelindicator.ino
pytest demo/python/websocket_auth_test -v --junit-xml=demo/python/websocket-auth/test-results/pytest.xml

echo "Running Python tests (dht22 component)..."
mkdir -p demo/python/dht22-test/test-results
export SKETCH_FILE=test-artifacts/ino-file/dht22/dht22.ino
pytest demo/python/dht22_test -v --junit-xml=demo/python/dht22-test/test-results/pytest.xml

echo "Running watch/reload integration tests..."
pytest tests/watch-reload -v --junit-xml=tests/watch-reload/test-results/pytest.xml

echo "Running Gherkin tests..."
if [ "$SKIP_PIP_INSTALL" != "true" ]; then
	pip install -r demo/python-gherkin/requirements.txt
fi
export SKETCH_FILE=test-artifacts/wokwi-zip/project.zip
behave --junit --junit-directory demo/python-gherkin/test-results demo/python-gherkin

echo "All tests completed successfully."

