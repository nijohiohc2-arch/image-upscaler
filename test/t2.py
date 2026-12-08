import asyncio, sys, json, time
from playwright.async_api import async_playwright
URL='http://localhost:8765/'
async def wait_done(pg,to=300000):
    await pg.wait_for_function("document.body.dataset.state==='done'",timeout=to)
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(args=['--use-angle=swiftshader'])
        ctx=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True)
        pg=await ctx.new_page(); logs=[]
        pg.on('pageerror',lambda e: logs.append('PAGEERR '+str(e)))
        await pg.goto(URL+'?nogpu'); await pg.screenshot(path='m_empty.png')
        # 1. alpha png
        await pg.set_input_files('#file','alpha.png'); await wait_done(pg)
        print('alpha:',await pg.inner_text('#info'),await pg.inner_text('#saveLabel'))
        async with pg.expect_download() as dl: await pg.click('#save')
        d=await dl.value; await d.save_as('o_alpha.png')
        await pg.screenshot(path='m_done.png')
        # 2. scale 2x from cache (should be fast)
        t=time.time(); await pg.click('#seg button[data-s="2"]'); await pg.wait_for_function("document.body.dataset.state==='done' && __S.scale==2"); await wait_done(pg)
        print('2x switch',round(time.time()-t,2),await pg.inner_text('#info'))
        # 3. choose lanczos
        await pg.click('#adv summary'); await pg.select_option('#method','lanczos'); await pg.wait_for_function("__lastRun && __lastRun.eff==='lanczos'")
        print('lanczos:',await pg.inner_text('#info'))
        await pg.screenshot(path='m_adv.png')
        # 4. jpg format
        await pg.select_option('#format','jpg'); await pg.wait_for_function("document.querySelector('#saveLabel').textContent.includes('JPG')")
        print(await pg.inner_text('#saveLabel'))
        # 5. big image -> fallback
        await pg.select_option('#method','ai')
        await pg.set_input_files('#file2','big.jpg'); await pg.wait_for_function("__S.w==2400"); await wait_done(pg)
        print('big:',await pg.inner_text('#info'),'|',await pg.inner_text('#status'))
        await pg.screenshot(path='m_big.png')
        print(logs)
        await b.close()
        # 6. model blocked -> fallback
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1100,'height':800})
        await pg.route('**/models/*',lambda r: r.abort())
        await pg.goto(URL); await pg.set_input_files('#file','small.jpg'); await wait_done(pg,60000)
        print('blocked model:',await pg.inner_text('#info'),'|',await pg.inner_text('#status'))
        await pg.screenshot(path='d_fallback.png')
        # 7. paste via clipboard event
        await pg.evaluate("""async()=>{const r=await fetch('mid.jpg'||'');}""") if False else None
        await b.close()
asyncio.run(main())
