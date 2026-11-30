export function parseApiBaseUrl(value: string): URL | null {
	try {
		const url = new URL(value);
		if (["http:", "https:"].includes(url.protocol) &&
			!url.username && !url.password && !url.search && !url.hash) return url;
	} catch {
		// An incomplete address is common while editing connection settings.
	}
	return null;
}
