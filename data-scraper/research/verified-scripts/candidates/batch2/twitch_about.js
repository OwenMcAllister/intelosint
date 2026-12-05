const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const logins = process.argv.slice(2);
  const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox','--mute-audio','--disable-gpu'] });
  for (const login of logins) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 2200 }, locale: 'en-US',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' });
    const page = await ctx.newPage();
    // block media to avoid the player hogging the run
    await page.route(/\.(m3u8|ts|mp4|webm)(\?|$)|usher\.ttvnw|video-weaver|video-edge/, r => r.abort());
    const out = { login, url: `https://www.twitch.tv/${login}/about`, ok: false, title: null, followers: null, bio: null, socials: [], panelLinks: [], panelText: [], err: null };
    try {
      await page.goto(out.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      try { await page.waitForSelector('.channel-panels, [data-test-selector="channel-panels"], .about-section, [class*="about-section"]', { timeout: 30000 }); } catch(e) { out.err = 'panels not found: ' + e.message; }
      await page.waitForTimeout(4000);
      out.title = await page.title();
      out.ok = true;
      const data = await page.evaluate(() => {
        const q = s => Array.from(document.querySelectorAll(s));
        const txt = e => (e.innerText || e.textContent || '').trim();
        const res = { bio: null, followers: null, socials: [], panelLinks: [], panelText: [], aboutText: null };
        const about = document.querySelector('[class*="about-section"]') || document.querySelector('.about-section');
        if (about) res.aboutText = txt(about).slice(0, 1500);
        // bio
        const bioEl = document.querySelector('[data-a-target="about-panel"] p, [class*="about-section__panel"] p');
        if (bioEl) res.bio = txt(bioEl);
        // followers
        const fEl = q('p,span,div').find(e => /followers?$/i.test(txt(e)) && txt(e).length < 40);
        if (fEl) res.followers = txt(fEl);
        // social links in the about section
        q('[data-a-target="social-link"], .social-media-link, [class*="social-media-link"] a, [class*="channel-info-content"] a[href^="http"]').forEach(a => {
          const href = a.getAttribute('href'); if (href) res.socials.push({ href, text: txt(a).slice(0,80) });
        });
        // panels
        q('.channel-panels a, [data-test-selector="channel-panels"] a, [class*="channel-panels"] a').forEach(a => {
          const href = a.getAttribute('href'); if (href) res.panelLinks.push({ href, text: txt(a).slice(0,80), img: (a.querySelector('img')||{}).alt || null });
        });
        q('.channel-panels, [class*="channel-panels"]').forEach(p => res.panelText.push(txt(p).slice(0, 3000)));
        return res;
      });
      Object.assign(out, data);
      // fallback: all external links on the page
      out.allExternal = await page.evaluate(() => Array.from(document.querySelectorAll('a[href^="http"]')).map(a => a.getAttribute('href')).filter(h => !/twitch\.tv|ttvnw|jtvnw|twitchcdn|twitchsvc/.test(h)));
      fs.writeFileSync(`twitch_${login}_about.html`, await page.content());
    } catch (e) { out.err = String(e); }
    fs.writeFileSync(`twitch_${login}_about.json`, JSON.stringify(out, null, 2));
    console.log(JSON.stringify({ login, ok: out.ok, title: out.title, followers: out.followers, bio: out.bio, socials: out.socials, nPanelLinks: out.panelLinks.length, err: out.err }, null, 1));
    await ctx.close();
  }
  await browser.close();
})();
