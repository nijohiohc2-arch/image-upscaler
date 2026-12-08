import asyncio, time
from playwright.async_api import async_playwright
URL='http://localhost:8765/?nogpu'
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch()
        pg=await b.new_page(viewport={'width':1100,'height':800})
        cdp=await pg.context.new_cdp_session(pg)
        await pg.goto(URL)
        await pg.evaluate("initEngineWarm=1")
        await pg.set_input_files('#file','small.jpg'); await pg.wait_for_function("document.body.dataset.state==='done'")  # warm engine
        await pg.evaluate('window.__etaMul=1000')
        t=time.time(); await pg.set_input_files('#file2','mid.jpg')
        await pg.wait_for_function("__S.w==320")
        await pg.wait_for_function("document.body.dataset.state==='done'",timeout=120000)
        print('auto slow fallback',round(time.time()-t,1),await pg.inner_text('#info'),'|',await pg.inner_text('#status'))
        # skip button
        await pg.click('#adv summary'); await pg.select_option('#method','bicubic'); await pg.wait_for_function("__lastRun.eff==='bicubic'"); await pg.select_option('#method','ai')  # user-picked => no auto fallback
        await pg.wait_for_selector('#skipAi:not([hidden])',timeout=60000)
        await pg.screenshot(path='d_working.png')
        await pg.click('#skipAi'); await pg.wait_for_function("document.body.dataset.state==='done'",timeout=60000)
        print('skip',await pg.inner_text('#info'),'|',await pg.inner_text('#status'))
        await b.close()
asyncio.run(main())
