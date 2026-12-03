---
name: weather
description: Fetch the current weather, the forecast, or active severe-weather alerts for a place. Use for any schedule or question that needs real weather data.
---
# Fetch weather

All of these are free and need no API key.

**Where.** Read the place and units from `memory/watch-location.md`. If it is missing,
ask once for a place and save it there (name, latitude, longitude, timezone, units).
To turn a place name into coordinates:

```bash
curl -s "https://geocoding-api.open-meteo.com/v1/search?name=Chicago&count=1"
```

**Now and the next days** ([Open-Meteo](https://open-meteo.com/en/docs)):

```bash
curl -s "https://api.open-meteo.com/v1/forecast?latitude=41.85&longitude=-87.65\
&current=temperature_2m,precipitation,weather_code,wind_speed_10m\
&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code\
&timezone=auto&forecast_days=7&temperature_unit=fahrenheit&wind_speed_unit=mph"
```

`weather_code` is a WMO code: 0 clear, 1-3 partly cloudy, 45/48 fog, 51-67 drizzle or
rain, 71-77 snow, 80-82 showers, 95-99 thunderstorm. Drop the two unit parameters for
°C and km/h.

**Severe-weather alerts** (United States only, from the
[National Weather Service](https://www.weather.gov/documentation/services-web-api)). It
asks callers to name themselves in the User-Agent:

```bash
curl -s -A "weatherbot (your contact)" "https://api.weather.gov/alerts/active?point=41.85,-87.65"
```

An empty `features` list means no active alerts. Elsewhere, say that you have no alert
source rather than reporting "all clear".

Report what the data says, rounded, in the place's local time. If a request fails, say
so; never fill the gap from memory.
