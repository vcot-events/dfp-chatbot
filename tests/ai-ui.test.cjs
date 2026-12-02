const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setup}=require('./helpers.cjs');
function ai(fetcher){return setup({DFP_AI_ENDPOINT:'https://backend.example/api/interpret',URL,location:{href:'https://akshetha.github.io/dfp-chatbot/'},AbortController,setTimeout,clearTimeout,fetch:fetcher});}
const success=(intent='identity',needsConfirmation=false)=>({ok:true,json:async()=>({engine:'tritonai',intent,program:null,needsConfirmation})});
test('AI understands through provider labels rather than the local word matcher',async()=>{
 let request;const {run}=ai(async(url,options)=>{request=JSON.parse(options.body);return success();});
 await run('sendAI("what is u",state.correctionId)');
 assert.equal(request.message,'what is u');
 assert.equal(run('state.busy'),false);
});
test('uncertain AI interpretations wait for Yes and do not call the model again',async()=>{
 let calls=0;const {run,elements}=ai(async()=>{calls++;return success('identity',true);});
 await run('sendAI("who r",state.correctionId)');
 assert.equal(elements.suggestions.children[0].textContent,'Yes');
 assert.equal(elements.suggestions.children[1].textContent,'No');
 assert.equal(run('state.pendingCorrection.reply.text'),run('REPLIES.identity'));
 elements.suggestions.children[0].listeners.click[0]();
 assert.equal(calls,1);assert.equal(run('state.pendingCorrection'),null);
});
test('No declines the proposed AI interpretation',async()=>{
 const {run,elements}=ai(async()=>success('identity',true));
 await run('sendAI("who r",state.correctionId)');
 elements.suggestions.children[1].listeners.click[0]();
 assert.equal(run('state.pendingCorrection'),null);
 const last=elements.thread.children.at(-1).children[1].children[1];
 assert.equal(last.innerHTML,run('formatMarkdown(REPLIES.rephrase)'));
});
test('reset discards late AI responses even when the transport ignores abort',async()=>{
 let resolve;const {run,elements}=ai(()=>new Promise(r=>resolve=r));
 const pending=run('sendAI("what is u",state.correctionId)');
 run('resetChat()');resolve(success());await pending;
 assert.equal(elements.thread.children.length,1);
 assert.equal(run('state.busy'),false);
});
test('provider failure is explicit and never silently uses a local answer',async()=>{
 const {run,elements}=ai(async()=>({ok:false}));
 await run('sendAI("what is u",state.correctionId)');
 assert.match(elements.thread.children.at(-1).children[1].children[1].innerHTML,/AI connection is unavailable/);
 assert.equal(run('state.busy'),false);
});
