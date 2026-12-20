// خادم محلي يحاكي Vercel + "Anthropic" وهمي للاختبار فقط
const http=require('http'),fs=require('fs'),path=require('path');
const P=process.argv[2]||process.cwd();let mode='ok';const calls=[];
const up=http.createServer((q,r)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>{const j=JSON.parse(b);calls.push({key:q.headers['x-api-key'],tools:!!j.tools,model:j.model,msg:j.messages[0].content});
 if(mode=='401'){r.writeHead(401);return r.end('{"error":"invalid x-api-key"}')}
 if(mode=='429'){r.writeHead(429);return r.end('{}')}
 if(mode=='500'){r.writeHead(500);return r.end('{}')}
 if(mode=='slow')return;
 if(mode=='notool'&&j.tools){r.writeHead(400);return r.end('{"error":"tool not enabled"}')}
 const sys=j.system||'';let out;
 if(j.max_tokens==1)out='pong';
 else if(sys.includes('محلل تحقق'))out=JSON.stringify({summary:'ملخص',claims:[{text:'ادعاء مؤكد برابط',status:'confirmed',reason:'سبب',sources:['GCAM'],source_urls:['https://gcam.gov.sa/x','https://fake.example/invented']},{text:'ادعاء مؤكد بلا رابط',status:'confirmed',reason:'سبب',sources:['x'],source_urls:['https://fake.example/invented']},{text:'ادعاء bogus',status:'bogus',reason:'سبب'}]});
 else if(j.messages[0].content.includes('عاصمة فرنسا'))out='<in_scope>false</in_scope><answer></answer>';
 else out='سأبحث أولًا. <in_scope>true</in_scope>\n<answer>تتطلب الإعلانات عبر البث ترخيصًا من "الجهة" المنظمة.\nسطر ثانٍ.</answer>\n<used_doc_ids></used_doc_ids>';
 const content=[{type:'text',text:out}];
 if(j.tools)content.unshift({type:'web_search_tool_result',content:[{url:'https://gcam.gov.sa/x',title:'GCAM'},{url:'http://evil.example/x',title:'bad'}]});
 r.writeHead(200,{'content-type':'application/json'});r.end(JSON.stringify({content}))})});
up.listen(9101);
process.env.ANTHROPIC_API_URL='http://127.0.0.1:9101/v1/messages';
if(process.env.NOKEY!=='1')process.env.ANTHROPIC_API_KEY='sk-ant-test-123';
const app=http.createServer((q,r)=>{
 const u=new URL(q.url,'http://x');
 if(u.pathname=='/__mode'){mode=u.searchParams.get('m');r.end('ok');return}
 if(u.pathname=='/__calls'){r.setHeader('content-type','application/json');r.end(JSON.stringify(calls));return}
 if(u.pathname.startsWith('/api/')){const f=path.join(P,'api',u.pathname.slice(5)+'.js');
  let b='';q.on('data',c=>b+=c);q.on('end',async()=>{
   q.query=Object.fromEntries(u.searchParams);try{q.body=b?JSON.parse(b):undefined}catch(e){q.body=b}
   r.status=c=>{r.statusCode=c;return r};r.json=o=>{r.setHeader('content-type','application/json');r.end(JSON.stringify(o))};
   delete require.cache[require.resolve(f)];try{await require(f)(q,r)}catch(e){r.statusCode=500;r.end('crash '+e.message)}});return}
 r.setHeader('content-type','text/html; charset=utf-8');r.end(fs.readFileSync(path.join(P,'index.html')))});
app.listen(9100,()=>console.log('up'));
