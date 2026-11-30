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

export function inferenceError(status: number, text: string, model: string, key: string): string {
	let message: unknown;
	let code: unknown;
	try {
		const body = JSON.parse(text);
		const error = body?.error ?? body;
		message = typeof error === "string" ? error : error?.message ?? body?.message ?? body?.detail;
		code = error?.code ?? error?.type;
	} catch {
		if (!/^\s*[<{\[]/.test(text)) message = text;
	}
	const label = typeof code === "string" && /^[\w.-]{1,80}$/.test(code) ? `（${code}）` : "";
	const reason = typeof message === "string" && message.trim() ? message.trim() : "服务端未提供具体原因";
	const diagnostic = `HTTP ${status} · ${model}${label}：${reason}`;
	const redacted = key ? diagnostic.split(key).join("[已隐藏]") : diagnostic;
	return redacted.replace(/Bearer\s+[^\s,;"']+/gi, "Bearer [已隐藏]").replace(/\s+/g, " ").slice(0, 600);
}
