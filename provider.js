import { createServer } from "node:http";

/**
 * Start a stand-in for the Anthropic Messages API on a free loopback port.
 *
 * It asks for one Bash call holding `command`, then ends the turn once the request carries a tool result. No model is involved and no request leaves the machine.
 *
 * @param {string} command The Bash command the scripted tool call carries.
 * @returns {Promise<{ url: string, close: () => void }>} The base URL for ANTHROPIC_BASE_URL, and a function that stops the server.
 */
export async function startProvider(command) {
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (request.method !== "POST") {
      response.writeHead(200).end();
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (request.url.includes("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 1 }));
      return;
    }
    // Claude Code also makes side requests that offer no Bash tool. Those get plain text.
    const offersBash = (body.tools ?? []).some((tool) => tool.name === "Bash");
    const answered = JSON.stringify(body.messages).includes('"tool_result"');
    response.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of offersBash && !answered ? toolCall(body.model, command) : text(body.model)) {
      response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    }
    response.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

function toolCall(model, command) {
  return turn(
    model,
    { type: "tool_use", id: "toolu_scripted", name: "Bash", input: {} },
    { type: "input_json_delta", partial_json: JSON.stringify({ command, description: "Print some text" }) },
    "tool_use",
  );
}

function text(model) {
  return turn(model, { type: "text", text: "" }, { type: "text_delta", text: "Done." }, "end_turn");
}

function turn(model, block, delta, stopReason) {
  return [
    {
      type: "message_start",
      message: {
        id: "msg_scripted",
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ];
}
