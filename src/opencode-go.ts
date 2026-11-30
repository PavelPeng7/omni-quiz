export const goBaseUrl = "https://opencode.ai/inference/go/openai/v1";
const catalogUrl = "https://opencode.ai/inference/go/v1/models";

export function conversationHeaders(version: string) {
	let session: string | undefined;
	return (go: boolean, key: string): Record<string, string> => {
		const headers: Record<string, string> = key ? { Authorization: `Bearer ${key}` } : {};
		if (go) {
			headers["User-Agent"] = `omni-quiz/${version}`;
			headers["x-opencode-session"] = session ??= crypto.randomUUID();
		}
		return headers;
	};
}

type CatalogRequest = (options: {
	url: string; method: string; headers: Record<string, string>; throw: false;
}) => Promise<{ status: number; readonly json: unknown }>;

export async function getGoModels(key: string, request: CatalogRequest): Promise<Map<string, string>> {
	if (!key.trim()) throw new Error("请输入 OpenCode Go API Key");
	const response = await request({
		url: catalogUrl, method: "GET", headers: { Authorization: `Bearer ${key.trim()}` }, throw: false,
	}).catch(() => { throw new Error("无法连接 OpenCode Go，请检查网络后重试"); });
	if (response.status === 401) throw new Error("Key 无效或已过期，请重新输入");
	if (response.status === 403) throw new Error("此 Key 缺少读取模型的权限（Models › Read）");
	if (response.status !== 200) throw new Error(`读取模型失败（HTTP ${response.status}）`);
	const body = response.json;
	if (!body || typeof body !== "object" || !("data" in body) || !Array.isArray(body.data))
		throw new Error("模型目录格式无效，请重试");
	const models = new Map<string, string>();
	for (const item of body.data) {
		if (item?.type === "chat" && typeof item.id === "string" && item.id.trim()) {
			models.set(item.id, typeof item.name === "string" && item.name.trim() ? item.name : item.id);
		}
	}
	if (!models.size) throw new Error("目录中没有可确认的聊天模型，请检查工作区权限或稍后重试");
	return models;
}
