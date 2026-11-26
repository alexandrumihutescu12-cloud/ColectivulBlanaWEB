/**
 * COLECTIVUL BLANĂ — Backend înscrieri evenimente (Google Apps Script)
 * ======================================================================
 *
 * CE FACE:
 * - Primește înscrieri de la formularul de pe site (POST, JSON)
 * - Fiecare eveniment are propriul TAB (sheet) separat în același Google Sheet
 * - Validează datele (câmpuri obligatorii, vârstă 18+, confirmare + consimțământ)
 * - Fiecare înscriere poate ocupa mai multe locuri: 1 (persoana care se
 *   înscrie) + numărul de însoțitori (fiecare cu numele lui)
 * - Verifică live câte locuri sunt deja ocupate la evenimentul respectiv
 *   (capacitate implicită 20, cu excepții per eveniment)
 * - Refuză dacă nu mai sunt suficiente locuri libere pentru grup, sau dacă
 *   emailul e deja înscris la acel eveniment (verificare doar în tab-ul
 *   evenimentului respectiv — același email poate apărea la evenimente diferite)
 *
 * SECURITATE — ce face scriptul automat:
 * - Sanitizează orice text care ar putea fi interpretat ca formulă în Sheets
 *   (ex. cineva scrie "=IMPORTXML(...)" în câmpul Nume) — îi pune un apostrof
 *   în față, ca Sheets să-l trateze mereu ca text simplu, niciodată formulă.
 * - Limitează lungimea fiecărui câmp, ca să nu poată cineva trimite text uriaș.
 * - Are un câmp "honeypot" ascuns — dacă e completat (ceea ce fac boții
 *   automați, dar niciodată oamenii, pentru că e invizibil), cererea e
 *   acceptată aparent cu succes dar NU e salvată nicăieri.
 * - Limitează numărul de cereri pe minut (global, pe tot scriptul).
 * - Nu există nicio interogare SQL în tot scriptul, deci SQL injection
 *   clasic nu se aplică aici.
 *
 * CUM SE INSTALEAZĂ (o singură dată):
 * 1. Creează un Google Sheet nou (sau folosește unul existent).
 * 2. Creează 15 tab-uri (foi), redenumite EXACT așa (case-sensitive):
 *      "25 Septembrie"
 *      "26 Septembrie"
 *      "29 Septembrie"
 *      "3 Octombrie"
 *      "5 Octombrie"
 *      "10 Octombrie"
 *      "19 Octombrie"
 *      "24 Octombrie"
 *      "28 Octombrie"
 *      "31 Octombrie"
 *      "7 Noiembrie"
 *      "7 Noiembrie - Comunitatea DA"
 *      "11 Noiembrie"
 *      "24 Noiembrie"
 *      "26 Noiembrie"
 *    (Tab-ul "23 Octombrie" nu mai e folosit — evenimentul a fost amânat.
 *     Îl poți lăsa în Sheet pentru istoric, scriptul îl ignoră.)
 * 3. Pe primul rând din FIECARE tab, scrie exact aceste anteturi:
 *    Timestamp | Nume | Prenume | Telefon | Email | Varsta | NumeInsotitori | LocuriOcupate | Confirmare18 | Consimtamant
 * 4. Din meniul Sheet-ului: Extensions (Extensii) > Apps Script.
 * 5. Șterge codul din editor și lipește tot fișierul acesta.
 * 6. Sus, Deploy (Implementare) > New deployment (Implementare nouă).
 *    - Select type: Web app
 *    - Execute as: Me (tu)
 *    - Who has access: Anyone (Oricine)
 * 7. Copiază URL-ul generat (se termină în /exec) — acela e APPS_SCRIPT_URL
 *    pe care îl pui în pagina HTML de pe site.
 * 8. Dacă modifici scriptul ulterior, fă "Manage deployments" > edit >
 *    New version ca schimbările să apară live.
 *
 * ADĂUGAREA UNUI EVENIMENT NOU:
 * - Adaugă o intrare în EVENIMENTE_DETALII și una în EVENIMENTE_SHEET.
 * - Cheia trebuie să fie IDENTICĂ, caracter cu caracter, cu cea din pagina
 *   HTML (obiectul REGISTRATION_EVENTS): "<zi> <Luna> - <titlu>"
 *   (inclusiv diacritice, paranteze și ghilimele „ ”).
 * - Dacă are altă capacitate decât 20, adaug-o în CAPACITATE_PER_EVENIMENT.
 * - Creează tab-ul cu același nume ca valoarea din EVENIMENTE_SHEET, cu antetul.
 * - Fă redeploy (New version).
 * - Târgurile de Adopții (17 octombrie, 21 noiembrie) nu au înscriere,
 *   deci nu apar aici.
 *
 * EMAIL DE CONFIRMARE:
 * - La prima rulare, Google îți va cere să autorizezi scriptul să trimită
 *   emailuri în numele tău. Acceptă — fără asta, emailurile nu pleacă.
 * - Emailurile se trimit de pe adresa contului Google în care ai creat
 *   scriptul, cu numele afișat "Colectivul Blană".
 * - Un cont Gmail obișnuit poate trimite ~100 emailuri/zi (Workspace ~1500).
 * - Dacă trimiterea emailului eșuează, înscrierea RĂMÂNE salvată în Sheet —
 *   persoana vede un mesaj care îi spune să te contacteze direct.
 * - Dacă lași "ora" sau "locatie" goale într-un eveniment, rândul respectiv
 *   lipsește din email (pentru locație apare mesajul că va fi comunicată ulterior).
 */

var CAPACITATE_MAX = 20; // capacitate implicită
var MAX_INSOTITORI = 19;
var MAX_LUNGIME_CAMP = 100;
var MAX_CERERI_PE_MINUT = 15;

var EMAIL_ORGANIZATOR = 'colectivulblana@gmail.com';
var NUME_EXPEDITOR = 'Colectivul Blană';

var LOCATIE_PODUL_LUNG = 'Centrul de zi pentru Copii cu Dizabilități Podul Lung, Timișoara';

// Excepții de capacitate: cheia = exact cheia evenimentului din EVENIMENTE_SHEET
var CAPACITATE_PER_EVENIMENT = {
  '28 Octombrie - Workshop de fotografie cu suflet': 10,
  '24 Noiembrie - Curs educativ veterinar (De la abandon la responsabilitate)': 10
};

function capacitateEveniment(eveniment) {
  return CAPACITATE_PER_EVENIMENT[eveniment] || CAPACITATE_MAX;
}

// Detaliile afișate în emailul de confirmare, per eveniment.
var EVENIMENTE_DETALII = {
  '25 Septembrie - THOR – Lecția despre incluziune': {
    titlu: 'THOR – Lecția despre incluziune',
    data: 'Vineri, 25 septembrie 2026',
    ora: '18:00 – 20:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '26 Septembrie - Fauna sălbatică urbană': {
    titlu: 'Fauna sălbatică urbană',
    data: 'Sâmbătă, 26 septembrie 2026',
    ora: '14:00 – 16:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '29 Septembrie - NU ÎNTOARCE PRIVIREA': {
    titlu: 'NU ÎNTOARCE PRIVIREA',
    data: 'Marți, 29 septembrie 2026',
    ora: '18:00 – 20:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '3 Octombrie - Un pui nu apare din senin': {
    titlu: 'Un pui nu apare din senin',
    data: 'Sâmbătă, 3 octombrie 2026',
    ora: '14:00 – 16:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '5 Octombrie - Povestea animalului meu': {
    titlu: 'Povestea animalului meu',
    data: 'Luni, 5 octombrie 2026',
    ora: '18:00 – 20:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '10 Octombrie - Curs educațional pentru proprietari de câini și pisici': {
    titlu: 'Curs educațional pentru proprietari de câini și pisici',
    data: 'Sâmbătă, 10 octombrie 2026',
    ora: '14:00 – 16:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '19 Octombrie - Animalul, prietenul meu': {
    titlu: 'Animalul, prietenul meu',
    data: 'Luni, 19 octombrie 2026',
    ora: '18:00 – 20:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '24 Octombrie - Fauna sălbatică urbană': {
    titlu: 'Fauna sălbatică urbană',
    data: 'Sâmbătă, 24 octombrie 2026',
    ora: '14:00 – 16:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '28 Octombrie - Workshop de fotografie cu suflet': {
    titlu: 'Workshop de fotografie cu suflet',
    data: 'Miercuri, 28 octombrie 2026',
    ora: '18:00 – 20:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '31 Octombrie - Curs educațional pentru proprietari de câini și pisici': {
    titlu: 'Curs educațional pentru proprietari de câini și pisici',
    data: 'Sâmbătă, 31 octombrie 2026',
    ora: '14:00 – 16:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '7 Noiembrie - Atelier interactiv cu animale (Copiii nu fac ce le spunem)': {
    titlu: 'Atelier interactiv cu animale: Copiii nu fac ce le spunem',
    data: 'Sâmbătă, 7 noiembrie 2026',
    ora: '15:00 – 16:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '7 Noiembrie - Comunitatea care spune DA': {
    titlu: 'Comunitatea care spune „DA”',
    data: 'Sâmbătă, 7 noiembrie 2026',
    ora: '14:00 – 15:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '11 Noiembrie - Curs educativ veterinar (De la abandon la responsabilitate)': {
    titlu: 'Curs educativ veterinar: De la abandon la responsabilitate',
    data: 'Miercuri, 11 noiembrie 2026',
    ora: '18:00 – 20:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '24 Noiembrie - Curs educativ veterinar (De la abandon la responsabilitate)': {
    titlu: 'Curs educativ veterinar: De la abandon la responsabilitate',
    data: 'Marți, 24 noiembrie 2026',
    ora: '18:00 – 20:00',
    locatie: LOCATIE_PODUL_LUNG
  },
  '26 Noiembrie - Atelier interactiv cu animale (Familia nu se cumpără, se construiește)': {
    titlu: 'Atelier interactiv cu animale: Familia nu se cumpără, se construiește',
    data: 'Joi, 26 noiembrie 2026',
    ora: '18:00 – 20:00',
    locatie: LOCATIE_PODUL_LUNG
  }
};

// Cheia evenimentului (trimisă de site) -> numele tab-ului din Google Sheet
var EVENIMENTE_SHEET = {
  '25 Septembrie - THOR – Lecția despre incluziune': '25 Septembrie',
  '26 Septembrie - Fauna sălbatică urbană': '26 Septembrie',
  '29 Septembrie - NU ÎNTOARCE PRIVIREA': '29 Septembrie',
  '3 Octombrie - Un pui nu apare din senin': '3 Octombrie',
  '5 Octombrie - Povestea animalului meu': '5 Octombrie',
  '10 Octombrie - Curs educațional pentru proprietari de câini și pisici': '10 Octombrie',
  '19 Octombrie - Animalul, prietenul meu': '19 Octombrie',
  '24 Octombrie - Fauna sălbatică urbană': '24 Octombrie',
  '28 Octombrie - Workshop de fotografie cu suflet': '28 Octombrie',
  '31 Octombrie - Curs educațional pentru proprietari de câini și pisici': '31 Octombrie',
  '7 Noiembrie - Atelier interactiv cu animale (Copiii nu fac ce le spunem)': '7 Noiembrie',
  '7 Noiembrie - Comunitatea care spune DA': '7 Noiembrie - Comunitatea DA',
  '11 Noiembrie - Curs educativ veterinar (De la abandon la responsabilitate)': '11 Noiembrie',
  '24 Noiembrie - Curs educativ veterinar (De la abandon la responsabilitate)': '24 Noiembrie',
  '26 Noiembrie - Atelier interactiv cu animale (Familia nu se cumpără, se construiește)': '26 Noiembrie'
};

/**
 * Curăță un text: taie spațiile, limitează lungimea, și pune un apostrof
 * în față dacă textul începe cu un caracter care ar putea fi interpretat
 * ca formulă în Google Sheets (=, +, -, @).
 */
function sanitizeText(val, maxLen) {
  var text = (val || '').toString().trim();
  if (text.length > maxLen) {
    text = text.substring(0, maxLen);
  }
  if (/^[=+\-@]/.test(text)) {
    text = "'" + text;
  }
  return text;
}

/** Limitează numărul total de cereri (POST) pe minut, global. */
function verificaRateLimit() {
  var cache = CacheService.getScriptCache();
  var cheie = 'cereri_pe_minut';
  var curent = parseInt(cache.get(cheie), 10);
  if (isNaN(curent)) curent = 0;

  if (curent >= MAX_CERERI_PE_MINUT) {
    return false;
  }

  cache.put(cheie, (curent + 1).toString(), 60);
  return true;
}

function doPost(e) {
  if (!verificaRateLimit()) {
    return jsonOutput({ status: 'error', message: 'Prea multe cereri într-un timp scurt. Încearcă din nou peste un minut.' });
  }

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (lockErr) {
    return jsonOutput({ status: 'error', message: 'Server ocupat, încearcă din nou în câteva secunde.' });
  }

  try {
    var data = JSON.parse(e.postData.contents);

    // ============ HONEYPOT ============
    // Câmp invizibil pentru oameni. Dacă e completat, e aproape sigur un bot.
    if ((data.website || '').toString().trim().length > 0) {
      return jsonOutput({ status: 'ok', message: 'Te-ai înscris cu succes!', locuriRamase: null });
    }

    var eveniment = (data.eveniment || '').toString().trim();
    var nume = sanitizeText(data.nume, MAX_LUNGIME_CAMP);
    var prenume = sanitizeText(data.prenume, MAX_LUNGIME_CAMP);
    var telefon = sanitizeText(data.telefon, 30);
    var email = sanitizeText((data.email || '').toString().toLowerCase(), 200);
    var varsta = parseInt(data.varsta, 10);
    var confirmare18 = data.confirmare18 === true;
    var consimtamant = data.consimtamant === true;

    var insotitoriNume = [];
    if (Array.isArray(data.insotitoriNume)) {
      insotitoriNume = data.insotitoriNume
        .map(function (n) { return sanitizeText(n, MAX_LUNGIME_CAMP); })
        .filter(function (n) { return n.length > 0; })
        .slice(0, MAX_INSOTITORI);
    }
    var insotitori = insotitoriNume.length;

    var sheetName = EVENIMENTE_SHEET[eveniment];
    if (!sheetName) {
      return jsonOutput({ status: 'error', message: 'Eveniment invalid.' });
    }

    var capacitate = capacitateEveniment(eveniment);

    if (!nume || !prenume || !telefon || !email || isNaN(varsta)) {
      return jsonOutput({ status: 'error', message: 'Toate câmpurile sunt obligatorii.' });
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return jsonOutput({ status: 'error', message: 'Adresa de email nu pare validă.' });
    }
    if (!confirmare18 || !consimtamant) {
      return jsonOutput({ status: 'error', message: 'Trebuie bifate ambele confirmări (vârstă și acord date).' });
    }
    if (varsta < 18 || varsta > 120) {
      return jsonOutput({ status: 'error', message: 'Vârstă invalidă, sau înscrierea este permisă doar persoanelor peste 18 ani.' });
    }

    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
    if (!sheet) {
      return jsonOutput({ status: 'error', message: 'Configurare server incompletă (tab "' + sheetName + '" lipsă).' });
    }

    var values = sheet.getDataRange().getValues();
    var locuriOcupateEveniment = 0;
    var dejaInscris = false;

    for (var i = 1; i < values.length; i++) {
      var randEmail = (values[i][4] || '').toString().trim().toLowerCase();
      var randLocuri = parseInt(values[i][7], 10);
      if (isNaN(randLocuri)) randLocuri = 1;

      if (values[i][1] || values[i][4]) {
        locuriOcupateEveniment += randLocuri;
        if (randEmail === email) {
          dejaInscris = true;
        }
      }
    }

    if (dejaInscris) {
      return jsonOutput({ status: 'error', message: 'Ai deja o rezervare la acest eveniment cu acest email. Dacă întâmpini dificultăți, scrie-ne la colectivulblana@gmail.com.' });
    }

    var locuriNecesare = 1 + insotitori;
    var locuriDisponibile = capacitate - locuriOcupateEveniment;

    if (locuriOcupateEveniment >= capacitate) {
      return jsonOutput({ status: 'full', message: 'Ne pare rău, s-au ocupat toate cele ' + capacitate + ' locuri la acest eveniment. Pentru întrebări, scrie-ne la colectivulblana@gmail.com.' });
    }

    if (locuriNecesare > locuriDisponibile) {
      return jsonOutput({
        status: 'full',
        message: 'Nu mai sunt suficiente locuri pentru tine și cei ' + insotitori + ' însoțitori — mai sunt doar ' + locuriDisponibile + ' din ' + capacitate + ' libere. Încearcă cu mai puțini însoțitori sau scrie-ne la colectivulblana@gmail.com.'
      });
    }

    sheet.appendRow([
      new Date(),
      nume,
      prenume,
      telefon,
      email,
      varsta,
      insotitoriNume.join('; '),
      locuriNecesare,
      'Da',
      'Da'
    ]);

    var locuriRamase = locuriDisponibile - locuriNecesare;

    // Trimitem emailul de confirmare. Dacă trimiterea eșuează (de ex. s-a atins
    // cota zilnică), înscrierea RĂMÂNE salvată.
    var emailTrimis = trimiteEmailConfirmare(
      email, prenume, nume, eveniment, insotitoriNume, locuriNecesare
    );

    var mesajSucces = 'Te-ai înscris cu succes! Ți-am rezervat ' +
      locuriNecesare + ' loc' + (locuriNecesare > 1 ? 'uri' : '') + '.';

    if (emailTrimis) {
      mesajSucces += ' Ți-am trimis un email de confirmare la ' + email + '.';
    } else {
      mesajSucces += ' Rezervarea e înregistrată, dar nu am putut trimite emailul de confirmare. Pentru orice nelămurire, scrie-ne la ' + EMAIL_ORGANIZATOR + '.';
    }

    return jsonOutput({
      status: 'ok',
      message: mesajSucces,
      locuriRamase: locuriRamase
    });

  } catch (err) {
    return jsonOutput({ status: 'error', message: 'A apărut o eroare neașteptată. Încearcă din nou.' });
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var locuriRamase = {};

  Object.keys(EVENIMENTE_SHEET).forEach(function (eveniment) {
    var sheetName = EVENIMENTE_SHEET[eveniment];
    var sheet = ss.getSheetByName(sheetName);
    var locuriOcupate = 0;

    if (sheet) {
      var values = sheet.getDataRange().getValues();
      for (var i = 1; i < values.length; i++) {
        if (values[i][1] || values[i][4]) {
          var randLocuri = parseInt(values[i][7], 10);
          if (isNaN(randLocuri)) randLocuri = 1;
          locuriOcupate += randLocuri;
        }
      }
    }

    locuriRamase[eveniment] = Math.max(0, capacitateEveniment(eveniment) - locuriOcupate);
  });

  return jsonOutput({ status: 'ok', locuriRamase: locuriRamase });
}

/**
 * RULEAZĂ ACEASTĂ FUNCȚIE MANUAL, O SINGURĂ DATĂ, ca să autorizezi scriptul
 * să trimită emailuri.
 *
 * Cum: în editorul Apps Script, alege "autorizeazaSiTesteazaEmail" din lista
 * de funcții de sus, apoi apasă Run (▶). Google îți va cere permisiunea —
 * acceptă. Vei primi un email de test la adresa organizatorului.
 *
 * După ce merge, fă Deploy > Manage deployments > Edit > New version.
 */
function autorizeazaSiTesteazaEmail() {
  var cotaRamasa = MailApp.getRemainingDailyQuota();

  MailApp.sendEmail({
    to: EMAIL_ORGANIZATOR,
    subject: 'Test: autorizare email Colectivul Blană',
    body: 'Autorizarea a reușit. Scriptul poate trimite emailuri de confirmare.\n\n' +
          'Emailuri rămase azi: ' + cotaRamasa,
    name: NUME_EXPEDITOR
  });

  Logger.log('Email de test trimis. Cotă rămasă azi: ' + cotaRamasa);
  return 'OK — verifică inbox-ul ' + EMAIL_ORGANIZATOR + '. Cotă rămasă: ' + cotaRamasa;
}

/**
 * Trimite emailul de confirmare a rezervării.
 * Întoarce true dacă a reușit, false dacă a eșuat. Eșecul NU anulează
 * înscrierea deja salvată în Sheet.
 */
function trimiteEmailConfirmare(email, prenume, nume, eveniment, insotitoriNume, locuriNecesare) {
  try {
    var det = EVENIMENTE_DETALII[eveniment] || { titlu: eveniment, data: '', ora: '', locatie: '' };

    var subiect = 'Confirmare rezervare: ' + det.titlu + ' | Colectivul Blană';

    // Rândurile cu detalii — le includem doar pe cele completate
    var randuriDetalii = '';
    if (det.data) {
      randuriDetalii += '<tr><td style="padding:6px 0;color:#8a7a63;width:110px;">Data</td><td style="padding:6px 0;color:#2b2118;font-weight:bold;">' + det.data + '</td></tr>';
    }
    if (det.ora) {
      randuriDetalii += '<tr><td style="padding:6px 0;color:#8a7a63;">Ora</td><td style="padding:6px 0;color:#2b2118;font-weight:bold;">' + det.ora + '</td></tr>';
    }
    if (det.locatie) {
      randuriDetalii += '<tr><td style="padding:6px 0;color:#8a7a63;">Locația</td><td style="padding:6px 0;color:#2b2118;font-weight:bold;">' + det.locatie + '</td></tr>';
    }
    randuriDetalii += '<tr><td style="padding:6px 0;color:#8a7a63;">Locuri</td><td style="padding:6px 0;color:#2b2118;font-weight:bold;">' + locuriNecesare + '</td></tr>';

    var sectiuneInsotitori = '';
    if (insotitoriNume.length > 0) {
      sectiuneInsotitori =
        '<p style="margin:18px 0 6px 0;font-size:14px;color:#4A5A43;">Însoțitori înregistrați:</p>' +
        '<ul style="margin:0;padding-left:20px;color:#2b2118;font-size:14px;">';
      for (var i = 0; i < insotitoriNume.length; i++) {
        sectiuneInsotitori += '<li style="padding:2px 0;">' + escapeHtml(insotitoriNume[i]) + '</li>';
      }
      sectiuneInsotitori += '</ul>';
    }

    var avertismentLocatie = '';
    if (!det.locatie) {
      avertismentLocatie =
        '<p style="margin:18px 0 0 0;padding:12px 14px;background:#fff4e6;border-radius:8px;font-size:13px;color:#8a6a3a;">' +
        'Locația exactă îți va fi comunicată în zilele următoare, printr-un email separat.' +
        '</p>';
    }

    var corpHtml =
      '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#FDF9F3;border-radius:16px;">' +
        '<h2 style="margin:0 0 4px 0;color:#16301f;font-size:20px;">Rezervarea ta e confirmată</h2>' +
        '<p style="margin:0 0 18px 0;color:#e8763c;font-size:16px;font-weight:bold;">' + escapeHtml(det.titlu) + '</p>' +

        '<p style="font-size:14px;color:#4A5A43;line-height:1.6;margin:0 0 16px 0;">' +
          'Bună, ' + escapeHtml(prenume) + '! Îți confirmăm rezervarea la acest eveniment. ' +
          'Te rugăm să ajungi cu câteva minute înainte de ora de început.' +
        '</p>' +

        '<table style="width:100%;border-collapse:collapse;font-size:14px;border-top:1px solid #eaddc7;border-bottom:1px solid #eaddc7;margin:6px 0;">' +
          randuriDetalii +
        '</table>' +

        sectiuneInsotitori +
        avertismentLocatie +

        '<p style="margin:20px 0 0 0;font-size:13px;color:#4A5A43;line-height:1.6;">' +
          'Dacă nu mai poți ajunge, te rugăm să ne anunți la ' +
          '<a href="mailto:' + EMAIL_ORGANIZATOR + '" style="color:#d97736;font-weight:bold;text-decoration:none;">' + EMAIL_ORGANIZATOR + '</a>, ' +
          'ca să putem oferi locul altcuiva.' +
        '</p>' +

        '<p style="margin:22px 0 0 0;padding-top:16px;border-top:1px solid #eaddc7;font-size:11px;color:#9a8a72;line-height:1.5;text-align:center;">' +
          'Proiect finanțat prin programul „O Comunitate 2026" de Direcția de Asistență Socială a Municipiului Timișoara' +
        '</p>' +
      '</div>';

    // Variantă text simplu, pentru clienții de email care nu afișează HTML
    var corpText =
      'Rezervarea ta e confirmată: ' + det.titlu + '\n\n' +
      'Bună, ' + prenume + '!\n\n' +
      (det.data ? 'Data: ' + det.data + '\n' : '') +
      (det.ora ? 'Ora: ' + det.ora + '\n' : '') +
      (det.locatie ? 'Locația: ' + det.locatie + '\n' : 'Locația exactă îți va fi comunicată în zilele următoare.\n') +
      'Locuri rezervate: ' + locuriNecesare + '\n' +
      (insotitoriNume.length > 0 ? 'Însoțitori: ' + insotitoriNume.join(', ') + '\n' : '') +
      '\nDacă nu mai poți ajunge, anunță-ne la ' + EMAIL_ORGANIZATOR + '.\n\n' +
      'Proiect finanțat prin programul "O Comunitate 2026" de Direcția de Asistență Socială a Municipiului Timișoara';

    MailApp.sendEmail({
      to: email,
      subject: subiect,
      body: corpText,
      htmlBody: corpHtml,
      name: NUME_EXPEDITOR,
      replyTo: EMAIL_ORGANIZATOR
    });

    return true;

  } catch (err) {
    console.error('Eroare trimitere email la ' + email + ': ' + err);
    Logger.log('Eroare trimitere email: ' + err);
    return false;
  }
}

/** Scapă caracterele HTML, ca un nume să nu poată injecta markup în email. */
function escapeHtml(text) {
  return (text || '').toString()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function jsonOutput(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}