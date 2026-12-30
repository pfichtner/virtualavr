package com.github.pfichtner.testcontainers.virtualavr.tests;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.HashMap;
import java.util.Map;

import com.github.pfichtner.testcontainers.virtualavr.VirtualAvrConnection;
import com.github.pfichtner.testcontainers.virtualavr.VirtualAvrConnection.Listener;
import com.github.pfichtner.testcontainers.virtualavr.VirtualAvrConnection.SerialDebug;
import com.github.pfichtner.testcontainers.virtualavr.VirtualAvrConnection.SerialDebug.Direction;

public class RxTxListener implements AutoCloseable {

	private final VirtualAvrConnection avr;
	private final Map<Direction, ByteArrayOutputStream> serialData = new HashMap<>();
	private final Listener<SerialDebug> listener = s -> write(outputStream(s.direction()), s.bytes());

	public RxTxListener(VirtualAvrConnection avr) {
		this.avr = avr;
		avr.addSerialDebugListener(listener);
	}

	public String text(Direction direction) {
		return outputStream(direction).toString();
	}

	private ByteArrayOutputStream outputStream(Direction direction) {
		return serialData.computeIfAbsent(direction, __ -> new ByteArrayOutputStream());
	}

	private static void write(ByteArrayOutputStream outputStream, byte[] bytes) {
		try {
			outputStream.write(bytes);
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

	@Override
	public void close() {
		avr.removeSerialDebugListener(listener);
	}

}