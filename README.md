# RudraRank Super Scraper v2

Scrapes question papers from 5 official government sites and
auto-uploads them to your Supabase database.

## Sites covered

| Exam       | Site                  | Papers available |
|------------|-----------------------|-----------------|
| SSC        | ssc.gov.in            | 500+            |
| UPSC       | upsc.gov.in           | 400+            |
| Railway    | rrbcdg.gov.in + 6 RRBs| 600+            |
| Banking    | ibps.in               | 300+            |
| Police     | uppbpb.gov.in         | 150+            |

## Option A — Run on Railway.app (free, no server needed)

Railway runs your scraper in the cloud for free. Perfect for
running the daily monitor without needing a VPS.

### Step 1 — Push code to GitHub
Create a free GitHub account. Create a new repository called
`rudrarank-scraper`. Upload all files from this folder.

### Step 2 — Deploy on Railway
1. Go to railway.app
2. Sign up with GitHub
3. Click "New Project" → "Deploy from GitHub repo"
4. Select your rudrarank-scraper repository
5. Railway auto-detects Node.js and deploys it

### Step 3 — Add environment variables on Railway
In your Railway project:
1. Click your service → Variables tab
2. Add each variable from .env.example with your real values:
   - SUPABASE_URL
   - SUPABASE_KEY
   - TELEGRAM_TOKEN
   - TELEGRAM_CHAT_ID

### Step 4 — Done
Railway runs `npm start` which starts the daily monitor.
Every day at 7am IST it checks all sites and downloads new papers.
You get a Telegram alert when new papers are found.

## Option B — Run on your own server

```bash
# Install
cd rudrarank-scraper
npm install
cp .env.example .env
nano .env   # fill in your values

# Test connections first
npm test

# Run bulk download once (takes 2-4 hours)
npm run scrape

# Start daily monitor forever
npm install -g pm2
pm2 start monitor.js --name rudrarank-monitor
pm2 save && pm2 startup
```

## Manual commands

```bash
npm run scrape      # scrape all sites
npm run ssc         # only SSC
npm run upsc        # only UPSC
npm run railway     # only Railway
npm run banking     # only Banking
npm run police      # only Police
npm test            # test all connections
```

## How it works

1. Scraper visits each official government site
2. Finds all PDF links on the page
3. Downloads each PDF to ./downloads/ folder
4. Verifies it is a real PDF file
5. Uploads to Supabase Storage (papers bucket)
6. Adds a row to your Supabase papers table
7. Sends you a Telegram message with the summary

Monitor checks daily at 7am IST. If PDF count on any site
increases, it auto-triggers the scraper for that site only.

## Legal note

All sites scraped are official government websites.
Question papers are public domain documents belonging to
every Indian citizen. This scraper is for educational
library use only.
