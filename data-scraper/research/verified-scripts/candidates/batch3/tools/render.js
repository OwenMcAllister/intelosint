// usage: node render.js <url> <outprefix> [waitSelector] [extraWaitMs]
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [url, out, sel, extra] = process.argv.slice(2);
  const browser = await chromium.launch({ headless: true, executablePath: '/root/.cache/ms-playwright/chromium-1194/chrome-linux/chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
    locale: 'en-US', viewport: { width: 1400, height: 2200 }
  });
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (sel) { try { await page.waitForSelector(sel, { timeout: 30000 }); } catch (e) { console.log('selector timeout: ' + sel); } }
    await page.waitForTimeout(parseInt(extra || '4000'));
    // scroll a bit to trigger lazy panels
    await page.mouse.wheel(0, 1500); await page.waitForTimeout(1500);
    const html = await page.content();
    fs.writeFileSync(out + '.html', html);
    const text = await page.evaluate(() => document.body.innerText);
    fs.writeFileSync(out + '.txt', text);
    const links = await page.evaluate(() => Array.from(document.querySelectorAll('a[href]')).map(a => (a.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 80) + ' => ' + a.href));
    fs.writeFileSync(out + '.links.txt', links.join('\n'));
    console.log('OK', url, 'title=', await page.title(), 'links=', links.length, 'text=', text.length);
  } catch (e) { console.log('ERR', url, e.message.split('\n')[0]); }
  await browser.close();
})();
