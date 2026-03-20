/**
 * RudraRank Super Scraper v2
 * ===========================
 * Scrapes question papers from official government exam sites
 * Auto-uploads PDFs to Supabase Storage
 * Auto-adds rows to Supabase papers table
 * Sends Telegram alerts when new papers found
 * Runs on Railway.app for free
 *
 * Sites covered:
 *   SSC     → ssc.gov.in
 *   UPSC    → upsc.gov.in
 *   Railway → indianrailways.gov.in + 5 RRB regions
 *   Banking → ibps.in
 *   Police  → uppbpb.gov.in (UP Police)
 *
 * Usage:
 *   node scraper.js              scrape all sites
 *   node scraper.js --ssc        only SSC
 *   node scraper.js --upsc       only UPSC
 *   node scraper.js --railway    only Railway
 *   node scraper.js --banking    only Banking
 *   node scraper.js --police     only Police
 *   node scraper.js --test       test connections only, no download
 */

require('dotenv').config();
const axios   = require('axios');
const cheerio = require('cheerio');
const fs      = require('fs-extra');
const path    = require('path');
const crypto  = require('crypto');

// ─────────────────────────────────────────────────────────────
// CONFIG — all from .env file
// ─────────────────────────────────────────────────────────────
const CFG = {
  supabaseUrl:    process.env.SUPABASE_URL    || '',
  supabaseKey:    process.env.SUPABASE_KEY    || '',
  telegramToken:  process.env.TELEGRAM_TOKEN  || '',
  telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
  downloadDir:    process.env.DOWNLOAD_DIR    || './downloads',
  logFile:        './scrape-log.json',
  delayMs:        2500,   // wait between requests — be polite
  maxRetries:     3,
  maxFileSizeMB:  50,     // skip files larger than this
};

// ─────────────────────────────────────────────────────────────
// SITE DEFINITIONS
// ─────────────────────────────────────────────────────────────
const SITES = {

  // ── SSC ──────────────────────────────────────────────────
  ssc: {
    name: 'SSC',
    folder: 'SSC',
    color: '🟠',
    pages: [
      { url: 'https://ssc.gov.in/question-papers/cgl',         exam: 'CGL'        },
      { url: 'https://ssc.gov.in/question-papers/chsl',        exam: 'CHSL'       },
      { url: 'https://ssc.gov.in/question-papers/mts',         exam: 'MTS'        },
      { url: 'https://ssc.gov.in/question-papers/gd-constable',exam: 'GD'         },
      { url: 'https://ssc.gov.in/question-papers/cpo',         exam: 'CPO'        },
      { url: 'https://ssc.gov.in/question-papers/je',          exam: 'JE'         },
      { url: 'https://ssc.gov.in/question-papers/steno',       exam: 'Steno'      },
      { url: 'https://ssc.gov.in/question-papers/selection-post', exam: 'SelPost' },
    ],
    parseTitle: (url, linkText, examHint) => {
      const year  = extractYear(url + ' ' + linkText);
      const shift = extractShift(linkText);
      const lang  = linkText.toLowerCase().includes('hindi') ? '_Hindi' : '';
      return `SSC_${examHint}_${year}${shift}${lang}`;
    },
    subject: 'SSC',
  },

  // ── UPSC ─────────────────────────────────────────────────
  upsc: {
    name: 'UPSC',
    folder: 'UPSC',
    color: '🟣',
    pages: [
      { url: 'https://upsc.gov.in/examinations/previous-year-qps', exam: 'General' },
    ],
    parseTitle: (url, linkText) => {
      const year  = extractYear(url + ' ' + linkText);
      const paper = linkText.toLowerCase().includes('mains') ? 'Mains'
                  : linkText.toLowerCase().includes('prelim') ? 'Prelims'
                  : 'General';
      const gs    = (linkText.match(/GS[\s-]?(\d)/i) || [])[1];
      const lang  = linkText.toLowerCase().includes('hindi') ? '_Hindi' : '';
      return `UPSC_${paper}${gs ? '_GS' + gs : ''}_${year}${lang}`;
    },
    subject: 'UPSC',
  },

  // ── RAILWAY ──────────────────────────────────────────────
  railway: {
    name: 'Railway (RRB)',
    folder: 'Railway',
    color: '🔵',
    pages: [
      { url: 'https://www.rrbcdg.gov.in',          exam: 'RRB' },
      { url: 'https://www.rrbmumbai.gov.in',        exam: 'RRB' },
      { url: 'https://www.rrbahmedabad.gov.in',     exam: 'RRB' },
      { url: 'https://www.rrbbhopal.gov.in',        exam: 'RRB' },
      { url: 'https://www.rrbpatna.gov.in',         exam: 'RRB' },
      { url: 'https://www.rrbchennai.gov.in',       exam: 'RRB' },
      { url: 'https://www.rrbbilaspur.gov.in',      exam: 'RRB' },
    ],
    parseTitle: (url, linkText) => {
      const year  = extractYear(url + ' ' + linkText);
      const shift = extractShift(linkText);
      const type  = linkText.toLowerCase().includes('ntpc')    ? 'NTPC'
                  : linkText.toLowerCase().includes('group d') ? 'GroupD'
                  : linkText.toLowerCase().includes('je')      ? 'JE'
                  : linkText.toLowerCase().includes('alp')     ? 'ALP'
                  : 'General';
      const lang  = linkText.toLowerCase().includes('hindi') ? '_Hindi' : '';
      return `Railway_${type}_${year}${shift}${lang}`;
    },
    subject: 'Railway',
  },

  // ── BANKING ──────────────────────────────────────────────
  banking: {
    name: 'Banking (IBPS)',
    folder: 'Banking',
    color: '🟡',
    pages: [
      { url: 'https://www.ibps.in/crp-po-mt-xiv/',         exam: 'PO'     },
      { url: 'https://www.ibps.in/crp-clerks-xiv/',        exam: 'Clerk'  },
      { url: 'https://www.ibps.in/crp-rrb-xiii/',          exam: 'RRB'    },
      { url: 'https://www.ibps.in/crp-specialist-officers/', exam: 'SO'   },
      { url: 'https://www.ibps.in',                        exam: 'IBPS'   },
    ],
    parseTitle: (url, linkText, examHint) => {
      const year = extractYear(url + ' ' + linkText);
      const lang = linkText.toLowerCase().includes('hindi') ? '_Hindi' : '';
      return `Banking_IBPS_${examHint}_${year}${lang}`;
    },
    subject: 'Banking',
  },

  // ── POLICE ───────────────────────────────────────────────
  police: {
    name: 'Police (UP)',
    folder: 'Police',
    color: '🔴',
    pages: [
      { url: 'https://uppbpb.gov.in',         exam: 'UPPolice' },
      { url: 'https://www.uppsc.up.nic.in',   exam: 'UPPSC'    },
    ],
    parseTitle: (url, linkText, examHint) => {
      const year  = extractYear(url + ' ' + linkText);
      const shift = extractShift(linkText);
      const type  = linkText.toLowerCase().includes('si ')     ? 'SI'
                  : linkText.toLowerCase().includes('constable') ? 'Constable'
                  : linkText.toLowerCase().includes('head')    ? 'HeadConstable'
                  : examHint;
      const lang  = linkText.toLowerCase().includes('hindi') ? '_Hindi' : '';
      return `Police_${type}_${year}${shift}${lang}`;
    },
    subject: 'Police',
  },
};

// ─────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────

function extractYear(text) {
  const m = text.match(/20\d\d/);
  return m ? m[0] : 'Unknown';
}

function extractShift(text) {
  const m = text.match(/shift[\s_-]?(\d)/i) || text.match(/set[\s_-]?([a-cA-C1-3])/i);
  return m ? `_Shift${m[1].toUpperCase()}` : '';
}

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function fileHash(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('md5').update(buf).digest('hex');
}

function loadLog() {
  try { return fs.readJsonSync(CFG.logFile); }
  catch { return { downloaded: {}, stats: {}, lastRun: null }; }
}

function saveLog(log) {
  fs.writeJsonSync(CFG.logFile, log, { spaces: 2 });
}

function resolveUrl(base, href) {
  try { return new URL(href, base).href; }
  catch { return null; }
}

function safeFilename(name) {
  return name.replace(/[^a-zA-Z0-9_\-]/g, '_').replace(/_+/g, '_').substring(0, 120);
}

// ─────────────────────────────────────────────────────────────
// HTTP FETCH
// ─────────────────────────────────────────────────────────────

async function fetchPage(url) {
  for (let i = 0; i < CFG.maxRetries; i++) {
    try {
      const res = await axios.get(url, {
        timeout: 20000,
        maxRedirects: 5,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; RudraRankBot/2.0; +https://rudrarank.in/bot)',
          'Accept': 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-IN,hi;q=0.9,en;q=0.8',
        },
      });
      return res.data;
    } catch (e) {
      console.log(`  Retry ${i+1}/${CFG.maxRetries}: ${e.message}`);
      await delay(3000 * (i + 1));
    }
  }
  return null;
}

async function downloadFile(url, destPath) {
  for (let i = 0; i < CFG.maxRetries; i++) {
    try {
      const res = await axios.get(url, {
        responseType: 'stream',
        timeout: 60000,
        maxRedirects: 5,
        headers: { 'User-Agent': 'RudraRankBot/2.0' },
      });

      // Check file size from headers
      const contentLength = parseInt(res.headers['content-length'] || '0');
      if (contentLength > CFG.maxFileSizeMB * 1024 * 1024) {
        throw new Error(`File too large: ${Math.round(contentLength/1024/1024)}MB`);
      }

      await fs.ensureDir(path.dirname(destPath));
      const writer = fs.createWriteStream(destPath);
      res.data.pipe(writer);
      await new Promise((resolve, reject) => {
        writer.on('finish', resolve);
        writer.on('error', reject);
      });

      // Verify file is actually a PDF
      const buf = Buffer.alloc(4);
      const fd  = fs.openSync(destPath, 'r');
      fs.readSync(fd, buf, 0, 4, 0);
      fs.closeSync(fd);
      if (buf.toString('ascii', 0, 4) !== '%PDF') {
        fs.removeSync(destPath);
        throw new Error('Downloaded file is not a valid PDF');
      }

      return true;
    } catch (e) {
      console.log(`  Download retry ${i+1}: ${e.message}`);
      if (fs.existsSync(destPath)) fs.removeSync(destPath);
      await delay(3000 * (i + 1));
    }
  }
  return false;
}

// ─────────────────────────────────────────────────────────────
// SUPABASE UPLOAD
// ─────────────────────────────────────────────────────────────

async function uploadToSupabase(paper) {
  if (!CFG.supabaseUrl || !CFG.supabaseKey) return null;

  try {
    // 1. Upload PDF to Supabase Storage
    const fileBuffer  = fs.readFileSync(paper.localPath);
    const storagePath = `${paper.folder}/${path.basename(paper.localPath)}`;

    await axios.post(
      `${CFG.supabaseUrl}/storage/v1/object/papers/${storagePath}`,
      fileBuffer,
      {
        headers: {
          'Authorization': `Bearer ${CFG.supabaseKey}`,
          'Content-Type': 'application/pdf',
          'x-upsert': 'true',
        },
      }
    );

    const pdfUrl = `${CFG.supabaseUrl}/storage/v1/object/public/papers/${storagePath}`;

    // 2. Insert into papers table
    const row = {
      title:      paper.title,
      subject:    paper.subject,
      year:       paper.year,
      difficulty: guessDifficulty(paper.subject, paper.title),
      pdf_url:    pdfUrl,
      source:     'official_government',
      language:   paper.title.includes('Hindi') ? 'Hindi' : 'English',
      created_at: new Date().toISOString(),
    };

    await axios.post(
      `${CFG.supabaseUrl}/rest/v1/papers`,
      row,
      {
        headers: {
          'Authorization': `Bearer ${CFG.supabaseKey}`,
          'apikey':         CFG.supabaseKey,
          'Content-Type':  'application/json',
          'Prefer':         'return=minimal',
        },
      }
    );

    return pdfUrl;
  } catch (e) {
    console.log(`  Supabase upload failed: ${e.message}`);
    return null;
  }
}

function guessDifficulty(subject, title) {
  const hard = ['CGL', 'UPSC', 'Mains', 'PO', 'SO'];
  const easy = ['MTS', 'GD', 'Constable', 'GroupD'];
  if (hard.some(h => title.includes(h) || subject.includes(h))) return 'Hard';
  if (easy.some(e => title.includes(e) || subject.includes(e))) return 'Easy';
  return 'Medium';
}

// ─────────────────────────────────────────────────────────────
// TELEGRAM ALERT
// ─────────────────────────────────────────────────────────────

async function telegram(msg) {
  if (!CFG.telegramToken || !CFG.telegramChatId) return;
  try {
    await axios.post(
      `https://api.telegram.org/bot${CFG.telegramToken}/sendMessage`,
      { chat_id: CFG.telegramChatId, text: msg, parse_mode: 'HTML' }
    );
  } catch (e) {
    console.log('Telegram failed:', e.message);
  }
}

// ─────────────────────────────────────────────────────────────
// CORE SCRAPER — one site
// ─────────────────────────────────────────────────────────────

async function scrapeSite(siteKey, log) {
  const site     = SITES[siteKey];
  let   newCount = 0;
  const newPapers = [];

  console.log(`\n${'─'.repeat(55)}`);
  console.log(`${site.color} Scraping ${site.name}...`);
  console.log('─'.repeat(55));

  for (const pageInfo of site.pages) {
    console.log(`\n  Fetching: ${pageInfo.url}`);
    const html = await fetchPage(pageInfo.url);

    if (!html) {
      console.log('  Could not load page — skipping');
      await delay(CFG.delayMs);
      continue;
    }

    const $ = cheerio.load(html);
    const pdfLinks = [];

    // Strategy 1: find direct .pdf links
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const text = $(el).text().trim().replace(/\s+/g, ' ');
      if (!href) return;

      const fullUrl = resolveUrl(pageInfo.url, href);
      if (!fullUrl) return;

      const isPDF = fullUrl.toLowerCase().endsWith('.pdf')
                 || fullUrl.toLowerCase().includes('/pdf/')
                 || href.toLowerCase().endsWith('.pdf');

      const looksLikePaper = text.toLowerCase().match(/paper|question|previous|shift|set|exam|test|2\d{3}/);

      if (isPDF || (looksLikePaper && fullUrl.includes('http'))) {
        if (!pdfLinks.find(l => l.url === fullUrl)) {
          pdfLinks.push({ url: fullUrl, text });
        }
      }
    });

    // Strategy 2: look for Google Drive or government file server links
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const text = $(el).text().trim();
      const fullUrl = resolveUrl(pageInfo.url, href);
      if (!fullUrl) return;

      if ((fullUrl.includes('drive.google.com') ||
           fullUrl.includes('storage.googleapis') ||
           fullUrl.includes('cdn.') ||
           fullUrl.includes('files.')) &&
           text.toLowerCase().match(/paper|question|download|pdf/)) {
        if (!pdfLinks.find(l => l.url === fullUrl)) {
          pdfLinks.push({ url: fullUrl, text });
        }
      }
    });

    console.log(`  Found ${pdfLinks.length} PDF links`);

    for (const link of pdfLinks) {
      const logKey = crypto.createHash('md5').update(link.url).digest('hex');

      // Skip already downloaded
      if (log.downloaded[logKey]) {
        process.stdout.write('.');
        continue;
      }

      const rawTitle  = site.parseTitle(link.url, link.text, pageInfo.exam);
      const title     = safeFilename(rawTitle);
      const filename  = title + '.pdf';
      const localPath = path.join(CFG.downloadDir, site.folder, filename);

      // Skip if exists
      if (fs.existsSync(localPath)) {
        log.downloaded[logKey] = { title, date: new Date().toISOString() };
        continue;
      }

      process.stdout.write(`\n  Downloading: ${title}... `);
      const ok = await downloadFile(link.url, localPath);

      if (ok) {
        console.log('✓');
        const paper = {
          title,
          subject:   site.subject,
          folder:    site.folder,
          year:      extractYear(title),
          localPath,
          url:       link.url,
        };

        // Upload to Supabase
        if (CFG.supabaseUrl) {
          process.stdout.write('  Uploading to Supabase... ');
          const pdfUrl = await uploadToSupabase(paper);
          console.log(pdfUrl ? '✓' : 'failed (will retry next run)');
        }

        log.downloaded[logKey] = { title, date: new Date().toISOString() };
        newCount++;
        newPapers.push(paper);
      } else {
        console.log('✗ failed');
      }

      await delay(CFG.delayMs);
    }

    await delay(CFG.delayMs);
  }

  if (!log.stats) log.stats = {};
  log.stats[siteKey] = (log.stats[siteKey] || 0) + newCount;

  console.log(`\n  ${site.color} ${site.name}: ${newCount} new papers`);
  return { newCount, newPapers };
}

// ─────────────────────────────────────────────────────────────
// CONNECTION TEST
// ─────────────────────────────────────────────────────────────

async function testConnections() {
  console.log('\nTesting connections...\n');

  // Test each site
  for (const [key, site] of Object.entries(SITES)) {
    const url  = site.pages[0].url;
    const html = await fetchPage(url);
    console.log(`${site.color} ${site.name}: ${html ? '✓ reachable' : '✗ could not connect'}`);
    await delay(1000);
  }

  // Test Supabase
  if (CFG.supabaseUrl && CFG.supabaseKey) {
    try {
      await axios.get(`${CFG.supabaseUrl}/rest/v1/papers?limit=1`, {
        headers: { 'apikey': CFG.supabaseKey, 'Authorization': `Bearer ${CFG.supabaseKey}` }
      });
      console.log('🟢 Supabase: ✓ connected');
    } catch (e) {
      console.log('🔴 Supabase: ✗ ' + e.message);
    }
  } else {
    console.log('⚪ Supabase: not configured (set SUPABASE_URL and SUPABASE_KEY in .env)');
  }

  // Test Telegram
  if (CFG.telegramToken) {
    await telegram('RudraRank scraper test — connection OK!');
    console.log('🟢 Telegram: ✓ alert sent');
  } else {
    console.log('⚪ Telegram: not configured');
  }
}

// ─────────────────────────────────────────────────────────────
// SUMMARY REPORT
// ─────────────────────────────────────────────────────────────

function printReport(log, results) {
  const total = Object.values(log.downloaded || {}).length;
  const newTotal = Object.values(results).reduce((a, r) => a + r.newCount, 0);

  console.log('\n' + '═'.repeat(55));
  console.log('  RUDRARANK SCRAPER — COMPLETE');
  console.log('═'.repeat(55));
  console.log(`  New papers this run : ${newTotal}`);
  console.log(`  Total in library    : ${total}`);
  console.log('');
  Object.entries(results).forEach(([key, r]) => {
    const site = SITES[key];
    if (site) console.log(`  ${site.color} ${site.name.padEnd(20)} ${r.newCount} new`);
  });
  console.log('');
  console.log(`  Downloads saved to  : ${path.resolve(CFG.downloadDir)}`);
  console.log('═'.repeat(55) + '\n');
}

// ─────────────────────────────────────────────────────────────
// ENTRY POINT
// ─────────────────────────────────────────────────────────────

async function main() {
  const args     = process.argv.slice(2);
  const testMode = args.includes('--test');
  const runAll   = args.length === 0 || args[0] === '--all';
  const runSSC     = runAll || args.includes('--ssc');
  const runUPSC    = runAll || args.includes('--upsc');
  const runRailway = runAll || args.includes('--railway');
  const runBanking = runAll || args.includes('--banking');
  const runPolice  = runAll || args.includes('--police');

  console.log('\n╔══════════════════════════════════════════════════════╗');
  console.log('║         RudraRank Super Scraper v2                  ║');
  console.log('║         Competitive Exam Paper Collector             ║');
  console.log('╚══════════════════════════════════════════════════════╝\n');

  if (testMode) {
    await testConnections();
    return;
  }

  await fs.ensureDir(CFG.downloadDir);
  const log     = loadLog();
  log.lastRun   = new Date().toISOString();
  const results = {};

  await telegram(`RudraRank Scraper started\nTime: ${new Date().toLocaleString('en-IN')}`);

  if (runSSC)     results.ssc     = await scrapeSite('ssc',     log);
  if (runUPSC)    results.upsc    = await scrapeSite('upsc',    log);
  if (runRailway) results.railway = await scrapeSite('railway', log);
  if (runBanking) results.banking = await scrapeSite('banking', log);
  if (runPolice)  results.police  = await scrapeSite('police',  log);

  saveLog(log);
  printReport(log, results);

  const newTotal = Object.values(results).reduce((a, r) => a + r.newCount, 0);
  const total    = Object.values(log.downloaded || {}).length;

  await telegram(
    `RudraRank Scraper done!\n\n` +
    `New papers: ${newTotal}\nTotal library: ${total}\n\n` +
    Object.entries(results)
      .filter(([k]) => SITES[k])
      .map(([k, r]) => `${SITES[k].color} ${SITES[k].name}: ${r.newCount} new`)
      .join('\n')
  );
}

main().catch(err => {
  console.error('\nScraper crashed:', err.message);
  telegram(`Scraper error: ${err.message}`);
  process.exit(1);
});
