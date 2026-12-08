import asyncio, base64
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(); ctx=await b.new_context(viewport={'width':1100,'height':800},color_scheme='dark'); pg=await ctx.new_page()
        errs=[]; pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/?nogpu')
        data=base64.b64encode(open('mid.jpg','rb').read()).decode()
        await pg.evaluate("""async(d)=>{const bin=Uint8Array.from(atob(d),c=>c.charCodeAt(0));const f=new File([bin],'x.jpg',{type:'image/jpeg'});const dt=new DataTransfer();dt.items.add(f);window.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true}));}""",data)
        await pg.wait_for_function("document.body.dataset.state==='done'",timeout=120000)
        print('paste ok',await pg.inner_text('#info'))
        # drag drop
        await pg.evaluate("""async(d)=>{const bin=Uint8Array.from(atob(d),c=>c.charCodeAt(0));const f=new File([bin],'y.jpg',{type:'image/jpeg'});const dt=new DataTransfer();dt.items.add(f);document.body.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));}""",data)
        await pg.wait_for_function("__S.name==='y'"); await pg.wait_for_function("document.body.dataset.state==='done'",timeout=120000)
        print('drop ok',await pg.inner_text('#info'))
        await pg.screenshot(path='d_dark.png'); print(errs)
        await b.close()
asyncio.run(main())
