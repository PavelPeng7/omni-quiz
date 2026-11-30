// Run once per desktop acceptance pass. Set the test vault's API base to the printed URL.
import { createServer } from "node:http";

const stages = ["prepare", "perform", "review"];
const quiz = {
	schemaVersion: 2, id: "cycle", title: "Study cycle", mode: "standard",
	questions: [
		{ type: "true_false", id: "q1", level: "L1", question: "Review is a stage.", answer: true },
		{ type: "short_answer", id: "q2", level: "L1", question: "List the stages.",
			referenceAnswer: "Prepare, perform, review.", rubric: stages },
	],
};
let gradingRequests = 0;
const server = createServer(async (request, response) => {
	if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
		response.writeHead(404).end();
		return;
	}
	try {
		let body = "";
		for await (const chunk of request) body += chunk;
		const payload = JSON.parse(JSON.parse(body).messages[1].content);
		let result;
		if ("material" in payload) {
			if (payload.material !== "A cycle has three stages: prepare, perform, review.") {
				response.writeHead(400).end("Unexpected selection");
				return;
			}
			result = { quiz };
		} else {
			gradingRequests++;
			if (gradingRequests === 1) {
				request.socket.destroy();
				return;
			}
			result = { matches: gradingRequests === 2 ? [true] : stages.map(stage => payload.answer.includes(stage)) };
		}
		response.writeHead(200, { "Content-Type": "application/json" });
		response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
	} catch {
		response.writeHead(400).end();
	}
});
server.listen(0, "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}/v1`));
