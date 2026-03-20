/**
 * RudraRank Daily Monitor v2
 * ===========================
 * Watches all 5 exam sites for new papers
 * Runs automatically every day at 7am IST
 * Triggers scraper when new papers detected
 * Sends Telegram alerts
 *
 * Deploy on Railway.app — free tier works fine
 *
 * Usage:
 *   node monitor.js          start scheduler
 *   node monitor.js --now    run check immediately then schedule
 */

require('dotenv').config();
const cron  = require('node-cron');
const axios = require('axios');
const fs    = require('fs-extra');
const { execSync } = require('child_process');

const TELEGRAM_TOKEN   = process.env.TELEGRAM_TOKEN   || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const LOG_FILE         = './monitor-log.json';

// Pages to watch — we track PDF count on each page
const WATCH = [
  { name: 'SSC',          url: 'https://ssc.gov.in/question-papers',                    flag: '--ssc'     },
  { name: 'UPSC',         url: 'https://upsc.gov.in/examinations/previous-year-qps',    flag: '--upsc'    },
  { name: 'Railway CDG',  url: 'https://www.rrbcdg.gov.in',                              flag: '--railway' },
  { name: 'Railway Mumbai',url: 'https://www.rrbmumbai.gov.in',                          flag: '--railway' },
  { name: 'IBPS',         url: 'https://www.ibps.in',                                    flag: '--banking' },
  { name: 'UP Police',    url: 'https://uppbpb.gov.in',                                  flag: '--police'  },
];

function loadLog() {
  try { return fs.readJsonSync(LOG_FILE); }
  catch { return { pages: {}, checks: 0, alerts: [] }; }
}

function saveLog(log) { fs.writeJsonSync(LOG_FILE, log, { spaces: 2 }); }

async function fetchPage(url) {
  try {
    const res = await axios.get(url, {
      timeout: 15000,
      headers: { 'User-Agent': 'RudraRankBot/2.0' },
    });
    return res.data;
  } catch { return null; }
}

function countPDFs(html) {
  if (!html) return 0;
  return (html.match(/href="[^"]*\.pdf"/gi) || []).length;
}

async function sendTelegram(msg) {
  if (!TELEGRAM_TOKEN || !TELEGRAM_CHAT_ID) return;
  try {
    await axios.post(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
      chat_id: TELEGRAM_CHAT_ID, text: msg, parse_mode: 'HTML',
    });
  } catch {}
}

async function runCheck() {
  const now = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  console.log(`\n[${now}] Running daily check...`);

  const log = loadLog();
  log.checks = (log.checks || 0) + 1;
  log.lastCheck = new Date().toISOString();

  const alerts   = [];
  const toScrape = new Set();

  for (const page of WATCH) {
    process.stdout.write(`  Checking ${page.name}... `);
    const html    = await fetchPage(page.url);
    const current = countPDFs(html);
    const prev    = log.pages[page.url]?.count || 0;

    if (!log.pages[page.url]) {
      // First time — just record baseline
      log.pages[page.url] = { count: current, updated: new Date().toISOString() };
      console.log(`baseline: ${current} PDFs`);
      continue;
    }

    if (current > prev) {
      const diff = current - prev;
      console.log(`NEW! +${diff} papers found`);
      alerts.push(`${page.name}: +${diff} new papers`);
      toScrape.add(page.flag);
      log.pages[page.url] = { count: current, updated: new Date().toISOString() };
    } else {
      console.log(`no change (${current} PDFs)`);
    }
  }

  if (alerts.length > 0) {
    const msg = `RudraRank Alert\n\nNew papers found!\n\n${alerts.join('\n')}\n\nDownloading now...`;
    await sendTelegram(msg);

    // Trigger scraper for changed sites
    for (const flag of toScrape) {
      console.log(`\n  Triggering scraper ${flag}...`);
      try {
        execSync(`node scraper.js ${flag}`, { stdio: 'inherit', cwd: __dirname });
      } catch (e) {
        console.log(`  Scraper error: ${e.message}`);
      }
    }

    await sendTelegram('Download complete! New papers are live in RudraRank.');
    log.alerts.push({ date: new Date().toISOString(), alerts });
  } else {
    console.log('\n  No new papers found today.');
  }

  saveLog(log);
  console.log(`Check complete. Total checks: ${log.checks}`);
}

// ── Start ──────────────────────────────────────────────────────
const args = process.argv.slice(2);

console.log('╔═══════════════════════════════════════╗');
console.log('║   RudraRank Daily Monitor v2          ║');
console.log('╚═══════════════════════════════════════╝\n');
console.log(`Watching ${WATCH.length} sites`);
console.log('Schedule: 7:00 AM IST every day\n');

if (args.includes('--now')) {
  runCheck().then(() => {
    cron.schedule('0 7 * * *', runCheck, { timezone: 'Asia/Kolkata' });
  });
} else {
  cron.schedule('0 7 * * *', runCheck, { timezone: 'Asia/Kolkata' });
  runCheck(); // also run once on startup
}
