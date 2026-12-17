export interface CityResult {
  name: string;
  displayName: string;
  countryCode: string;
}

export async function searchCity(query: string, signal?: AbortSignal): Promise<CityResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
    q
  )}&format=json&addressdetails=1&limit=8&featuretype=city`;

  const res = await fetch(url, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return [];

  const data = (await res.json()) as Array<{
    name?: string;
    display_name: string;
    address?: {
      city?: string;
      town?: string;
      village?: string;
      state?: string;
      country_code?: string;
    };
  }>;

  const seen = new Set<string>();
  return data.flatMap((item) => {
    const addr = item.address ?? {};
    const cityName = addr.city || addr.town || addr.village || item.name || q;
    const countryCode = (addr.country_code ?? '').toLowerCase();
    const key = `${cityName.toLowerCase()}|${countryCode}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{
      name: cityName,
      displayName: item.display_name,
      countryCode,
    }];
  });
}
