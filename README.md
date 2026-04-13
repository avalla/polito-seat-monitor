# Polito Seat Monitor

Script standalone con `Bun + fetch + cheerio` per monitorare uno o piu URL di pagine eventi:

`https://www.swas.polito.it/dotnet/eventi/eventi_liberi/iscrizioni_ev.aspx?id=464`

Gli URL di default sono hardcoded direttamente in [monitor.js](/Users/andrea/dev/node/reserve-my-place/polito-seat-monitor/monitor.js) nella costante `DEFAULT_URLS`.

## Approccio

La pagina espone già nell'HTML iniziale una tabella eventi (`#Pagina_grvElencoEventi_DXMainTable`) con una colonna visibile chiamata `Posti Liberi`, quindi non serve un browser automatico.

Lo script:

- scarica periodicamente l'HTML con `fetch`
- fa parsing con `cheerio`
- individua dinamicamente la colonna `Posti Liberi`
- legge il valore della riga evento
- usa un fallback sul testo completo della pagina se il markup cambia leggermente
- se il numero diventa maggiore di `0`, stampa un avviso molto evidente
- invia una notifica via Telegram Bot API
- salva una snapshot HTML al momento del rilevamento
- puo controllare piu URL nello stesso ciclo

## Installazione

Usa Bun.

```bash
cd /Users/andrea/dev/node/reserve-my-place/polito-seat-monitor
bun install
```

Poi copia `.env.example` in `.env` e compila i valori Telegram.

Se preferisci, puoi anche ignorare `.env` per gli URL e modificare direttamente `DEFAULT_URLS` nel file.

## Esecuzione

Controllo ogni 5 minuti:

```bash
cd /Users/andrea/dev/node/reserve-my-place/polito-seat-monitor
bun monitor.js --interval-minutes 5
```

Con piu URL da CLI:

```bash
bun monitor.js \
  --url "https://www.swas.polito.it/dotnet/eventi/eventi_liberi/iscrizioni_ev.aspx?id=464" \
  --url "https://www.swas.polito.it/dotnet/eventi/eventi_liberi/iscrizioni_ev.aspx?id=999" \
  --interval-minutes 5
```

Continua anche dopo il primo rilevamento:

```bash
bun monitor.js --interval-minutes 5 --continue
```

Esegue un solo controllo e termina:

```bash
bun monitor.js --once
```

Invia un messaggio di test su Telegram e termina:

```bash
bun monitor.js --test-telegram
```

## Opzioni

```bash
bun monitor.js --help
```

Opzioni principali:

- `--interval-minutes <n>` imposta l'intervallo tra i controlli
- `--timeout-ms <n>` imposta il timeout della richiesta HTTP
- `--url <url>` aggiunge un URL da monitorare; puoi ripeterlo piu volte
- `--no-snapshot` disattiva il salvataggio della snapshot HTML
- `--snapshot-dir <path>` cambia la cartella snapshot
- `--continue` continua dopo il primo rilevamento
- `--once` esegue un singolo controllo
- `--test-telegram` invia un messaggio di test Telegram e termina

## Telegram

Variabili richieste nel `.env`:

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_CHAT_ID`
- `MONITOR_URLS` oppure `MONITOR_URL`

Quando trova posti liberi, lo script invia un messaggio Telegram con:

- evento
- numero di posti liberi
- URL monitorato
- path locale della snapshot HTML, se salvata

Per verificare subito che bot e chat id siano corretti:

```bash
bun monitor.js --test-telegram
```

## Snapshot

Al rilevamento lo script salva l'HTML della pagina in:

`/Users/andrea/dev/node/reserve-my-place/polito-seat-monitor/snapshots`
