#include <DHT.h>

// DHT22 temperature/humidity sensor on the single data wire at pin 2. The
// value is driven by the virtualavr dht22 component (see HARDWARE_COMPONENTS),
// so this sketch just reads it back through the real Adafruit DHT.h library.
#define DHTPIN 2
#define DHTTYPE DHT22

DHT dht(DHTPIN, DHTTYPE);

void setup() {
  dht.begin();
}

void loop() {
  float humidity = dht.readHumidity();
  float temperature = dht.readTemperature();

  if (isnan(humidity) || isnan(temperature)) {
    Serial.println("Failed to read from DHT sensor!");
    delay(2000);
    return;
  }

  Serial.print("Humidity: ");
  Serial.print(humidity);
  Serial.print(" %  Temperature: ");
  Serial.print(temperature);
  Serial.println(" *C");
  delay(2000);
}
