import assert from "node:assert/strict";
import test from "node:test";
import { conversationHeaders, getGoModels, goBaseUrl } from "../src/opencode-go";
import { normalizePluginData, QuizStorage } from "../src/storage";

test("Go inference identifies Omni Quiz and routes retries in the same conversation", () => {
	const forRequest = conversationHeaders("0.3.2");
	const headers = forRequest(true, "key");
	assert.equal(headers.Authorization, "Bearer key");
	assert.equal(headers["User-Agent"], "omni-quiz/0.3.2");
	assert.match(headers["x-opencode-session"], /^[a-f0-9-]{36}$/i);
	assert.deepEqual(forRequest(true, "key"), headers);
	assert.deepEqual(forRequest(false, "custom"), { Authorization: "Bearer custom" });
	assert.notEqual(conversationHeaders("0.3.2")(true, "key")["x-opencode-session"], headers["x-opencode-session"]);
});

test("reads the key's Go catalog and offers chat models in service order", async () => {
	const models = await getGoModels("  test-key  ", async options => {
		assert.equal(options.url, "https://opencode.ai/inference/go/v1/models");
		assert.equal(options.method, "GET");
		assert.deepEqual(options.headers, { Authorization: "Bearer test-key" });
		return { status: 200, json: { data: [
			{ type: "decision", id: "classifier" }, { type: "embedding", id: "embed" },
			{ type: "chat", id: "second", name: "Second" }, null, { type: "chat" },
			{ type: "chat", id: "first" },
		] } };
	});
	assert.deepEqual([...models], [["second", "Second"], ["first", "first"]]);
});

test("reports missing keys, permissions, unavailable catalogs and empty model lists", async () => {
	await assert.rejects(getGoModels("", async () => assert.fail()), /输入/);
	for (const [status, message] of [[401, /过期/], [403, /Models › Read/], [429, /429/]] as const) {
		await assert.rejects(getGoModels("key", async () => ({ status, json: null })), message);
	}
	await assert.rejects(getGoModels("key", async () => ({ status: 200, json: {} })), /格式/);
	await assert.rejects(getGoModels("key", async () => ({ status: 200, json: { data: [] } })), /没有/);
});

test("restores the selected Go model and keeps existing custom connections usable", async () => {
	let persisted: unknown;
	const storage = new QuizStorage(normalizePluginData(null), async data => { persisted = data; });
	const go = { provider: "opencode-go" as const, baseUrl: goBaseUrl, model: "chosen" };
	const custom = { baseUrl: "https://example.com/v1", model: "custom" };
	for (const connection of [go, custom]) {
		await storage.saveConnection(connection);
		assert.deepEqual(normalizePluginData(persisted).ai, connection);
	}
});
