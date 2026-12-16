import asyncio,sys
from playwright.async_api import async_playwright
B='http://127.0.0.1:9100/'
async def main():
  async with async_playwright() as p:
    br=await p.chromium.launch();ctx=await br.new_context();pg=await ctx.new_page()
    errs=[];pg.on('pageerror',lambda e:errs.append(str(e)))
    await pg.goto(B);await pg.wait_for_timeout(600)
    print('window.claude present:',await pg.evaluate('typeof window.claude'))
    # widget
    await pg.click('#mbt');await pg.fill('#mbq','هل أحتاج ترخيصًا لإعلان على قناة؟');await pg.click('#mbb');await pg.wait_for_selector('#mbl .mbm:last-child small',timeout=15000)
    print('WIDGET in-scope:',(await pg.inner_text('#mbl .mbm:last-child')).replace('\n',' | '))
    await pg.fill('#mbq','ما عاصمة فرنسا؟');await pg.click('#mbb');await pg.wait_for_function("document.querySelectorAll('#mbl .mbm').length>=5",timeout=15000)
    print('WIDGET out-of-scope:',await pg.inner_text('#mbl .mbm:last-child'))
    await pg.click('#mbt')
    # ask page
    await pg.goto(B+'#ask');await pg.wait_for_timeout(400);await pg.fill('#q','ما ضوابط الإعلان عبر البث؟');await pg.click('#go');await pg.wait_for_selector('#out .c.ok',timeout=15000)
    print('ASK:',(await pg.inner_text('#out')).replace('\n',' | ')[:200])
    # verify page
    await pg.goto(B+'#verify');await pg.wait_for_timeout(400);await pg.fill('#vt','خبر للاختبار');await pg.click('#vb');await pg.wait_for_selector('#vo .c.rv, #vo .c.ok',timeout=20000)
    print('VERIFY:',(await pg.inner_text('#vo')).replace('\n',' | ')[:260])
    # failure: bad key -> clear message
    await pg.request.get('http://127.0.0.1:9100/__mode?m=401')
    await pg.goto(B+'#ask');await pg.wait_for_timeout(300);await pg.fill('#q','إعلان');await pg.click('#go');await pg.wait_for_selector('#out .c.rv',timeout=15000)
    print('ASK on 401:',await pg.inner_text('#out'))
    await pg.request.get('http://127.0.0.1:9100/__mode?m=ok')
    # offline
    await ctx.set_offline(True);await pg.fill('#q','إعلان');await pg.click('#go');await pg.wait_for_timeout(1200)
    print('ASK offline:',await pg.inner_text('#out'))
    # other pages load w/o errors
    await ctx.set_offline(False)
    for h in ['home','vision','challenge','audience','services','review','sources','arch','policies','dashboard','kpi','roadmap','contact']:
      await pg.goto(B+'#'+h);await pg.wait_for_timeout(150)
    print('page errors:',errs)
    await br.close()
asyncio.run(main())
