import { App, Modal, Notice, Plugin, PluginSettingTab, Setting, TFile, requestUrl } from "obsidian";
import { generateQuiz, questionLabels, type Complete, type GenerationOptions } from "./ai";
import { formatCorrectAnswer } from "./evaluator";
import { parseApiBaseUrl } from "./connection";
import { conversationHeaders, getGoModels, goBaseUrl } from "./opencode-go";
import type { QuizStorage } from "./storage";
import type { AiConnection, CognitiveLevel, QuizData } from "./types";

const secretId = "omni-quiz-api-key";
const goSecretId = "omni-quiz-opencode-go-key";

export class AiSettings extends PluginSettingTab {
	private sessionKeys = new Map<string, string>();
	private readonly version: string;

	constructor(plugin: Plugin, private readonly storage: QuizStorage) {
		super(plugin.app, plugin);
		this.version = plugin.manifest.version;
	}

	private readKey(id: string): string {
		return this.app.secretStorage?.getSecret(id) ?? this.sessionKeys.get(id) ?? "";
	}

	createCompletion(): Complete {
		const headers = conversationHeaders(this.version);
		return (instruction, payload) => this.complete(instruction, payload, headers);
	}

	private async complete(instruction: string, payload: unknown, headers: ReturnType<typeof conversationHeaders>) {
		const connection = this.storage.getConnection();
		const go = connection.provider === "opencode-go";
		const baseUrl = go ? goBaseUrl : connection.baseUrl;
		const { model } = connection;
		if (!baseUrl || !model) throw new Error("请在 Omni Quiz 设置中填写 API 地址和模型名");
		const url = parseApiBaseUrl(baseUrl);
		if (!url) throw new Error("API 地址无效");
		url.pathname = url.pathname.replace(/\/+$/, "") + "/chat/completions";
		const key = this.readKey(go ? goSecretId : secretId);
		const response = await requestUrl({
			url: url.href, method: "POST", contentType: "application/json", throw: false,
			headers: headers(go, key),
			body: JSON.stringify({ model, messages: [
				{ role: "system", content: instruction },
				{ role: "user", content: JSON.stringify(payload) },
			] }),
		}).catch(() => { throw new Error("无法连接 AI 服务，请检查地址和网络后重试"); });
		if (response.status < 200 || response.status >= 300) {
			let code: unknown;
			try { code = response.json?.error?.code ?? response.json?.error?.type; } catch { /* Non-JSON error page. */ }
			const detail = typeof code === "string" && /^[\w.-]{1,80}$/.test(code) ? `（${code}）` : "";
			throw new Error(`AI 服务返回 HTTP ${response.status}${detail}，请检查连接设置后重试`);
		}
		try {
			const content: unknown = response.json?.choices?.[0]?.message?.content;
			if (typeof content !== "string") throw new Error();
			return JSON.parse(content.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, "$1"));
		} catch { throw new Error("模型未返回有效 JSON，请重试或更换模型"); }
	}

	display(): void {
		const saved = this.storage.getConnection();
		this.displayConnection(saved.provider === "opencode-go" || (!saved.baseUrl && !saved.model));
	}

	private displayConnection(go: boolean): void {
		const root = this.containerEl;
		root.empty();
		root.addClass("quiz-container");
		const saved = this.storage.getConnection();
		const connection: AiConnection = go === (saved.provider === "opencode-go")
			? saved : { baseUrl: "", model: "" };
		const id = go ? goSecretId : secretId;
		let key = this.readKey(id);
		new Setting(root).setName("AI 服务").addDropdown(menu => menu
			.addOptions({ go: "OpenCode Go", custom: "自定义兼容服务" })
			.setValue(go ? "go" : "custom").onChange(value => this.displayConnection(value === "go")));
		if (go) {
			connection.provider = "opencode-go";
			connection.baseUrl = goBaseUrl;
		} else {
			new Setting(root).setName("API 基础地址").addText(field =>
			field.setPlaceholder("https://api.example.com/v1").setValue(connection.baseUrl)
				.onChange(value => { connection.baseUrl = value.trim(); }));
			new Setting(root).setName("模型名").addText(field =>
			field.setValue(connection.model).onChange(value => { connection.model = value.trim(); }));
		}
		let onKeyChange = () => {};
		new Setting(root).setName("API Key")
			.setDesc(this.app.secretStorage ? "使用 Obsidian 密钥存储。" : "当前 Obsidian 版本仅在本次运行中保留密钥。")
			.addText(field => {
				field.inputEl.type = "password";
				field.setValue(key).onChange(value => { key = value.trim(); onKeyChange(); });
			});
		const modelSetting = go ? new Setting(root).setName("聊天模型") : null;
		const save = new Setting(root);
		save.addButton(button => button.setButtonText("保存连接").onClick(async () => {
			try {
				if (go && (!key || !connection.model)) return;
				if (!go && connection.baseUrl && !parseApiBaseUrl(connection.baseUrl)) throw new Error();
				if (this.app.secretStorage) this.app.secretStorage.setSecret(id, key);
				else this.sessionKeys.set(id, key);
				await this.storage.saveConnection(connection);
				new Notice("AI 连接设置已保存");
			} catch { new Notice("保存失败，请检查 API 基础地址并重试"); }
		}));
		if (!modelSetting) return;
		let revision = 0;
		let timer: number | undefined;
		const win = root.ownerDocument.defaultView;
		const current = (version: number) => version === revision && modelSetting.settingEl.isConnected;
		modelSetting.addDropdown(menu => {
			const load = async () => {
				win?.clearTimeout(timer);
				const version = ++revision;
				if (!key) return;
				modelSetting.setDesc("正在读取模型…");
				try {
					const models = await getGoModels(key, requestUrl);
					if (!current(version)) return;
					menu.selectEl.empty();
					for (const [model, label] of models) menu.addOption(model, label);
					if (!models.has(connection.model)) connection.model = menu.getValue();
					menu.setValue(connection.model).setDisabled(false);
					modelSetting.setDesc(`已读取 ${models.size} 个聊天模型`);
					save.setDisabled(false);
				} catch (error) {
					if (current(version)) modelSetting.setDesc(error instanceof Error ? error.message : "读取失败，请重试");
				}
			};
			menu.onChange(value => { connection.model = value; });
			if (connection.model && key) menu.addOption(connection.model, connection.model);
			else menu.setDisabled(true);
			save.setDisabled(!key || !connection.model);
			onKeyChange = () => {
				++revision;
				win?.clearTimeout(timer);
				connection.model = "";
				menu.selectEl.empty();
				menu.setDisabled(true);
				save.setDisabled(true);
				modelSetting.setDesc(key ? "等待读取模型…" : "输入 Key 后自动读取");
				if (key) timer = win?.setTimeout(() => {
					if (modelSetting.settingEl.isConnected) void load();
				}, 600);
			};
			modelSetting.addButton(refresh => refresh.setButtonText("读取模型").onClick(load));
			if (key) void load();
			else modelSetting.setDesc("输入 Key 后自动读取");
		});
	}
}

export class GenerateQuizModal extends Modal {
	private active = false;

	constructor(app: App, private file: TFile, private material: string, private materialScope: string, private ai: Complete) {
		super(app);
	}

	onOpen(): void {
		this.active = true;
		const root = this.contentEl;
		root.addClass("quiz-container");
		root.createEl("h2", { text: "从笔记生成测验" });
		root.createEl("p", { text: `发送给 AI 的材料：${this.file.basename} · ${this.materialScope}（${this.material.length} 字符）` });
		const options: GenerationOptions = { count: 5, types: [], min: "L1", max: "L4" };
		new Setting(root).setName("题数").addText(field => {
			field.inputEl.type = "number";
			field.inputEl.min = "1";
			field.setValue("5").onChange(value => { options.count = Number(value); });
		});
		for (const type of Object.keys(questionLabels) as Array<keyof typeof questionLabels>) {
			options.types.push(type);
			new Setting(root).setName(questionLabels[type]).addToggle(toggle =>
				toggle.setValue(true).onChange(on => {
					options.types = options.types.filter(item => item !== type);
					if (on) options.types.push(type);
				}));
		}
		for (const bound of ["min", "max"] as const) {
			new Setting(root).setName(bound === "min" ? "最低认知等级" : "最高认知等级").addDropdown(menu =>
				menu.addOptions({ L1: "L1", L2: "L2", L3: "L3", L4: "L4" }).setValue(options[bound])
					.onChange(value => { options[bound] = value as CognitiveLevel; }));
		}
		const status = root.createDiv({ attr: { role: "status" } });
		new Setting(root).addButton(button => button.setButtonText("生成预览").setCta().onClick(async () => {
			button.setDisabled(true);
			root.setAttr("aria-busy", "true");
			status.setText("正在生成…");
			try {
				const result = await generateQuiz(this.ai, this.material, { ...options, types: [...options.types] });
				if (this.active) this.preview(result.quiz, result.reason);
			} catch (error) {
				status.setText(error instanceof Error ? error.message : "生成失败，请重试");
				button.setDisabled(false);
			} finally {
				root.removeAttribute("aria-busy");
			}
		}));
	}

	private preview(quiz: QuizData, reason: string): void {
		const root = this.contentEl;
		root.empty();
		root.createEl("h2", { text: quiz.title });
		if (reason) root.createEl("p", { text: `已生成 ${quiz.questions.length} 题。${reason}` });
		for (const [index, q] of quiz.questions.entries()) {
			root.createEl("h3", { text: `${index + 1}. ${q.question}` });
			if ("options" in q) for (const option of q.options) root.createDiv({ text: `${option.id}. ${option.text}` });
			root.createDiv({ text: `参考答案：${formatCorrectAnswer(q)}` });
			if (q.type === "short_answer") for (const point of q.rubric) root.createDiv({ text: `评分要点：${point}` });
			if (q.explanation) root.createDiv({ text: q.explanation });
		}
		new Setting(root).addButton(button => button.setButtonText("保存测验笔记").setCta().onClick(async () => {
			button.setDisabled(true);
			const folder = this.file.parent;
			if (!folder) { new Notice("找不到原笔记目录"); button.setDisabled(false); return; }
			const prefix = (folder.isRoot() ? "" : folder.path + "/") + this.file.basename + "-测验";
			let path = prefix + ".md";
			for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = prefix + "-" + n + ".md";
			try {
				const saved = await this.app.vault.create(path, "```quiz\n" + JSON.stringify(quiz, null, 2) + "\n```\n");
				this.close();
				new Notice(`已保存 ${saved.path}`);
			} catch { new Notice("创建笔记失败，请重试"); button.setDisabled(false); }
		}));
	}

	onClose(): void {
		this.active = false;
		this.contentEl.empty();
	}
}
