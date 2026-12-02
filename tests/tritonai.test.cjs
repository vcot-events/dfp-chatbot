const test = require('node:test');
const assert = require('node:assert/strict');
test('Gateway adapter authenticates server-side and validates structured output', async()=>{
 const {interpret}=await import('../server/tritonai.mjs');
 let request;
 const result=await interpret('what is u',{}, {key:'test-only',model:'approved-test-model',fetcher:async(url,options)=>{
 request={url,options};return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({intent:'identity',program:null,needsConfirmation:false})}}]})};
 }});
 assert.equal(result.intent,'identity');
 assert.equal(request.url,'https://tritonai-api.ucsd.edu/v1/chat/completions');
 assert.equal(request.options.headers.Authorization,'Bearer test-only');
 assert.equal(JSON.parse(request.options.body).model,'approved-test-model');
});
test('Gateway rejects model prose, invalid labels, extra fields and provider failures',async()=>{
 const {interpret,validate}=await import('../server/tritonai.mjs');
 for(const value of [{intent:'eligible',program:'staff',needsConfirmation:false},{intent:'identity',program:'race',needsConfirmation:false},{intent:'identity',program:null,needsConfirmation:false,text:'unapproved prose'}]) assert.throws(()=>validate(value));
 await assert.rejects(interpret('hi',{}, {key:'test',model:'test',fetcher:async()=>({ok:false})}));
 await assert.rejects(interpret('hi',{}, {key:'',model:'test'}));
});
test('AI labels select identical published requirements without identity decisions',()=>{
 const {setup}=require('./helpers.cjs');const {run}=setup();
 const reply=run('interpretedReply({engine:"tritonai",intent:"requirements",program:"staff",needsConfirmation:false})');
 assert.match(reply.text,/does not assess individual eligibility/);
 assert.throws(()=>run('interpretedReply({engine:"tritonai",intent:"eligible",program:"staff",needsConfirmation:false})'));
});
