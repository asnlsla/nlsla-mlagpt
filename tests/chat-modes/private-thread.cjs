const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { MongoClient } = require('mongoose').mongo;

async function post(path, body, token) {
  return fetch('http://127.0.0.1:3080' + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
}

async function main() {
  const email = 'mode-test@example.org';
  const password = 'Synthetic-' + randomUUID();
  const registration = await post('/api/auth/register', {
    name: 'Mode Test', username: 'mode_test', email, password, confirm_password: password,
  });
  assert.ok(registration.ok, `Registration returned HTTP ${registration.status}`);

  const client = new MongoClient(process.env.MONGO_URI);
  try {
    await client.connect();
    const db = client.db();
    const users = db.collection('users');
    const user = await users.findOne({ email });
    assert.ok(user, 'Synthetic account was not created');
    await users.updateOne({ _id: user._id }, { $set: { emailVerified: true } });

    const login = await post('/api/auth/login', { email, password });
    assert.equal(login.status, 200, `Login returned HTTP ${login.status}`);
    const { token } = await login.json();
    assert.ok(token, 'Login did not issue a token');

    const conversationId = randomUUID();
    const owner = String(user._id);
    await db.collection('conversations').insertOne({
      conversationId, user: owner, title: 'Synthetic private thread',
      spec: 'private-chat', messages: [], createdAt: new Date(), updatedAt: new Date(),
    });
    const key = { tenant: String(user.tenantId ?? ''), user: owner, conversation: conversationId };
    const modes = db.collection('nlsgpt_conversation_modes');
    await modes.insertOne({ _id: key, mode: 'private-chat' });

    const reply = await post('/api/agents/chat', {
      conversationId, endpoint: 'Mock Model', endpointType: 'custom', model: 'test-model',
      spec: 'web-research', text: 'Find a public weather report.',
    }, token);
    const raw = await reply.text();
    console.log('Chat response:', reply.status,
      reply.headers.get('content-type'), raw.slice(0, 700));
    const body = (() => { try { return JSON.parse(raw); } catch { return {}; } })();
    assert.equal(reply.status, 409, `Chat returned HTTP ${reply.status}, code ${body.code ?? 'absent'}`);
    assert.equal(body.code, 'CONVERSATION_MODE_MISMATCH');
    assert.equal((await modes.findOne({ _id: key })).mode, 'private-chat');
    console.log('PASS: chat route rejected Web Research and kept the thread private');
    const before = await modes.countDocuments({ '_id.user': owner });
    const fresh = await post('/api/agents/chat', {
      conversationId: 'new',
      endpoint: 'Mock Model',
      endpointType: 'custom',
      model: 'test-model',
      spec: 'web-research',
      text: 'Synthetic public research request.',
    }, token);
    const freshBody = await fresh.text();
    console.log('Fresh chat:', fresh.status, freshBody.slice(0, 500));

    try {
      const started = JSON.parse(freshBody);
      if (started.streamId) {
        const stream = await fetch(
          'http://127.0.0.1:3080/api/agents/chat/stream/' +
            encodeURIComponent(started.streamId) +
            '?generationCreatedAt=' + encodeURIComponent(started.generationCreatedAt),
          {
            headers: {
              Authorization: `Bearer ${token}`,
              'User-Agent': 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36',
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        const streamText = await stream.text();
        console.log('Generation stream:', stream.status,
          streamText.slice(-3500));
      }
    } catch (error) {
      console.log('Generation stream diagnostic:', error.name, error.message);
    }

    let counts;
    for (let attempt = 0; attempt < 40; attempt++) {
      counts = await fetch('http://modes-mock:8081/counts', {
        signal: AbortSignal.timeout(2000),
      }).then(r => r.json());
      if (counts.modelRequests > 0 && counts.searchRequests > 0) break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    console.log('Mock calls after bounded wait:', JSON.stringify(counts));
    assert.ok(counts.modelRequests > 0, 'The fresh chat did not reach the mock model');
    assert.ok(counts.searchRequests > 0, 'Web Research did not reach mock search');

    const research = await modes.find({
      '_id.user': owner,
      mode: 'web-research',
    }).toArray();
    assert.equal(research.length, 1, 'New Web Research chat was not bound');
    assert.equal(
      await modes.countDocuments({ '_id.user': owner }),
      before + 1,
      'Unexpected number of conversation modes'
    );
    console.log('PASS: new Web Research chat received its own mode');

    const callsBeforeDenial = await fetch('http://modes-mock:8081/counts')
      .then(r => r.json());
    const unconfirmed = await post('/api/agents/chat', {
      conversationId: 'new',
      endpoint: 'Mock Model',
      endpointType: 'custom',
      model: 'test-model',
      spec: 'web-research',
      text: 'Summarize the synthetic attachment.',
      files: [{
        file_id: 'synthetic-confirmation-test',
        filename: 'synthetic.txt',
        filepath: '/tmp/synthetic.txt',
        type: 'text/plain',
      }],
    }, token);
    const rejection = await unconfirmed.json();
    assert.equal(unconfirmed.status, 428, JSON.stringify(rejection));
    assert.equal(rejection.code, 'WEB_RESEARCH_FILE_CONFIRMATION_REQUIRED');
    const callsAfterDenial = await fetch('http://modes-mock:8081/counts')
      .then(r => r.json());
    assert.deepEqual(callsAfterDenial, callsBeforeDenial,
      'Rejected attachment reached the model or search service');
    console.log('PASS: unconfirmed Web Research attachment was rejected before external calls');


  } finally {
    await client.close();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
