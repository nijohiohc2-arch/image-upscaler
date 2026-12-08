import asyncio, sys, json, time
from playwright.async_api import async_playwright
URL=sys.argv[1]; FILE=sys.argv[2]; EXTRA=sys.argv[3:]
async def main():
    async with async_playwright() as p:
        args=['--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-features=Vulkan']+[a for a in EXTRA if a.startswith('--')]
        b=await p.chromium.launch(args=args)
        pg=await b.new_page(viewport={'width':1100,'height':900})
        logs=[]
        pg.on('console',lambda m: logs.append(m.type+': '+m.text))
        pg.on('pageerror',lambda e: logs.append('PAGEERR '+str(e)))
        resp=await pg.goto(URL)
        print('status',resp.status, 'isolated', await pg.evaluate('crossOriginIsolated'), 'gpu', await pg.evaluate('!!navigator.gpu'))
        await pg.screenshot(path='shot_empty.png')
        t=time.time()
        await pg.set_input_files('#file',FILE)
        await pg.wait_for_function("document.body.dataset.state==='working'",timeout=10000)
        await pg.screenshot(path='shot_work0.png')
        try:
            await pg.wait_for_function("document.body.dataset.state==='done'",timeout=600000)
        except Exception as e: print('TIMEOUT',e)
        print('elapsed',time.time()-t)
        print(json.dumps(await pg.evaluate('window.__lastRun')),)
        print(await pg.inner_text('#info'), '|', await pg.inner_text('#status'), '|', await pg.inner_text('#saveLabel'))
        await pg.screenshot(path='shot_done.png')
        # pixel stats of result
        print(await pg.evaluate('''()=>{const c=document.querySelector('#after');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let s=0,n=0;for(let i=0;i<d.length;i+=4*97){s+=d[i]+d[i+1]+d[i+2];n+=3}return {w:c.width,h:c.height,mean:s/n}}'''))
        async with pg.expect_download() as dl:
            await pg.click('#save')
        d=await dl.value; await d.save_as('out_'+d.suggested_filename); print('download',d.suggested_filename)
        print('\n'.join(logs[-15:]))
        await b.close()
asyncio.run(main())
