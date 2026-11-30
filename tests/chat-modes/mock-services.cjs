const http = require('node:http');

let searchRequests = 0;
let modelRequests = 0;

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://mock:8081');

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

  if (request.stream) {
    return send(res, 422, {
      error: 'Streaming request received; mock streaming support is needed'
    });
  }

  const message = hasSearchTool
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
      finish_reason: hasSearchTool ? 'tool_calls' : 'stop'
    }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
  });
}).listen(8081, '0.0.0.0', () => {
  console.log('Synthetic model and search endpoints ready');
});
