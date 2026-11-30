// Run in the test vault's Obsidian developer console after the first valid partial answer.
// This exercises the rendered session before completion and again after a same-session retry.
(async () => {
	const view = app.workspace.activeLeaf.view;
	const root = view.containerEl;
	const quiz = root.querySelector(".quiz-container");
	if (quiz?.querySelector(".quiz-header h3")?.textContent !== "Study cycle" ||
		view.file?.basename !== "Material-测验") throw Error("Open the generated acceptance fixture first");
	const short = () => quiz.querySelector('.quiz-question[data-question-id="q2"]');
	function expectText(element, text) {
		if (!element?.textContent.includes(text)) throw Error(`Expected "${text}" in "${element?.textContent}"`);
	}
	expectText(quiz.querySelector(".quiz-summary"), "本次得分：83%");
	expectText(quiz.querySelector(".quiz-stats"), "首次正确率：50%");
	expectText(short(), "遗漏 · review");
	expectText(short(), "本次尝试：1");
	short().querySelector(".quiz-retry").click();
	const input = short().querySelector("textarea");
	input.value = "prepare, perform, review";
	input.dispatchEvent(new input.ownerDocument.defaultView.Event("input", { bubbles: true }));
	short().querySelector(".quiz-submit").click();
	for (let i = 0; i < 100 && !short().querySelector(".quiz-result"); ++i) {
		await new Promise(resolve => setTimeout(resolve, 50));
	}
	expectText(short(), "命中 3/3");
	expectText(short(), "本次尝试：2");
	expectText(quiz.querySelector(".quiz-summary"), "本次得分：100%");
	expectText(quiz.querySelector(".quiz-stats"), "首次正确率：50%");
	console.log("Desktop same-session score regression passed");
})();
