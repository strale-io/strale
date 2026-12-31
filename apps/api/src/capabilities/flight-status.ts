import { registerCapability, type CapabilityInput } from "./index.js";

// AviationStack API — free tier (100 req/month), requires API key
registerCapability("flight-status", async (input: CapabilityInput) => {
  const flight = ((input.flight as string) ?? (input.flight_number as string) ?? (input.task as string) ?? "").trim().toUpperCase();
  if (!flight) throw new Error("'flight' (flight number, e.g. 'LH400', 'BA117') is required.");

  // Parse flight number: airline code (2-3 chars) + number
  const match = flight.match(/^([A-Z]{2,3})(\d{1,4})$/);
  if (!match) throw new Error("Invalid flight number format. Expected airline code + number (e.g. 'LH400').");

  const airlineCode = match[1];
  const flightNumber = match[2];

  const aviationStackKey = process.env.AVIATIONSTACK_API_KEY;
  if (!aviationStackKey) throw new Error("AVIATIONSTACK_API_KEY is required.");

  // Use AviationStack API
  const url = `http://api.aviationstack.com/v1/flights?access_key=${aviationStackKey}&flight_iata=${airlineCode}${flightNumber}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });

  if (!response.ok) throw new Error(`AviationStack API returned HTTP ${response.status}`);
  const data = (await response.json()) as any;

  if (data.error) throw new Error(`AviationStack error: ${data.error.message ?? data.error.info}`);

  const flights = data.data ?? [];
  if (flights.length === 0) throw new Error(`No flight data found for ${flight}.`);

  const f = flights[0];
  return {
    output: {
      flight_number: `${airlineCode}${flightNumber}`,
      flight_date: f.flight_date ?? null,
      airline: { name: f.airline?.name ?? null, iata: f.airline?.iata ?? null, icao: f.airline?.icao ?? null },
      departure: {
        airport: f.departure?.airport ?? null,
        iata: f.departure?.iata ?? null,
        scheduled: f.departure?.scheduled ?? null,
        estimated: f.departure?.estimated ?? null,
        actual: f.departure?.actual ?? null,
        terminal: f.departure?.terminal ?? null,
        gate: f.departure?.gate ?? null,
        delay_minutes: f.departure?.delay ?? null,
      },
      arrival: {
        airport: f.arrival?.airport ?? null,
        iata: f.arrival?.iata ?? null,
        scheduled: f.arrival?.scheduled ?? null,
        estimated: f.arrival?.estimated ?? null,
        actual: f.arrival?.actual ?? null,
        terminal: f.arrival?.terminal ?? null,
        gate: f.arrival?.gate ?? null,
        delay_minutes: f.arrival?.delay ?? null,
      },
      status: f.flight_status ?? null,
      aircraft: f.aircraft ? { registration: f.aircraft.registration, iata: f.aircraft.iata } : null,
      live: f.live ? { latitude: f.live.latitude, longitude: f.live.longitude, altitude: f.live.altitude, speed: f.live.speed_horizontal } : null,
    },
    provenance: { source: "api.aviationstack.com", fetched_at: new Date().toISOString() },
  };
});
