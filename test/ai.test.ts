import assert from "node:assert/strict";
import test from "node:test";
import { generateQuiz, gradeAnswer, quizMaterial, type GenerationOptions } from "../src/ai";
import { normalizePluginData, QuizStorage } from "../src/storage";
import { inferenceError } from "../src/connection";
import type { QuizData, ShortAnswerQuestion } from "../src/types";

const question: ShortAnswerQuestion = {
	id: "q2", type: "short_answer", level: "L2", question: "解释过程",
	referenceAnswer: "甲乙丙", rubric: ["甲", "乙", "丙"],
};
const options: GenerationOptions = { count: 5, types: ["short_answer"], min: "L1", max: "L3" };
const quiz: QuizData = { schemaVersion: 2, id: "sample", title: "测验", mode: "standard", questions: [question] };

test("HTTP errors show the model and the provider's explanation even without a code", () => {
	for (const text of ['{"error":{"message":"Model unavailable"}}', '{"message":"Model unavailable"}',
		'{"error":"Model unavailable"}', "Model unavailable"]) {
		assert.equal(inferenceError(400, text, "example", ""), "HTTP 400 · example：Model unavailable");
	}
	assert.equal(inferenceError(400, '{"error":{"type":"BadRequest","message":"Rejected abc-123"}}', "example", "abc-123"),
		"HTTP 400 · example（BadRequest）：Rejected [已隐藏]");
	for (const text of ["", "<html>Gateway</html>", '{"payload":"note contents"}']) {
		assert.match(inferenceError(400, text, "example", ""), /未提供具体原因/);
	}
});

test("editor selections take precedence and file generation uses only the Markdown body", () => {
	const body = "\uFEFF---\r\ntags: [private]\r\n---\r\n第一段\n---\n第二段";
	assert.deepEqual(quizMaterial(body, " 第二段 "), { text: "第二段", scope: "选区" });
	assert.deepEqual(quizMaterial(body), { text: "第一段\n---\n第二段", scope: "正文" });
	assert.deepEqual(quizMaterial("---\n---\n正文\n---\n结尾", " "), { text: "正文\n---\n结尾", scope: "正文" });
});

test("connection settings reject credentials embedded in URLs before persisting", async () => {
	let writes = 0;
	const storage = new QuizStorage(normalizePluginData(null), async () => { writes++; });
	for (const baseUrl of ["https://user:password@example.com", "https://example.com/v1?key=test"]) {
		const ai = { baseUrl, model: "mock" };
		await assert.rejects(async () => storage.saveConnection(ai));
		assert.equal(normalizePluginData({ schemaVersion: 2, quizzes: {}, ai }).ai, undefined);
	}
	assert.equal(writes, 0);
	assert.equal(storage.getConnection().baseUrl, "");
});

test("generation validates the requested range, type and rubric before preview", async () => {
	const complete = async () => ({ quiz, reason: "材料只支持一道题" });
	const result = await generateQuiz(complete, "笔记", options);
	assert.equal(result.reason, "材料只支持一道题");
	assert.deepEqual(result.quiz.difficulty, { min: "L2", max: "L2" });
	await assert.rejects(generateQuiz(complete, "笔记", { ...options, min: "L3" }));
	await assert.rejects(generateQuiz(complete, "笔记", { ...options, types: ["single"] }));
	for (const rubric of [[], [""], ["A", " A "]]) {
		await assert.rejects(generateQuiz(async () => ({ quiz: { ...quiz, questions: [{ ...question, rubric }] } }), "笔记", options));
	}
});

test("grading transmits only this question and rejects incomplete or non-boolean matches", async () => {
	const matches = await gradeAnswer(async (_, payload) => {
		assert.deepEqual(payload, { question: question.question, referenceAnswer: question.referenceAnswer, rubric: question.rubric, answer: "甲乙" });
		return { matches: [true, true, false] };
	}, question, "甲乙");
	assert.deepEqual(matches, [true, true, false]);
	for (const invalid of [[true], [true, true, "false"], null]) {
		await assert.rejects(gradeAnswer(async () => ({ matches: invalid }), question, "甲乙"));
	}
});

test("generation rejects a quoted boolean before the quiz can be saved", async () => {
	const invalid = { id: "q1", type: "true_false", level: "L1", question: "判断", answer: "true" };
	await assert.rejects(generateQuiz(async () => ({ quiz: { ...quiz, questions: [invalid] } }),
		"笔记", { ...options, count: 1, types: ["true_false"] }), /布尔值/);
});

test("partial credit survives reload, weights questions equally and preserves first-attempt accuracy", async () => {
	let snapshot: unknown;
	const storage = new QuizStorage(normalizePluginData(null), async data => { snapshot = data; });
	const mixed: QuizData = { ...quiz, questions: [{ id: "q1", question: "判断", type: "true_false", level: "L1", answer: true }, question] };
	const key = "note.md::sample";
	const session = storage.getOrCreateCurrentSession(key, quiz.id, "note.md");
	await storage.saveConnection({ baseUrl: "https://example.com/v1", model: "mock" });
	await storage.saveQuestionAttempt(key, session.id, "q1", true, true, 1);
	await storage.saveQuestionAttempt(key, session.id, "q2", "甲乙", false, 2, [true, true, false]);
	const restored = new QuizStorage(normalizePluginData(snapshot), async () => {});
	assert.equal(restored.getConnection().model, "mock");
	assert.equal(restored.getStatistics(key, session.id, mixed).scorePercent, 83);
	await restored.saveQuestionAttempt(key, session.id, "q2", "甲乙丙", true, 3, [true, true, true]);
	assert.equal(restored.getStatistics(key, session.id, mixed).firstAccuracy, 50);
	assert.equal(restored.getStatistics(key, session.id, mixed).scorePercent, 100);
	assert.deepEqual(restored.getAttempts(key, session.id, "q2")[0].matches, [true, true, false]);
	const damaged = normalizePluginData(snapshot);
	const partial = damaged.quizzes[key].sessions[0].answers.q2[0];
	partial.matches = [];
	assert.equal(normalizePluginData(damaged).quizzes[key].sessions[0].answers.q2, undefined);
});
