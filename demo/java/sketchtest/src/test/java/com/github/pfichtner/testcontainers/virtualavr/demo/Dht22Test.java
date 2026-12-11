package com.github.pfichtner.testcontainers.virtualavr.demo;

import static com.github.pfichtner.testcontainers.virtualavr.TestcontainerSupport.virtualAvrContainer;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.io.File;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import com.github.pfichtner.testcontainers.virtualavr.VirtualAvrConnection;
import com.github.pfichtner.testcontainers.virtualavr.VirtualAvrConnection.ComponentState;
import com.github.pfichtner.testcontainers.virtualavr.VirtualAvrContainer;

/**
  * Demo: a DHT22 temperature/humidity sensor configured as a virtualavr
  * hardware component (issue #476). The sketch reads the single-wire sensor
  * through the Adafruit DHT.h library; the values it sees are driven by the
  * dht22 component, which this test queries and changes at runtime.
  */
@Testcontainers
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class Dht22Test {

	private static final String COMPONENTS =
			"[{\"type\":\"dht22\",\"id\":\"sensor\",\"pin\":2,\"temperature\":23.5,\"humidity\":65}]";

	@Container
	static VirtualAvrContainer<?> virtualAvrContainer = virtualAvrContainer(property("virtualavr.dht22.sketchfile")) //
					.withUnsafeInstall() //
					.withHardwareComponents(COMPONENTS);

	private static File property(String name) {
		return Optional.ofNullable(System.getProperty(name)) //
					.map(File::new) //
					.orElseThrow(() -> new IllegalStateException("env var " + name + " not set"));
	}

	@Test
	@Order(1)
	void theConfiguredTemperatureAndHumidityAreReported() {
		ComponentState sensor = sensor(virtualAvrContainer.avr());
		assertEquals("sensor", sensor.id());
		assertEquals("dht22", sensor.type());
		assertEquals(23.5, temperature(sensor), 0.001);
		assertEquals(65.0, humidity(sensor), 0.001);
	}

	@Test
	@Order(2)
	void aRuntimeTemperatureChangeIsReflectedInTheReportedState() {
		VirtualAvrConnection connection = virtualAvrContainer.avr();
		connection.setComponentProperty("sensor", "temperature", 30.0);
		ComponentState sensor = sensor(connection);
		assertEquals(30.0, temperature(sensor), 0.001);
			// The humidity is untouched by the temperature change.
		assertEquals(65.0, humidity(sensor), 0.001);
	}

	private static ComponentState sensor(VirtualAvrConnection connection) {
		List<ComponentState> components = connection.getComponents();
		return components.stream() //
					.filter(component -> "sensor".equals(component.id())) //
					.findFirst() //
					.orElseThrow(() -> new AssertionError("no component with id 'sensor'"));
	}

	private static double temperature(ComponentState sensor) {
		return ((Number) sensor.state("temperature")).doubleValue();
	}

	private static double humidity(ComponentState sensor) {
		return ((Number) sensor.state("humidity")).doubleValue();
	}

}
