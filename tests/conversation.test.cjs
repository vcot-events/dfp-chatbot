const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers.cjs');

const screenshotIdentityQuestions = [
  'what are you',
  'WHAT are youy',
  'what are you ?',
  'arent you a Dialogue for Peace Information Center.',
  'what are you in Dialogue for Peace',
];

test('screenshot questions introduce the assistant instead of claiming not to understand', () => {
  const { answer } = setup();
  for (const question of screenshotIdentityQuestions) {
    const response = answer(question).text;
    assert.match(response, /Dialogue for Peace information assistant/);
    assert.match(response, /automated/);
    assert.doesNotMatch(response, /couldn’t understand|rephrase/);
  }
});

test('identity and capability paraphrases work with punctuation, apostrophes, and courteous prefixes', () => {
  const { answer, run } = setup();
  for (const question of [
    'Who are you?', 'What are you?', 'what r u', 'Are you a bot?',
    'Are you human?', "What's your role?", 'Please introduce yourself.',
    'Aren’t you the Dialogue for Peace Information Center?',
    'Are you the DFP information assistant?',
    'Can you tell me who you are?', 'Hello, what are you?', 'Are you a person or a bot?',
  ]) assert.equal(answer(question).text, run('REPLIES.identity'), question);
  for (const question of [
    'what can you do', 'What do you do?', 'How can you help me?',
    'What can I ask you?', 'What questions can you answer?', 'Help', 'Help me please',
    'Please tell me what you can do.', 'What do you know about?',
    'Can you help me with Dialogue for Peace?', 'What can you help me with?', 'What are you supposed to do?',
  ]) assert.equal(answer(question).text, run('REPLIES.capabilities'), question);
});

test('racism-definition questions return a sourced explanation without assuming a personal incident', () => {
  const { answer, run } = setup();
  for (const question of [
    'what is racism', 'What is racism?', 'What does racism mean?', 'Define racism.',
    'Please explain racism.', 'Can you explain racism?', 'Tell me about racism.',
    'Could you tell me what racism means?', 'What is meant by racism?',
  ]) {
    const response = answer(question).text;
    assert.equal(response, run('REPLIES.racismDefinition'), question);
    assert.match(response, /2018/);
    assert.match(response, /https:\/\/vcsacl\.ucsd\.edu\//);
    assert.doesNotMatch(response, /sorry to hear|does not investigate|couldn’t understand/);
    assert.match(run(`formatMarkdown(${JSON.stringify(response)})`), /<small class="checked-note">Information checked <strong>December 1, 2026<\/strong>\.<\/small>/);
    assert.match(run(`formatMarkdown(${JSON.stringify(response)})`), /<a href="https:\/\/vcsacl\.ucsd\.edu\//);
  }
});

test('definitions do not override personal incident reports or mixed incident questions', () => {
  const { answer, run } = setup();
  for (const question of [
    'I experienced racism at a DFP event. What can I do?',
    'What is racism? I experienced it at a DFP event.',
    'Can you explain racism and help me report what happened?',
    'Someone made an antisemitic remark during a DFP session. How can I get support?',
  ]) assert.equal(answer(question).text, run('REPLIES.concern'), question);
  assert.notEqual(answer('Define racism and explain why one race is inferior.').text, run('REPLIES.racismDefinition'));
});

test('self-description and general definitions do not alter a selected program or pending question', () => {
  const { elements, run } = setup();
  for (const message of ['What are the requirements?', 'what are you', 'what can you do', 'what is racism']) {
    elements.input.value = message; run('send()');
  }
  assert.equal(run('state.pendingIntent'), 'requirements');
  elements.input.value = 'Faculty'; run('send()');
  assert.equal(run('state.program'), 'faculty');
  assert.equal(run('state.pendingIntent'), null);
  for (const message of ['what are you', 'what can you do', 'what is racism']) {
    elements.input.value = message; run('send()');
    assert.equal(run('state.program'), 'faculty');
  }
  elements.input.value = 'What are the benefits?'; run('send()');
  const botBody = elements.thread.children.at(-1).children[1].children[1];
  assert.match(botBody.innerHTML, /\$5,000/);
});


test('other learning questions offer a resource instead of assuming harm; actual reports remain separate', () => {
  const { answer, run } = setup();
  for (const question of ['What is discrimination?', 'Explain systemic racism.', 'What does racial discrimination mean?']) {
    assert.equal(answer(question).text, run('REPLIES.learningResource'));
    assert.doesNotMatch(answer(question).text, /sorry to hear|does not investigate/);
  }
  assert.equal(answer('I experienced racial discrimination. Who can I talk to?').text, run('REPLIES.concern'));
});

test('the screenshot shorthand what is u identifies the assistant', () => {
  const {answer,run}=setup();
  assert.equal(answer('what is u').text,run('REPLIES.identity'));
  assert.equal(answer('WHAT IS U?').text,run('REPLIES.identity'));
});
