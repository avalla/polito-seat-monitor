#!/usr/bin/env bun

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');

const DEFAULT_URLS = [
    'https://www.swas.polito.it/dotnet/eventi/eventi_liberi/iscrizioni_ev.aspx?id=465',
    'https://www.swas.polito.it/dotnet/eventi/eventi_liberi/iscrizioni_ev.aspx?id=466',
];
const DEFAULT_INTERVAL_MINUTES = 5;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_SNAPSHOT_DIR = path.join(__dirname, 'snapshots');

function parseArgs(argv) {
    const cliUrls = [];
    const config = {
        urls: [],
        intervalMinutes: Number(process.env.CHECK_INTERVAL_MINUTES || DEFAULT_INTERVAL_MINUTES),
        timeoutMs: Number(process.env.PAGE_TIMEOUT_MS || DEFAULT_TIMEOUT_MS),
        snapshotOnDetection: process.env.SNAPSHOT_ON_DETECTION !== 'false',
        snapshotDir: process.env.SNAPSHOT_DIR || DEFAULT_SNAPSHOT_DIR,
        continueAfterDetection: process.env.CONTINUE_AFTER_DETECTION === 'true',
        runOnce: process.env.RUN_ONCE === 'true',
        testTelegram: process.env.TEST_TELEGRAM === 'true',
        telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
        telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        const next = argv[i + 1];

        if (arg === '--interval-minutes' && next) {
            config.intervalMinutes = Number(next);
            i += 1;
        } else if (arg === '--timeout-ms' && next) {
            config.timeoutMs = Number(next);
            i += 1;
        } else if (arg === '--url' && next) {
            cliUrls.push(next);
            i += 1;
        } else if (arg === '--snapshot-dir' && next) {
            config.snapshotDir = path.resolve(next);
            i += 1;
        } else if (arg === '--no-snapshot') {
            config.snapshotOnDetection = false;
        } else if (arg === '--continue') {
            config.continueAfterDetection = true;
        } else if (arg === '--once') {
            config.runOnce = true;
        } else if (arg === '--test-telegram') {
            config.testTelegram = true;
        } else if (arg === '--help' || arg === '-h') {
            printHelp();
            process.exit(0);
        }
    }

    if (!Number.isFinite(config.intervalMinutes) || config.intervalMinutes <= 0) {
        throw new Error('`intervalMinutes` deve essere un numero maggiore di 0.');
    }

    if (!Number.isFinite(config.timeoutMs) || config.timeoutMs <= 0) {
        throw new Error('`timeoutMs` deve essere un numero maggiore di 0.');
    }

    const envUrls = parseUrlList(process.env.MONITOR_URLS || process.env.MONITOR_URL || DEFAULT_URLS);
    config.urls = cliUrls.length > 0 ? parseUrlList(cliUrls) : envUrls;

    if (config.urls.length === 0) {
        throw new Error('Devi specificare almeno un URL da monitorare.');
    }

    return config;
}

function parseUrlList(input) {
    const values = Array.isArray(input) ? input : [input];

    return values
        .flatMap((value) => String(value).split(/\r?\n|,/))
        .map((value) => value.trim())
        .filter(Boolean);
}

function printHelp() {
    console.log(`
Uso:
  bun monitor.js [opzioni]

Opzioni:
  --interval-minutes <n>  Intervallo tra i controlli (default: ${DEFAULT_INTERVAL_MINUTES})
  --timeout-ms <n>        Timeout richiesta HTTP (default: ${DEFAULT_TIMEOUT_MS})
  --url <url>             URL da monitorare; ripeti il flag per piu URL
  --snapshot-dir <path>   Cartella snapshot HTML (default: ./snapshots)
  --no-snapshot           Disabilita il salvataggio della snapshot HTML
  --continue              Continua a monitorare anche dopo il rilevamento
  --once                  Esegue un solo controllo e termina
  --test-telegram         Invia un messaggio di test su Telegram e termina
  --help, -h              Mostra questo aiuto

Variabili d'ambiente equivalenti:
  CHECK_INTERVAL_MINUTES, PAGE_TIMEOUT_MS, MONITOR_URL, MONITOR_URLS,
  SNAPSHOT_DIR, SNAPSHOT_ON_DETECTION, CONTINUE_AFTER_DETECTION, RUN_ONCE,
  TEST_TELEGRAM, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
`);
}

function nowStamp() {
    return new Date().toISOString();
}

function log(level, message) {
    console.log(`[${nowStamp()}] [${level}] ${message}`);
}

function sanitizeFilePart(value) {
    return value.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
}

function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeText(value) {
    return value.replace(/\s+/g, ' ').trim();
}

async function fetchHtml(url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(url, {
            signal: controller.signal,
            headers: {
                'user-agent': 'polito-seat-monitor/1.0 (+https://www.swas.polito.it/)',
            },
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status} ${response.statusText}`);
        }

        return await response.text();
    } finally {
        clearTimeout(timer);
    }
}

function extractAvailability(html) {
    const $ = cheerio.load(html);
    const table = $('#Pagina_grvElencoEventi_DXMainTable');

    if (!table.length) {
        throw new Error('Tabella eventi non trovata nell HTML ricevuto.');
    }

    const headers = table
        .find('thead th')
        .map((_, element) => normalizeText($(element).text()))
        .get();

    const row = table.find('tr[id*="DXDataRow"]').first();
    const cells = row
        .find('td')
        .map((_, element) => normalizeText($(element).text()))
        .get();

    const postiLiberiIndex = headers.findIndex((text) => /posti liberi/i.test(text));
    const groupRow = table.find('tr[id*="DXGroupRow"]').first();
    const eventTitle = normalizeText(groupRow.find('.Titolo').text()) || null;
    const eventDate = normalizeText(groupRow.find('.Data, .DataEvento').text()) || null;
    const rawValueFromCell =
        postiLiberiIndex >= 0 && postiLiberiIndex < cells.length ? cells[postiLiberiIndex] : null;
    const bodyText = normalizeText($('body').text());
    const regexMatch = bodyText.match(/Posti Liberi\s*(\d+)/i);
    const rawValue = rawValueFromCell || (regexMatch ? regexMatch[1] : null);
    const seats = rawValue ? Number.parseInt(rawValue, 10) : Number.NaN;

    return {
        eventTitle,
        eventDate,
        headers,
        cells,
        rawValue,
        seats,
        html,
    };
}

function saveHtmlSnapshot(config, detection) {
    if (!config.snapshotOnDetection) {
        return null;
    }

    fs.mkdirSync(config.snapshotDir, {recursive: true});

    const fileName = [
        sanitizeFilePart(detection.eventTitle || 'evento'),
        sanitizeFilePart(detection.monitorUrl),
        new Date().toISOString().replace(/[:.]/g, '-'),
        'availability.html',
    ].join('__');
    const fullPath = path.join(config.snapshotDir, fileName);

    fs.writeFileSync(fullPath, detection.html, 'utf8');
    return fullPath;
}

function renderDetectionBanner(details) {
    const lines = [
        '',
        '========================================',
        'DISPONIBILITA RILEVATA',
        '========================================',
        `Evento: ${details.eventLabel}`,
        `Posti liberi: ${details.seats}`,
        details.snapshotPath ? `Snapshot HTML: ${details.snapshotPath}` : 'Snapshot HTML: non salvata',
        '========================================',
        '',
    ];

    console.log(lines.join('\n'));
    process.stdout.write('\u0007');
}

async function sendTelegramNotification(config, details) {
    if (!config.telegramBotToken || !config.telegramChatId) {
        return {
            sent: false,
            reason: 'configurazione mancante',
        };
    }

    const messageLines = [
        'Disponibilita rilevata su Polito',
        `Evento: ${details.eventLabel}`,
        `Posti liberi: ${details.seats}`,
        `URL: ${details.monitorUrl}`,
    ];

    if (details.snapshotPath) {
        messageLines.push(`Snapshot HTML locale: ${details.snapshotPath}`);
    }

    const response = await fetch(
        `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`,
        {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                chat_id: config.telegramChatId,
                text: messageLines.join('\n'),
            }),
        },
    );

    if (!response.ok) {
        const body = await response.text();
        throw new Error(`Telegram API ${response.status}: ${body}`);
    }

    return {
        sent: true,
    };
}

async function runTelegramTest(config) {
    const result = await sendTelegramNotification(config, {
        eventLabel: 'Test configurazione Telegram',
        seats: 999,
        monitorUrl: config.urls[0],
        snapshotPath: null,
    });

    if (!result.sent) {
        throw new Error(`Invio test Telegram non eseguito: ${result.reason}`);
    }

    log('INFO', 'Messaggio di test Telegram inviato con successo.');
}

async function runCheck(config, monitorUrl, iteration) {
    const startedAt = Date.now();
    const html = await fetchHtml(monitorUrl, config.timeoutMs);
    const detection = extractAvailability(html);
    detection.monitorUrl = monitorUrl;
    const elapsedMs = Date.now() - startedAt;
    const eventLabel = [detection.eventDate, detection.eventTitle].filter(Boolean).join(' | ');

    if (!Number.isFinite(detection.seats)) {
        throw new Error(
            `Impossibile leggere il numero di posti liberi. Raw: ${JSON.stringify(detection.rawValue)}`,
        );
    }

    log(
        'CHECK',
        `Tentativo #${iteration} completato in ${elapsedMs} ms su ${monitorUrl}. Posti liberi: ${detection.seats}${
            eventLabel ? ` (${eventLabel})` : ''
        }`,
    );

    if (detection.seats > 0) {
        const snapshotPath = saveHtmlSnapshot(config, detection);
        renderDetectionBanner({
            eventLabel: eventLabel || 'Evento monitorato',
            seats: detection.seats,
            snapshotPath,
        });

        const telegramResult = await sendTelegramNotification(config, {
            eventLabel: eventLabel || "l'evento monitorato",
            seats: detection.seats,
            monitorUrl,
            snapshotPath,
        });

        log(
            'ALERT',
            `Disponibilita trovata. Notifica Telegram: ${
                telegramResult.sent ? 'inviata' : telegramResult.reason
            }.`,
        );

        return {
            found: true,
            snapshotPath,
            seats: detection.seats,
            eventLabel,
            monitorUrl,
        };
    }

    return {
        found: false,
        seats: detection.seats,
        eventLabel,
        monitorUrl,
    };
}

async function main() {
    const config = parseArgs(process.argv.slice(2));
    const intervalMs = config.intervalMinutes * 60 * 1000;

    if (config.testTelegram) {
        log('INFO', 'Eseguo test della notifica Telegram.');
        await runTelegramTest(config);
        return;
    }

    log('INFO', `Monitor avviato su ${config.urls.length} URL.`);
    log(
        'INFO',
        `Intervallo: ${config.intervalMinutes} minuti | snapshot HTML: ${config.snapshotOnDetection} | telegram: ${
            config.telegramBotToken && config.telegramChatId ? 'configurato' : 'non configurato'
        }`,
    );
    config.urls.forEach((url, index) => {
        log('INFO', `URL #${index + 1}: ${url}`);
    });

    let iteration = 1;

    while (true) {
        let shouldStop = false;

        for (const monitorUrl of config.urls) {
            try {
                const result = await runCheck(config, monitorUrl, iteration);

                if (result.found && !config.continueAfterDetection) {
                    log('INFO', `Arresto del monitor dopo il primo rilevamento su ${monitorUrl}.`);
                    shouldStop = true;
                    break;
                }
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                log('ERROR', `Controllo fallito al tentativo #${iteration} su ${monitorUrl}: ${message}`);

                if (config.runOnce) {
                    throw error;
                }
            }
        }

        if (config.runOnce) {
            log('INFO', 'Modalita --once completata.');
            break;
        }

        if (shouldStop) {
            break;
        }

        iteration += 1;
        log('WAIT', `Attendo ${config.intervalMinutes} minuti prima del prossimo controllo.`);
        await wait(intervalMs);
    }
}

main().catch((error) => {
    const message = error instanceof Error ? error.stack || error.message : String(error);
    log('FATAL', message);
    process.exitCode = 1;
});
