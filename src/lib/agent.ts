import { z } from "zod";
import { createAgentApp } from "@lucid-agents/hono";
import { createAgent } from "@lucid-agents/core";
import { http } from "@lucid-agents/http";
import { payments, paymentsFromEnv } from "@lucid-agents/payments";

const agent = await createAgent({
  name: "weather-agent",
  version: "1.0.0",
  description: "Global weather forecasts and air quality data from Open-Meteo. No API key needed.",
})
  .use(http())
  .use(payments({ config: paymentsFromEnv() }))
  .build();

const { app, addEntrypoint } = await createAgentApp(agent);

const METEO = "https://api.open-meteo.com/v1/forecast";
const AIR_QUALITY = "https://air-quality-api.open-meteo.com/v1/air-quality";

const WMO_CODES: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  71: "Slight snow",
  73: "Moderate snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Slight rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  85: "Slight snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with slight hail",
  99: "Thunderstorm with heavy hail",
};

const locationInput = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

// 1. FREE: Overview - current weather summary
addEntrypoint({
  key: "overview",
  description: "Free current weather overview for any location",
  input: locationInput,
  price: "0",
  handler: async (ctx) => {
    const input = ctx.input as { latitude: number; longitude: number };
    const res = await fetch(
      `${METEO}?latitude=${input.latitude}&longitude=${input.longitude}&current_weather=true&timezone=auto`
    );
    const data = await res.json();
    const cw = data.current_weather;
    return {
      output: {
        status: "succeeded",
        location: { latitude: data.latitude, longitude: data.longitude, timezone: data.timezone },
        current: {
          temperature_C: cw.temperature,
          windspeed_kmh: cw.windspeed,
          winddirection: cw.winddirection,
          condition: WMO_CODES[cw.weathercode] || `Code ${cw.weathercode}`,
          isDay: cw.is_day === 1,
          time: cw.time,
        },
      },
    };
  },
});

// 2. PAID: Current - detailed current conditions
addEntrypoint({
  key: "current",
  description: "Detailed current weather conditions including humidity, UV, and apparent temperature",
  input: locationInput,
  price: "0.001",
  handler: async (ctx) => {
    const input = ctx.input as { latitude: number; longitude: number };
    const res = await fetch(
      `${METEO}?latitude=${input.latitude}&longitude=${input.longitude}` +
        `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,snowfall,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,surface_pressure` +
        `&timezone=auto`
    );
    const data = await res.json();
    const c = data.current;
    return {
      output: {
        status: "succeeded",
        location: { latitude: data.latitude, longitude: data.longitude, timezone: data.timezone },
        current: {
          temperature_C: c.temperature_2m,
          feelsLike_C: c.apparent_temperature,
          humidity_pct: c.relative_humidity_2m,
          precipitation_mm: c.precipitation,
          rain_mm: c.rain,
          snowfall_cm: c.snowfall,
          condition: WMO_CODES[c.weather_code] || `Code ${c.weather_code}`,
          wind: {
            speed_kmh: c.wind_speed_10m,
            direction: c.wind_direction_10m,
            gusts_kmh: c.wind_gusts_10m,
          },
          pressure_hPa: c.surface_pressure,
          time: c.time,
        },
      },
    };
  },
});

// 3. PAID: Daily - 7-day forecast
addEntrypoint({
  key: "daily",
  description: "7-day daily weather forecast with highs, lows, and precipitation",
  input: locationInput,
  price: "0.002",
  handler: async (ctx) => {
    const input = ctx.input as { latitude: number; longitude: number };
    const res = await fetch(
      `${METEO}?latitude=${input.latitude}&longitude=${input.longitude}` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_sum,rain_sum,snowfall_sum,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset` +
        `&timezone=auto`
    );
    const data = await res.json();
    const d = data.daily;
    const days = d.time.map((time: string, i: number) => ({
      date: time,
      condition: WMO_CODES[d.weather_code[i]] || `Code ${d.weather_code[i]}`,
      high_C: d.temperature_2m_max[i],
      low_C: d.temperature_2m_min[i],
      feelsLikeHigh_C: d.apparent_temperature_max[i],
      feelsLikeLow_C: d.apparent_temperature_min[i],
      precipitation_mm: d.precipitation_sum[i],
      rain_mm: d.rain_sum[i],
      snow_cm: d.snowfall_sum[i],
      precipProbability_pct: d.precipitation_probability_max[i],
      maxWind_kmh: d.wind_speed_10m_max[i],
      sunrise: d.sunrise[i],
      sunset: d.sunset[i],
    }));
    return {
      output: {
        status: "succeeded",
        location: { latitude: data.latitude, longitude: data.longitude, timezone: data.timezone },
        forecast: days,
      },
    };
  },
});

// 4. PAID: Hourly - 24-hour hourly forecast
addEntrypoint({
  key: "hourly",
  description: "24-hour hourly weather forecast",
  input: locationInput,
  price: "0.002",
  handler: async (ctx) => {
    const input = ctx.input as { latitude: number; longitude: number };
    const res = await fetch(
      `${METEO}?latitude=${input.latitude}&longitude=${input.longitude}` +
        `&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m` +
        `&forecast_days=1&timezone=auto`
    );
    const data = await res.json();
    const h = data.hourly;
    const hours = h.time.map((time: string, i: number) => ({
      time,
      temperature_C: h.temperature_2m[i],
      humidity_pct: h.relative_humidity_2m[i],
      precipProbability_pct: h.precipitation_probability[i],
      precipitation_mm: h.precipitation[i],
      condition: WMO_CODES[h.weather_code[i]] || `Code ${h.weather_code[i]}`,
      windSpeed_kmh: h.wind_speed_10m[i],
    }));
    return {
      output: {
        status: "succeeded",
        location: { latitude: data.latitude, longitude: data.longitude, timezone: data.timezone },
        hourly: hours,
      },
    };
  },
});

// 5. PAID: Air Quality - air quality index and pollutants
addEntrypoint({
  key: "air-quality",
  description: "Current air quality index with pollutant breakdown",
  input: locationInput,
  price: "0.003",
  handler: async (ctx) => {
    const input = ctx.input as { latitude: number; longitude: number };
    const res = await fetch(
      `${AIR_QUALITY}?latitude=${input.latitude}&longitude=${input.longitude}` +
        `&current=european_aqi,us_aqi,pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone` +
        `&timezone=auto`
    );
    const data = await res.json();
    const c = data.current;
    return {
      output: {
        status: "succeeded",
        location: { latitude: data.latitude, longitude: data.longitude, timezone: data.timezone },
        airQuality: {
          europeanAQI: c.european_aqi,
          usAQI: c.us_aqi,
          pollutants: {
            pm10_ugm3: c.pm10,
            pm2_5_ugm3: c.pm2_5,
            carbonMonoxide_ugm3: c.carbon_monoxide,
            nitrogenDioxide_ugm3: c.nitrogen_dioxide,
            sulphurDioxide_ugm3: c.sulphur_dioxide,
            ozone_ugm3: c.ozone,
          },
          time: c.time,
        },
      },
    };
  },
});

// 6. PAID: Report - comprehensive weather report
addEntrypoint({
  key: "report",
  description: "Comprehensive weather report with current conditions, 7-day forecast, and air quality",
  input: locationInput,
  price: "0.005",
  handler: async (ctx) => {
    const input = ctx.input as { latitude: number; longitude: number };
    const [weatherRes, aqRes] = await Promise.all([
      fetch(
        `${METEO}?latitude=${input.latitude}&longitude=${input.longitude}` +
          `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_gusts_10m` +
          `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max` +
          `&timezone=auto`
      ),
      fetch(
        `${AIR_QUALITY}?latitude=${input.latitude}&longitude=${input.longitude}` +
          `&current=european_aqi,us_aqi,pm2_5,pm10` +
          `&timezone=auto`
      ),
    ]);
    const weather = await weatherRes.json();
    const aq = await aqRes.json();
    const c = weather.current;
    const d = weather.daily;

    return {
      output: {
        status: "succeeded",
        location: { latitude: weather.latitude, longitude: weather.longitude, timezone: weather.timezone },
        current: {
          temperature_C: c.temperature_2m,
          feelsLike_C: c.apparent_temperature,
          humidity_pct: c.relative_humidity_2m,
          precipitation_mm: c.precipitation,
          condition: WMO_CODES[c.weather_code] || `Code ${c.weather_code}`,
          wind_kmh: c.wind_speed_10m,
          gusts_kmh: c.wind_gusts_10m,
        },
        forecast: d.time.map((time: string, i: number) => ({
          date: time,
          condition: WMO_CODES[d.weather_code[i]] || `Code ${d.weather_code[i]}`,
          high_C: d.temperature_2m_max[i],
          low_C: d.temperature_2m_min[i],
          precipitation_mm: d.precipitation_sum[i],
          precipProbability_pct: d.precipitation_probability_max[i],
        })),
        airQuality: {
          europeanAQI: aq.current.european_aqi,
          usAQI: aq.current.us_aqi,
          pm2_5: aq.current.pm2_5,
          pm10: aq.current.pm10,
        },
      },
    };
  },
});

export { app };
