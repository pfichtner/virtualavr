package com.github.pfichtner.testcontainers.virtualavr.demo;

import static com.github.pfichtner.testcontainers.virtualavr.TestcontainerSupport.virtualAvrContainer;
import static com.github.pfichtner.testcontainers.virtualavr.VirtualAvrConnection.SerialDebug.Direction.TX;
import static java.lang.Double.parseDouble;
import static java.lang.Math.min;
import static java.time.Duration.ofSeconds;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.data.Offset.offset;
import static org.awaitility.Awaitility.await;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import com.github.pfichtner.testcontainers.virtualavr.VirtualAvrContainer;

/**
 * Demo: a DHT22 temperature/humidity sensor configured as a virtualavr
 * hardware component (issue #476). The sketch reads the single-wire sensor
 * through the Adafruit DHT.h library and prints the values it read; the
 * tests below verify those printed values against the values the component
 * is configured with, respectively changed to at runtime — i.e. that the
 * Arduino actually read the sensor, not just that the state was set.
 */
@Testcontainers
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class Dht22Test {

	private static final String COMPONENTS =
			"[{\"type\":\"dht22\",\"id\":\"sensor\",\"pin\":2,\"temperature\":23.5,\"humidity\":65}]";

	// a line the sketch prints for each read, e.g. "Humidity: 65.00 %  Temperature: 23.50 *C"
	private static final Pattern READING = Pattern.compile(
			"Humidity: (?<humidity>-?[0-9]*\\.?[0-9]+) %\\s+Temperature: (?<temperature>-?[0-9]*\\.?[0-9]+) \\*C");

	private static final StringBuilder printed = new StringBuilder();
	private static boolean collecting;

	@Container
	static VirtualAvrContainer<?> virtualAvrContainer = virtualAvrContainer(property("virtualavr.sketchfile")) //
					.withUnsafeInstall() //
					.withHardwareComponents(COMPONENTS);

	private static File property(String name) {
		return Optional.ofNullable(System.getProperty(name)) //
					.map(File::new) //
					.orElseThrow(() -> new IllegalStateException("env var " + name + " not set"));
	}

	@Test
	@Order(1)
	void theArduinoPrintsTheConfiguredTemperatureAndHumidity() {
		collectPrintedOutput();
		await().atMost(ofSeconds(30)).untilAsserted(
				() -> assertPrintedReading(printedSince(0), 23.5, 65.0));
	}

	@Test
	@Order(2)
	void theArduinoPrintsTheTemperatureChangedAtRuntime() {
		collectPrintedOutput();
		int since = printedLength();
		virtualAvrContainer.avr().setComponentProperty("sensor", "temperature", 30.0);
			// The sketch needs a read cycle (2 s) to pick up the new value.
		await().atMost(ofSeconds(30)).untilAsserted(
				() -> assertPrintedReading(printedSince(since), 30.0, 65.0));
	}

	/** Registers (once) a listener collecting everything the Arduino prints. */
	private static void collectPrintedOutput() {
		if (!collecting) {
			virtualAvrContainer.avr().addSerialDebugListener(output -> {
				if (output.direction() == TX) {
					synchronized (printed) {
						printed.append(new String(output.bytes(), StandardCharsets.UTF_8));
					}
				}
			});
			collecting = true;
		}
	}

	private static void assertPrintedReading(String output, double temperature, double humidity) {
		double[] reading = lastReading(output);
		assertThat(reading).describedAs("expected a printed sensor reading in: " + output).isNotNull();
		assertThat(reading[0]).isCloseTo(humidity, offset(0.01));
		assertThat(reading[1]).isCloseTo(temperature, offset(0.01));
	}

	private static double[] lastReading(String output) {
		double[] reading = null;
		Matcher matcher = READING.matcher(output);
		while (matcher.find()) {
			reading = new double[] { //
					parseDouble(matcher.group("humidity")), //
					parseDouble(matcher.group("temperature")) };
		}
		return reading;
	}

	private static String printedSince(int from) {
		synchronized (printed) {
			return printed.substring(min(from, printed.length()));
		}
	}

	private static int printedLength() {
		synchronized (printed) {
			return printed.length();
		}
	}

}
