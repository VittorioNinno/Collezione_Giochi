# La mia collezione di giochi

Catalogo dei giochi da tavolo con filtri per giocatori, durata, difficoltà e categorie,
estrazione casuale ("Pesca un gioco") e un'area riservata per aggiungere e modificare i giochi.

I dati vivono nel foglio Google **Collezione Giochi – Database**: il sito li legge tramite
una piccola applicazione web di Google Apps Script, quindi ogni modifica al foglio compare
sul sito al successivo caricamento della pagina.

## Struttura

```
.
├── index.html            Struttura della pagina (intestazione, griglia, finestre)
├── config.js             Indirizzo dell'app web Apps Script e chiavi di salvataggio locali
├── favicon.svg           Icona del sito
├── .nojekyll             Dice a GitHub Pages di pubblicare i file così come sono
├── css/
│   ├── base.css          Colori, caratteri, reset, sfondo
│   ├── components.css    Intestazione, pulsanti, filtri, schede, finestre, avvisi
│   └── animations.css    Animazioni (e versione ridotta per chi le disattiva)
├── js/
│   ├── main.js           Avvio: costruisce i controlli, carica i dati, aggiorna l'interfaccia
│   ├── data.js           Sezioni, categorie, colori, scorciatoie; conversione dei dati del foglio
│   ├── api.js            Lettura/scrittura sul foglio, cache nel browser, PIN
│   ├── filters.js        Stato dei filtri, filtro e ordinamento
│   ├── grid.js           Griglia delle schede senza tremolio (animazioni FLIP, entrata, uscita)
│   ├── editor.js         Area riservata e modulo per aggiungere/modificare/eliminare
│   ├── transfer.js       Esporta (CSV, JSON), Importa da file, aggiornamento del documento
│   └── ui.js             Strumenti comuni: avvisi, finestre, numeri animati
├── data/
│   └── games.json        Copia di riserva usata se il foglio non risponde
├── assets/doc/           Icone usate dal documento stampabile (scaricate dallo script)
└── apps-script/
    └── Codice.gs         Codice dell'app web da incollare in Apps Script (non serve al sito)
```

## Modifiche frequenti

| Cosa | Dove |
|---|---|
| Colori del tema | `css/base.css`, sezione `:root` |
| Categorie e colore dei pallini | `js/data.js`, `GENRES` e `TAG_COLORS` |
| Scorciatoie "Stasera" | `js/data.js`, `PRESETS` |
| Filtri di durata | `js/data.js`, `DURATIONS` |
| Indirizzo dell'app web | `config.js`, `apiUrl` |
| PIN dell'area riservata | nel foglio, menu **Collezione → Imposta PIN** (non è scritto nel codice) |

## Provare il sito sul computer

Il sito usa i moduli JavaScript, quindi va aperto tramite un piccolo server e non con doppio clic:

```bash
python -m http.server 8000
```

poi apri http://localhost:8000

## Pubblicazione

Il sito è statico: basta caricare questi file sul ramo `main` del repository e attivare
GitHub Pages (Settings → Pages → Deploy from a branch → `main` / `/ (root)`).

## Documento stampabile

Lo script del foglio crea e aggiorna il Google Doc "Collezione Giochi – Edizione stampabile":
dal menu **Collezione → Aggiorna documento ora**, ogni notte (solo se il foglio è cambiato)
e circa un minuto dopo ogni salvataggio dal sito. Dal sito, nell'area riservata, ci sono
anche i pulsanti **Aggiorna documento** e **Apri documento**.

## PIN

Il PIN non compare né nel sito né nel codice dello script: è salvato nelle proprietà
dello script. Dopo l'accesso il browser conserva solo un gettone ricavato dal PIN; cambiando
il PIN tutti i gettoni smettono di funzionare. Dopo 10 tentativi sbagliati la scrittura si
blocca per 10 minuti.
