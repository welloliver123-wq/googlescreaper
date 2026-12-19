const {test}=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const source=fs.readFileSync(require.resolve("../frontend/contacts.js"),"utf8");
const local="https://platform.example";
function links(area){
  const ctx={URL,location:{origin:local},document:{body:{dataset:{area}}},window:{}};
  vm.runInNewContext(source,ctx);
  return ctx.window.contactLinks;
}
test("Busca e CRM preservam o DDI e abrem uma conversa sem enviar texto automaticamente",()=>{
  for(const area of ["map","painel","crm"]){
    const l=links(area),expected=local+"/conversas#tel=5511911112222";
    for(const value of ["(11) 91111-2222","55 11 911112222","'+55 11 911112222"])assert.equal(l.conversation(value),expected);
    assert.equal(l.conversation("+351912345678"),local+"/conversas#tel=351912345678");
    for(const url of ["https://wa.me/5511911112222?text=teste","https://api.whatsapp.com/send?phone=5511911112222","https://web.whatsapp.com/send?phone=%2B5511911112222","whatsapp://send?phone=5511911112222"])
      assert.equal(l.whatsappURL(url),expected);
    assert.equal(l.whatsappURL("https://wa.me.example/5511911112222"),"");
    assert.equal(l.whatsappURL("https://meusite.example"),"");
    assert.equal(l.conversation("javascript:alert(1234567890)"),"");
  }
  assert.equal(links().conversation("11911112222"),"https://googlescreaper.vercel.app/conversas#tel=5511911112222");
});
