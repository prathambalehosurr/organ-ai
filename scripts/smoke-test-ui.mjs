import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

async function isPortOpen(url) {
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
        return res.ok || res.status < 500;
    } catch {
        return false;
    }
}

async function waitForServer(url, timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (await isPortOpen(url)) return true;
        await new Promise((r) => setTimeout(r, 400));
    }
    throw new Error(`Timeout waiting for server at ${url}`);
}

async function main() {
    console.log('=== Starting Organ Matching & Ranked Waitlist UI Smoke Test ===');
    const spawnedProcesses = [];

    try {
        // 1. Ensure backend is running
        const backendUrl = 'http://127.0.0.1:5000/api/health';
        const backendRunning = await isPortOpen(backendUrl);
        if (!backendRunning) {
            console.log('Backend not detected on :5000. Spawning backend server...');
            const backendProc = spawn('node', ['index.js'], {
                cwd: 'server',
                stdio: 'pipe',
                env: { ...process.env, PORT: '5000', HOST: '127.0.0.1' },
            });
            spawnedProcesses.push(backendProc);
            await waitForServer(backendUrl, 15000);
            console.log('Backend server is ready on http://127.0.0.1:5000');
        } else {
            console.log('Backend server is already running on http://127.0.0.1:5000');
        }

        // 2. Ensure frontend Vite is running
        const frontendUrl = 'http://127.0.0.1:5173';
        const frontendRunning = await isPortOpen(frontendUrl);
        if (!frontendRunning) {
            console.log('Frontend Vite not detected on :5173. Spawning Vite dev server...');
            const frontendProc = spawn('npx.cmd', ['vite', '--host', '127.0.0.1', '--port', '5173'], {
                cwd: '.',
                stdio: 'pipe',
                env: { ...process.env, OBBS_API_PORT: '5000', OBBS_WEB_PORT: '5173' },
            });
            spawnedProcesses.push(frontendProc);
            await waitForServer(frontendUrl, 15000);
            console.log('Frontend server is ready on http://127.0.0.1:5173');
        } else {
            console.log('Frontend server is already running on http://127.0.0.1:5173');
        }

        // 3. Load credentials
        const credsFile = await readFile(new URL('../.local/demo-credentials.json', import.meta.url), 'utf8');
        const creds = JSON.parse(credsFile);
        const coordinatorEmail = 'retrieval-hospital@demo.local';
        const coordinatorPassword = creds[coordinatorEmail];
        if (!coordinatorPassword) throw new Error('Missing retrieval-hospital credentials in demo-credentials.json');

        // 4. Launch browser
        console.log('Launching headless browser via Playwright (channel: chrome)...');
        const browser = await chromium.launch({
            channel: 'chrome',
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox'],
        });
        const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const page = await context.newPage();

        const consoleErrors = [];
        const failedRequests = [];

        page.on('console', (msg) => {
            if (msg.type() === 'error') {
                const text = msg.text();
                // 401 is expected during initial unauthenticated session probe on /login
                if (!text.includes('401')) {
                    console.error(`[Browser Console Error]: ${text}`);
                    consoleErrors.push(text);
                }
            }
        });

        page.on('requestfailed', (req) => {
            const url = req.url();
            // Ignore optional external font / favicon failures and browser SSE stream cancellation
            if (!url.includes('favicon.ico') && !url.includes('/api/notifications/stream')) {
                console.error(`[Network Request Failed]: ${url} - ${req.failure()?.errorText}`);
                failedRequests.push({ url, error: req.failure()?.errorText });
            }
        });

        page.on('response', async (res) => {
            if (res.url().includes('clinical-score') || res.url().includes('rank-recipients')) {
                console.log(`[API Response ${res.status()}]: ${res.url()}`);
            }
        });

        // 5. Navigate to Login page
        console.log('Navigating to login page...');
        await page.goto('http://127.0.0.1:5173/login', { waitUntil: 'domcontentloaded' });

        // Fill credentials & submit
        console.log(`Submitting login for ${coordinatorEmail}...`);
        await page.fill('input[type="email"], input[name="email"]', coordinatorEmail);
        await page.fill('input[type="password"], input[name="password"]', coordinatorPassword);
        await page.click('button:has-text("Log in"), button.btn-primary');

        // Wait for dashboard to load
        await page.waitForURL(/.*dashboard.*/, { timeout: 10000 });
        console.log('Authenticated successfully. Navigated to dashboard.');

        // 6. Navigate to Organ Matching / Logistics Review
        console.log('Navigating to Organ Matching section...');
        await page.goto('http://127.0.0.1:5173/dashboard/organ-matching', { waitUntil: 'domcontentloaded' });

        // 7. Click "Ranked Waitlist" Subtab
        console.log('Clicking "Ranked Waitlist" tab...');
        const waitlistTabBtn = page.locator('button:has-text("Ranked Waitlist")');
        await waitlistTabBtn.waitFor({ state: 'visible', timeout: 5000 });
        await waitlistTabBtn.click();
        await page.waitForTimeout(600);

        // 8. Select Retrieval Event in dropdown (prefer kidneys event with full cohort)
        console.log('Selecting donor retrieval event from dropdown...');
        const eventSelect = page.locator('select').first();
        await eventSelect.waitFor({ state: 'visible', timeout: 5000 });

        const eventOptions = await eventSelect.locator('option').all();
        let selectedValue = null;
        for (const opt of eventOptions) {
            const text = (await opt.innerText()).toLowerCase();
            const val = await opt.getAttribute('value');
            if (val && text.includes('kidney')) {
                selectedValue = val;
                break;
            }
        }
        if (!selectedValue) {
            // fallback to first non-empty option
            for (const opt of eventOptions) {
                const val = await opt.getAttribute('value');
                if (val && val !== '') {
                    selectedValue = val;
                    break;
                }
            }
        }
        if (!selectedValue) throw new Error('No retrieval events available in dropdown!');
        await eventSelect.selectOption(selectedValue);
        console.log(`Selected retrieval event ID #${selectedValue}`);

        // 9. Click "Rank Waiting Recipients"
        console.log('Clicking "Rank Waiting Recipients" button...');
        const rankBtn = page.locator('button:has-text("Rank Waiting Recipients")');
        await rankBtn.click();

        // 10. Verify Ranked Cards & Tiers render
        console.log('Waiting for ranked waitlist cards to render...');
        await page.waitForSelector('text=Total Waitlist Evaluated', { timeout: 8000 });

        // Check metrics
        const totalEvaluatedText = await page.locator('text=Total Waitlist Evaluated').locator('..').innerText();
        const eligibleRankedText = await page.locator('text=Eligible Ranked Recipients').locator('..').innerText();
        const excludedText = await page.locator('text=Excluded by Hard Gates').locator('..').innerText();
        console.log('Summary metrics:', {
            totalEvaluated: totalEvaluatedText.split('\n')[1],
            eligibleRanked: eligibleRankedText.split('\n')[1],
            excluded: excludedText.split('\n')[1],
        });

        // Verify NOTTO tier badges
        const tierBadges = await page.locator('text=/Host Hospital|City \\/ Metro|State SOTTO|Regional ROTTO|National NOTTO/').allInnerTexts();
        console.log(`Rendered NOTTO tier badges count: ${tierBadges.length}`);
        if (tierBadges.length === 0) throw new Error('No NOTTO tier badges rendered!');

        // Verify score breakdowns
        const scoreBreakdownBadges = await page.locator('text=/Score Breakdown|Base Clinical|Waiting Time|Size:/').allInnerTexts();
        console.log(`Rendered score breakdown chips count: ${scoreBreakdownBadges.length}`);
        if (scoreBreakdownBadges.length === 0) throw new Error('No score breakdown chips rendered!');

        // Verify excluded candidates with rejection reasons
        const excludedHeader = await page.locator('text=/Excluded Waitlist Candidates/').isVisible();
        console.log('Excluded candidates section visible:', excludedHeader);
        const reasonBadges = await page.locator('text=/ABO_INCOMPATIBLE|POSITIVE_CROSSMATCH/').allInnerTexts();
        console.log(`Rendered exclusion reason badges: ${reasonBadges.join(', ')}`);
        if (reasonBadges.length === 0) throw new Error('No exclusion reason badges rendered!');

        // 11. Switch to "Doctor Papers & Clinical Matching" tab
        console.log('Switching to "Doctor Papers & Clinical Matching" tab...');
        const papersTabBtn = page.locator('button:has-text("Doctor Papers & Clinical Matching")');
        await papersTabBtn.click();
        await page.waitForTimeout(600);

        // Verify citations
        await page.locator('text=/Kamath PS|OPTN \\/ UNOS|Rao PS/').first().waitFor({ state: 'visible', timeout: 5000 });
        console.log('Doctor paper citations rendered cleanly.');

        // 12. Run the Clinical Compatibility Simulator
        console.log('Running Clinical Compatibility Simulator...');
        const computeBtn = page.locator('button:has-text("Compute Clinical")');
        await computeBtn.waitFor({ state: 'visible', timeout: 5000 });
        await computeBtn.scrollIntoViewIfNeeded();
        await computeBtn.click();

        // Verify simulator output
        await page.waitForSelector('text=Overall Clinical Compatibility Score', { timeout: 8000 });
        const scoreValue = await page.locator('text=Overall Clinical Compatibility Score').locator('..').innerText();
        console.log('Simulator Result:', scoreValue.replace(/\n+/g, ' '));

        // 13. Verify Zero Console Errors & Zero Failed Network Requests
        console.log('Checking for console errors and failed network requests...');
        if (consoleErrors.length > 0) {
            throw new Error(`Console errors detected during smoke test: ${consoleErrors.join(' | ')}`);
        }
        if (failedRequests.length > 0) {
            throw new Error(`Network requests failed during smoke test: ${JSON.stringify(failedRequests)}`);
        }

        console.log('=== UI Smoke Test Passed: ZERO console errors, ZERO failed network requests ===');
        await browser.close();
        return true;
    } finally {
        for (const proc of spawnedProcesses) {
            try {
                proc.kill('SIGINT');
            } catch {
                /* ignore */
            }
        }
    }
}

main().then(
    () => {
        console.log('Smoke test execution finished successfully.');
        process.exit(0);
    },
    (err) => {
        console.error('Smoke test execution failed:', err);
        process.exit(1);
    }
);
