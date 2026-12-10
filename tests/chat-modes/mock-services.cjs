const http = require('node:http');

let searchRequests = 0;
let modelRequests = 0;

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://mock:8081');
  if (url.pathname !== '/counts') console.log('Mock request:', req.method, url.pathname);

  if (url.pathname === '/counts') {
    return send(res, 200, { searchRequests, modelRequests });
  }

  if (url.pathname === '/search') {
    searchRequests++;
    return send(res, 200, {
      query: url.searchParams.get('q') || '',
      number_of_results: 1,
      results: [{
        title: 'Synthetic public result',
        url: 'https://example.org/synthetic-result',
        content: 'This is a synthetic test result.'
      }]
    });
  }

  if (url.pathname === '/v1/responses' && req.method === 'POST') {
    modelRequests++;
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const request = JSON.parse(raw);
    const tools = (request.tools || []).map(tool => tool.name || tool.function?.name);
    console.log('Responses tools:', JSON.stringify(tools));

    const alreadySearched = (request.input || []).some(
      item => item.type === 'function_call_output'
    );
    const searchTool = tools.find(name => /web_search/i.test(name || ''));
    const output = searchTool && !alreadySearched
      ? [{
          id: 'fc_synthetic',
          type: 'function_call',
          status: 'completed',
          call_id: 'call_synthetic_search',
          name: searchTool,
          arguments: '{"query":"synthetic public weather"}'
        }]
      : [{
          id: 'msg_synthetic',
          type: 'message',
          status: 'completed',
          role: 'assistant',
          content: [{
            type: 'output_text',
            text: 'Synthetic public research response.',
            annotations: []
          }]
        }];

    const response = {
      id: 'resp_synthetic_' + modelRequests,
      object: 'response',
      created_at: Math.floor(Date.now() / 1000),
      status: 'completed',
      model: 'test-model',
      output,
      usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 }
    };
    if (!request.stream) return send(res, 200, response);

    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const events = [{
      type: 'response.created',
      response: { ...response, status: 'in_progress', output: [] }
    }];
    if (output[0].type === 'function_call') {
      const item = output[0];
      events.push(
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { ...item, status: 'in_progress', arguments: '' }
        },
        {
          type: 'response.function_call_arguments.delta',
          item_id: item.id,
          output_index: 0,
          delta: item.arguments
        },
        {
          type: 'response.function_call_arguments.done',
          item_id: item.id,
          output_index: 0,
          call_id: item.call_id,
          arguments: item.arguments
        },
        {
          type: 'response.output_item.done',
          output_index: 0,
          item
        }
      );
    }
    events.push({ type: 'response.completed', response });
    for (const event of events) {
      res.write(`event: ${event.type}\\ndata: ${JSON.stringify(event)}\\n\\n`);
    }
    res.end('data: [DONE]\\n\\n');
    return;
  }

  if (url.pathname !== '/v1/chat/completions' || req.method !== 'POST') {
    return send(res, 404, { error: 'Unknown mock route' });
  }

  modelRequests++;
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const request = JSON.parse(raw);
  const hasSearchTool = (request.tools || []).some(tool =>
    tool.function?.name === 'web_search' || tool.name === 'web_search'
  );

  const alreadySearched = (request.messages || []).some(
    message => message.role === 'tool'
  );
  const shouldCallSearch = hasSearchTool && !alreadySearched;

  if (request.stream) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
    });
    const common = {
      id: 'synthetic-completion',
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: 'test-model',
    };
    const delta = shouldCallSearch
      ? {
          role: 'assistant',
          tool_calls: [{
            index: 0,
            id: 'synthetic_search_call',
            type: 'function',
            function: {
              name: 'web_search',
              arguments: '{"query":"synthetic public weather"}'
            }
          }]
        }
      : { role: 'assistant', content: 'Synthetic response without search.' };
    const chunk = (delta, finish_reason) =>
      `data: ${JSON.stringify({
        ...common, choices: [{ index: 0, delta, finish_reason }]
      })}\\n\\n`;
    res.write(chunk(delta, null));
    res.write(chunk({}, shouldCallSearch ? 'tool_calls' : 'stop'));
    res.end('data: [DONE]\\n\\n');
    return;
  }

  const message = shouldCallSearch
    ? {
        role: 'assistant',
        content: null,
        tool_calls: [{
          id: 'synthetic_search_call',
          type: 'function',
          function: {
            name: 'web_search',
            arguments: '{"query":"synthetic public weather"}'
          }
        }]
      }
    : { role: 'assistant', content: 'Synthetic response without search.' };

  send(res, 200, {
    id: 'synthetic-completion',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'test-model',
    choices: [{
      index: 0,
      message,
      finish_reason: shouldCallSearch ? 'tool_calls' : 'stop'
    }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
  });
}).listen(8081, '0.0.0.0', () => {
  console.log('Synthetic model and search endpoints ready');
});
