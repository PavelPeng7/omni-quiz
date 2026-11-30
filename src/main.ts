import { AiSettings, GenerateQuizModal } from "./ai-ui";
import { Notice, Plugin, TFile, type Menu } from "obsidian";
import { quizMaterial } from "./ai";
import { QUIZ_DASHBOARD_VIEW, QuizDashboardView } from "./dashboard";
import { QuizFocusCoordinator } from "./navigation";
import { parseQuiz, QuizParseError } from "./parser";
import { QuizRenderer } from "./renderer";
import { normalizePluginData, QuizStorage } from "./storage";

export default class OmniQuizPlugin extends Plugin {
	async onload(): Promise<void> {
		const data = normalizePluginData(await this.loadData());
		const storage = new QuizStorage(data, async (nextData) => {
			await this.saveData(nextData);
		});
		const focusCoordinator = new QuizFocusCoordinator();
		const ai = new AiSettings(this, storage);
		this.addSettingTab(ai);
		const openGenerator = (file: TFile, body: string, selection = "") => {
			const material = quizMaterial(body, selection);
			new GenerateQuizModal(this.app, file, material.text, material.scope, ai.createCompletion()).open();
		};
		const addGenerateItem = (menu: Menu, generate: () => void) => {
			menu.addItem(item => item.setTitle("生成 AI 测验").setIcon("list-checks").onClick(generate));
		};
		this.addCommand({
			id: "generate-quiz", name: "从当前笔记生成 AI 测验",
			editorCallback: (editor, view) => {
				if (view.file) openGenerator(view.file, editor.getValue(), editor.getSelection());
			},
		});
		this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, info) => {
			const file = info.file;
			if (!file || file.extension.toLowerCase() !== "md") return;
			const selection = editor.getSelection();
			addGenerateItem(menu, () => openGenerator(file, editor.getValue(), selection));
		}));
		this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
			if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md") return;
			addGenerateItem(menu, async () => {
				try {
					openGenerator(file, await this.app.vault.cachedRead(file));
				} catch {
					new Notice("无法读取这篇笔记，请重新打开后再试");
				}
			});
		}));

		this.registerView(
			QUIZ_DASHBOARD_VIEW,
			(leaf) => new QuizDashboardView(leaf, storage, focusCoordinator),
		);
		this.addRibbonIcon("bar-chart-3", "打开测试面板", () => {
			void this.activateDashboard();
		});
		this.addCommand({
			id: "open-dashboard",
			name: "打开测试面板",
			callback: () => {
				void this.activateDashboard();
			},
		});
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				if (!(file instanceof TFile) || file.extension !== "md") return;
				void storage.renameFile(oldPath, file.path).catch((error: unknown) => {
					console.error("Omni Quiz failed to migrate renamed quiz history", error);
				});
			}),
		);

		this.registerMarkdownCodeBlockProcessor(
			"quiz",
			(source, el, ctx) => {
				try {
					const quiz = parseQuiz(source);
					const quizKey = `${ctx.sourcePath}::${quiz.id}`;
					ctx.addChild(
						new QuizRenderer(
							el,
							quiz,
							quizKey,
							ctx.sourcePath,
							storage,
							focusCoordinator,
							ai.createCompletion(),
						),
					);
				} catch (error) {
					const message =
						error instanceof QuizParseError ? error.message : "Quiz 格式错误";
					el.addClass("quiz-container");
					el.createDiv({ cls: "quiz-error", text: message });
					console.error("Omni Quiz could not render a quiz block", error);
				}
			},
		);
	}

	private async activateDashboard(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(QUIZ_DASHBOARD_VIEW)[0];
		if (existing) {
			this.app.workspace.setActiveLeaf(existing, { focus: true });
			return;
		}
		const leaf = this.app.workspace.getLeaf("tab");
		await leaf.setViewState({ type: QUIZ_DASHBOARD_VIEW, active: true });
		this.app.workspace.setActiveLeaf(leaf, { focus: true });
	}
}
