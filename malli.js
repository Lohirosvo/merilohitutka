/* Merilohitutka – malli.js
 * Paluuikkunan laskenta. Puhtaat funktiot: ei verkkoa, ei käyttöliittymää.
 * Toimii selaimessa (window.Malli) ja Nodessa (module.exports) testejä varten.
 */
(function (root) {
  'use strict';

  const OLETUKSET = {
    kohdeNimi: 'Köpmanholmen',
    kohdeLat: 63.806844,   // 63°48'24.64" N (Hannun antama)
    kohdeLon: 22.671069,   // 22°40'15.85" E
    // v23 (Hannu 14.11.2026: "Lisätään Ohtakari"): toinen paluukohde Lohtajan vesille; paluu lasketaan lähempään.
    // Ohtakarin venesatama 64,08944 23,40594 (predictwind.com); tyhjä nimi = ei käytössä.
    kohde2Nimi: 'Ohtakari',
    kohde2Lat: 64.08944,
    kohde2Lon: 23.40594,
    rajaKeskituuli: 10,    // m/s, Hannun raja
    rajaPuuska: 14,        // m/s, ehdotus (säädettävä)
    nopeusNouseva: 25,     // km/h, Hannun 25–35 alapää: tällä lasketaan lähtöhetki
    nopeusKova: 8,         // km/h, "tosikova keli"
    nopeusTyyni: 35,       // km/h, Hannun 35–40 alapää
    reittikerroin: 1.2,    // suora viiva × kerroin = arvioitu reitin pituus (arvio, säädä)
    marginaaliMin: 0,      // Hannun valinta: ei marginaalia
    tuuliEnnakkoMin: 60,   // muut alueet (v13): keltainen, kun ennusteen mukaan raja ylittyy tämän ajan sisällä
    esivaroitusMin: 30,    // keltainen näin monta min ennen viimeistä lähtöhetkeä (ei siirrä lähtöhetkeä)
    alakanttiEro: 2,       // m/s: asema mittaa näin paljon ennustetta enemmän -> keltainen
    nakyvyysRaja: 1000,    // m: Tankarin näkyvyys alle tämän -> keltainen
    havaintoVanhaMin: 60,  // havaintoa vanhempi kuin tämä ei ratkaise tilaa
    ennusteVanhaH: 6,      // v73: ennuste haettu yli näin monta tuntia sitten -> ei vihreää (arvio, säädettävä)
    sijaintiVanhaMin: 30,  // v73: GPS-paikka tätä vanhempi -> ei vihreää (arvio, säädettävä)
    alueSadeKm: 50,        // kauempana kohteesta (esim. kotona) paluuikkunaa ei lasketa
    // v25 (Hannu 15.11.2026): paluu Köpmanholmeniin turvallisen veden pisteen kautta ("Ennallaan köpmanholmen mutta pisteen
    // kautta"; "Jos kova keli 15 m/s turvallisempi. Muuten 1."): normaalisti ensimmäinen piste (Luoto), kovalla kelillä
    // (keskituuli ≥ kovaKeli havainnossa tai ennusteessa 2 h sisällä) lähin piste. kohdeKautta asetetaan sovelluksessa.
    kovaKeli: 15,          // m/s keskituuli
    // Asema: FMI:n asemanumero (101661 = Kokkola Tankar, varmistettu sijainnista) tai "Nimi@lat,lon" = lähin asema pisteestä.
    // Kallanin piste = majakan sijainti (Hannu 9.11.2026: 63°45'05.29" N, 22°31'21.95" E). Asemanumeroa ei löytynyt.
    asemat: ['Pietarsaari Kallan@63.7515,22.5228', '101661']
  };

  function rad(d) { return d * Math.PI / 180; }

  /* v73 (1.1.2027): tyhjä tai kelvoton asetus ei saa poistaa hälytystä. Vertailu puuttuvaan rajaan on aina epätosi, joten
     tyhjäksi jätetty tuuliraja näytti vihreää 18 m/s:ssa. Kelvoton arvo korvataan oletuksella. */
  const NOLLAA_SUUREMMAT = ['rajaKeskituuli', 'rajaPuuska', 'nopeusNouseva', 'nopeusKova', 'nopeusTyyni', 'reittikerroin',
    'havaintoVanhaMin', 'alueSadeKm', 'ennusteVanhaH', 'sijaintiVanhaMin', 'kovaKeli'];
  const LUVUT = ['marginaaliMin', 'tuuliEnnakkoMin', 'esivaroitusMin', 'alakanttiEro', 'nakyvyysRaja'];
  const onLuku = v => typeof v === 'number' && isFinite(v);
  function kelpaako(k, v) { return NOLLAA_SUUREMMAT.includes(k) ? onLuku(v) && v > 0 : onLuku(v); }
  function kelpoAsetukset(asetukset) {
    const a = Object.assign({}, OLETUKSET, asetukset || {});
    for (const k of NOLLAA_SUUREMMAT.concat(LUVUT)) if (!kelpaako(k, a[k])) a[k] = OLETUKSET[k];
    if (!onLuku(a.kohdeLat) || !onLuku(a.kohdeLon)) { a.kohdeLat = OLETUKSET.kohdeLat; a.kohdeLon = OLETUKSET.kohdeLon; }
    return a;
  }

  /** "35 min", "3 h", "2 vrk": tiedon ikä. */
  function ikaTeksti(minuutit) {
    const m = Math.max(0, Math.round(minuutit));
    return m < 90 ? m + ' min' : m < 48 * 60 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' vrk';
  }
  function kello(d) { return String(d.getHours()).padStart(2, '0') + '.' + String(d.getMinutes()).padStart(2, '0'); }

  /* v73: riittääkö ennuste vihreään? Palauttaa puutteet tekstinä. haettu = haun hetki (ms tai Date); undefined = ei tarkisteta,
     null = hetki ei tiedossa. tarveMin = miten pitkälle ennusteen pitää ulottua. */
  function ennusteenPuutteet(ennuste, haettu, nyt, a, tarveMin) {
    if (!ennuste.length) return ['Ennustetta ei ole: tuulen nousu ei näy etukäteen'];
    const p = [], loppu = ennuste[ennuste.length - 1].t;
    if (haettu === null) p.push('Ennusteen hakuaika ei ole tiedossa');
    else if (haettu !== undefined) {
      const ika = (nyt - haettu) / 60000;
      if (ika > a.ennusteVanhaH * 60) p.push('Ennuste haettu ' + ikaTeksti(ika) + ' sitten: uudempaa ei ole saatu');
    }
    if ((loppu - nyt) / 60000 < tarveMin) p.push(loppu > nyt ? 'Ennuste loppuu jo klo ' + kello(loppu) : 'Ennuste on loppunut klo ' + kello(loppu));
    return p;
  }

  /** Isoympyräetäisyys km (haversine, R = 6371 km). */
  function etaisyysKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  /** Matka-aika minuutteina. */
  function aikaMin(km, kmh) {
    if (!(kmh > 0) || !isFinite(km)) return NaN;
    return km / kmh * 60;
  }

  /**
   * Ensimmäinen hetki, jolloin arvo saavuttaa rajan. Rivien välissä lineaarinen interpolointi.
   * rivit: [{t: Date, [kentta]: number}] aikajärjestyksessä. Palauttaa Date tai null.
   */
  function ylitysHetki(rivit, kentta, raja) {
    let edellinen = null;
    for (const r of rivit) {
      const v = r[kentta];
      if (!isFinite(v)) continue;
      if (v >= raja) {
        if (!edellinen) return new Date(r.t.getTime());
        const v0 = edellinen[kentta];
        const f = (raja - v0) / (v - v0);
        const t0 = edellinen.t.getTime();
        return new Date(t0 + f * (r.t.getTime() - t0));
      }
      edellinen = r;
    }
    return null;
  }

  /** Ennusteen arvo hetkellä t (lineaarinen interpolointi). */
  function arvoHetkella(rivit, kentta, t) {
    const ms = t.getTime();
    let ed = null;
    for (const r of rivit) {
      if (!isFinite(r[kentta])) continue;
      if (r.t.getTime() >= ms) {
        if (!ed) return r[kentta];
        const f = (ms - ed.t.getTime()) / (r.t.getTime() - ed.t.getTime());
        return ed[kentta] + f * (r[kentta] - ed[kentta]);
      }
      ed = r;
    }
    return ed ? ed[kentta] : NaN;
  }

  /* v74 (1.1.2027): ylitys haetaan tästä hetkestä eteenpäin. Ennen mukana oli myös edellinen tunti, joten "LÄHDE NYT" jäi
     näkyviin jopa tunniksi sen jälkeen, kun ennusteen tuuli oli jo laskenut rajan alle. Nykyhetken arvo lasketaan tuntien väliltä. */
  function ennusteNysta(rivit, nyt) {
    const ennen = rivit.some(r => r.t <= nyt), jalkeen = rivit.filter(r => r.t > nyt);
    return ennen ? [{ t: new Date(nyt.getTime()), ws: arvoHetkella(rivit, 'ws', nyt), wg: arvoHetkella(rivit, 'wg', nyt) }].concat(jalkeen) : jalkeen;
  }

  /** Yhdistää kahden pisteen ennusteet: joka tunnille suurempi keskituuli ja suurempi puuska. */
  function yhdistaEnnusteet(a, b) {
    if (!a || !a.length) return b || [];
    if (!b || !b.length) return a;
    const map = new Map();
    for (const r of a.concat(b)) {
      const k = r.t.getTime();
      const vanha = map.get(k);
      if (!vanha) { map.set(k, { t: r.t, ws: r.ws, wg: r.wg, wd: r.wd }); continue; }
      vanha.ws = maxNum(vanha.ws, r.ws);
      vanha.wg = maxNum(vanha.wg, r.wg);
    }
    return Array.from(map.values()).sort((x, y) => x.t - y.t);
  }

  function maxNum(x, y) {
    if (!isFinite(x)) return y;
    if (!isFinite(y)) return x;
    return Math.max(x, y);
  }

  /**
   * Paluuikkunan arvio.
   * syote: { nyt: Date, sijainti: {lat, lon}|null, asetukset, havainnot: [{nimi, aika: Date, ws, wg, vis}], ennuste: [{t, ws, wg}],
   *          v73: ennusteHaettu (ms|null), sijaintiAika (ms|null); pois jätettynä ikää ei tarkisteta }
   * v73: vihreä vain, kun ennuste on tuore ja ulottuu riittävän pitkälle ja GPS-paikka on tuore. Muuten keltainen ja
   * tulos.vajaa = true (keltainen vain puuttuvan tai vanhan tiedon takia, ei tuulen).
   */
  function arvioi(syote) {
    const a = kelpoAsetukset(syote.asetukset);
    const nyt = syote.nyt;
    const tulos = {
      tila: 'tuntematon', // vihrea | keltainen | punainen | tuntematon
      syyt: [],
      matkaSuoraKm: NaN, matkaKm: NaN,
      paluu: { nouseva: NaN, kova: NaN, tyyni: NaN },
      ylitys: null, ylitysSyy: null,
      lahtoViimeistaan: null, minuuttiaLahtoon: NaN,
      kaukana: false, vajaa: false, sijaintiIkaMin: NaN
    };
    let taso = 0; // 0 vihreä, 1 keltainen, 2 punainen
    const nosta = (t, syy) => { taso = Math.max(taso, t); tulos.syyt.push(syy); };
    const puutteet = [];   // v73

    // 1. Matka ja paluuajat
    if (syote.sijainti && isFinite(syote.sijainti.lat)) {
      tulos.matkaSuoraKm = etaisyysKm(syote.sijainti.lat, syote.sijainti.lon, a.kohdeLat, a.kohdeLon);
      tulos.matkaKm = tulos.matkaSuoraKm * a.reittikerroin;
      const kautta = (Array.isArray(a.kohdeKautta) ? a.kohdeKautta : []).filter(p => p && isFinite(p.lat) && isFinite(p.lon));
      if (kautta.length) {   // v25: avomeriosuus suoraan pisteeseen, sisäosuus pisteestä kohteeseen × reittikerroin
        const kova = kovaKeli(syote, a, nyt);
        let p = kautta[0];
        if (kova) for (const x of kautta) if (etaisyysKm(syote.sijainti.lat, syote.sijainti.lon, x.lat, x.lon) < etaisyysKm(syote.sijainti.lat, syote.sijainti.lon, p.lat, p.lon)) p = x;
        const avoKm = etaisyysKm(syote.sijainti.lat, syote.sijainti.lon, p.lat, p.lon), sisaKm = etaisyysKm(p.lat, p.lon, a.kohdeLat, a.kohdeLon);
        tulos.matkaKm = avoKm + sisaKm * a.reittikerroin;
        tulos.kautta = { nimi: p.nimi, lat: p.lat, lon: p.lon, avoKm, sisaKm, kova };
      }
      tulos.paluu.nouseva = aikaMin(tulos.matkaKm, a.nopeusNouseva);
      tulos.paluu.kova = aikaMin(tulos.matkaKm, a.nopeusKova);
      tulos.paluu.tyyni = aikaMin(tulos.matkaKm, a.nopeusTyyni);
      if (tulos.matkaSuoraKm > a.alueSadeKm) {
        tulos.kaukana = true;
        tulos.syyt.push('Olet ' + Math.round(tulos.matkaSuoraKm) + ' km päässä kohteesta: paluuikkunaa ei lasketa');
      }
      // v73: katkennut GPS näytti vanhan paikan ja paluuajan kuin ne olisivat tuoreita
      if (syote.sijaintiAika === null) puutteet.push('GPS-paikka on tallennettu aiemmin: paluuaika on vanhasta paikasta');
      else if (syote.sijaintiAika !== undefined) {
        tulos.sijaintiIkaMin = (nyt - syote.sijaintiAika) / 60000;
        const teksti = 'GPS-paikka on ' + ikaTeksti(tulos.sijaintiIkaMin) + ' vanha: paluuaika on vanhasta paikasta';
        if (tulos.sijaintiIkaMin > a.sijaintiVanhaMin) puutteet.push(teksti);
        else if (tulos.sijaintiIkaMin > 5) tulos.syyt.push(teksti);
      }
    }

    // 2. Havainnot (Kallan, Tankar): raja ylittynyt nyt?
    const tuoreet = (syote.havainnot || []).filter(h => h && h.aika &&
      (nyt - h.aika) / 60000 <= a.havaintoVanhaMin);
    for (const h of syote.havainnot || []) {
      if (h && h.aika && (nyt - h.aika) / 60000 > a.havaintoVanhaMin) {
        tulos.syyt.push(h.nimi + ': havainto yli ' + a.havaintoVanhaMin + ' min vanha, ei ratkaise tilaa');
      }
    }
    for (const h of tuoreet) {
      if (h.ws >= a.rajaKeskituuli) nosta(2, h.nimi + ': keskituuli ' + h.ws.toFixed(1) + ' m/s ≥ ' + a.rajaKeskituuli);
      if (h.wg >= a.rajaPuuska) nosta(2, h.nimi + ': puuska ' + h.wg.toFixed(1) + ' m/s ≥ ' + a.rajaPuuska);
      if (h.nimi && /tankar/i.test(h.nimi) && isFinite(h.vis) && h.vis < a.nakyvyysRaja) {
        nosta(1, h.nimi + ': näkyvyys ' + Math.round(h.vis) + ' m (sumu?)');
      }
    }

    // 3. Ennuste: milloin raja ylittyy
    const ennuste = (syote.ennuste || []).filter(r => r.t.getTime() >= nyt.getTime() - 3600000);
    if (ennuste.length) {
      const nysta = ennusteNysta(ennuste, nyt);   // v74
      const tWs = ylitysHetki(nysta, 'ws', a.rajaKeskituuli);
      const tWg = ylitysHetki(nysta, 'wg', a.rajaPuuska);
      let t = null, syy = null;
      if (tWs && (!tWg || tWs <= tWg)) { t = tWs; syy = 'keskituuli ' + a.rajaKeskituuli + ' m/s'; }
      else if (tWg) { t = tWg; syy = 'puuska ' + a.rajaPuuska + ' m/s'; }
      if (t && t < nyt) t = new Date(nyt.getTime());
      tulos.ylitys = t; tulos.ylitysSyy = syy;

      // Ennuste alakanttiin? Verrataan aseman havaintoa ennusteeseen SAMASSA pisteessä (h.ennWs),
      // ei kohteen saaristopisteeseen: avoin majakka-asema tuulee luonnostaan enemmän.
      for (const h of tuoreet) {
        if (isFinite(h.ennWs) && isFinite(h.ws) && h.ws - h.ennWs >= a.alakanttiEro) {
          nosta(1, h.nimi + ' mittaa ' + h.ws.toFixed(1) + ' m/s, ennuste aseman kohdalla ' + h.ennWs.toFixed(1) + ' m/s: ennuste alakanttiin');
        }
      }

      if (t && isFinite(tulos.paluu.nouseva) && !tulos.kaukana) {
        const lahto = new Date(t.getTime() - (tulos.paluu.nouseva + a.marginaaliMin) * 60000);
        tulos.lahtoViimeistaan = lahto;
        tulos.minuuttiaLahtoon = (lahto - nyt) / 60000;
        if (tulos.minuuttiaLahtoon <= 0) nosta(2, 'Ennusteen mukaan ' + syy + ' ylittyy ennen kuin ehdit perille');
        else if (tulos.minuuttiaLahtoon <= a.esivaroitusMin) nosta(1, 'Viimeiseen lähtöhetkeen alle ' + a.esivaroitusMin + ' min');
      }
    }
    // v73: ennusteen pitää kattaa paluumatka + tunti, vähintään 3 h
    puutteet.unshift(...ennusteenPuutteet(ennuste, syote.ennusteHaettu, nyt, a, Math.max(180, (tulos.paluu.nouseva || 0) + 60)));
    if (!tuoreet.length && !(syote.havainnot || []).some(h => h && h.aika)) tulos.syyt.push('Asemien havaintoja ei ole: tila perustuu ennusteeseen');

    const tiedossa = ennuste.length || tuoreet.length;
    if (tiedossa && !syote.sijainti) {
      if (tulos.ylitys) taso = Math.max(taso, 1); // ylitys tulossa, lähtöaikaa ei voi laskea
      tulos.syyt.push('Ei GPS-sijaintia: paluuaikaa ei voi laskea');
    }
    if (tiedossa && puutteet.length && taso === 0) { taso = 1; tulos.vajaa = true; }
    tulos.syyt = puutteet.concat(tulos.syyt);
    tulos.tila = !tiedossa ? 'tuntematon' : ['vihrea', 'keltainen', 'punainen'][taso];
    if (tulos.kaukana) tulos.tila = 'kaukana'; // yli alueen säteen: ei hälytyksiä, syyt näytetään tietona
    return tulos;
  }

  /** v25: kova keli = tuore havainto tai ennuste (nyt … +2 h) keskituuli ≥ a.kovaKeli. */
  function kovaKeli(syote, a, nyt) {
    const raja = a.kovaKeli;
    if (!isFinite(raja)) return false;
    for (const h of syote.havainnot || [])
      if (h && h.aika && (nyt - h.aika) / 60000 <= a.havaintoVanhaMin && h.ws >= raja) return true;
    const alku = nyt.getTime() - 3600000, loppu = nyt.getTime() + 2 * 3600000;
    for (const r of syote.ennuste || []) if (r.t.getTime() >= alku && r.t.getTime() <= loppu && r.ws >= raja) return true;
    return false;
  }

  /**
   * Tuulihälytys alueille, joilla ei ole paluuikkunaa (v13: Vaasa, Norrskär, Kaskinen–Kristiinankaupunki).
   * Sama tuuliraja kuin Luodolla. Punainen: aseman tuore havainto tai ennuste nyt ylittää rajan.
   * Keltainen: ennusteen mukaan raja ylittyy ennakkoajan sisällä, ennuste alakanttiin tai sumu (näkyvyys).
   * syote: { nyt, asetukset, havainnot, ennuste, ennusteHaettu } (sama muoto kuin arvioi). Palauttaa { tila, syyt, ylitys, ylitysSyy, vajaa }.
   */
  function tuulihalytys(syote) {
    const a = kelpoAsetukset(syote.asetukset);
    const nyt = syote.nyt, ennakko = a.tuuliEnnakkoMin;
    const tulos = { tila: 'tuntematon', syyt: [], ylitys: null, ylitysSyy: null, vajaa: false };
    let taso = 0;
    const nosta = (t, syy) => { taso = Math.max(taso, t); tulos.syyt.push(syy); };
    const tuoreet = (syote.havainnot || []).filter(h => h && h.aika && (nyt - h.aika) / 60000 <= a.havaintoVanhaMin);
    for (const h of syote.havainnot || []) {
      if (h && h.aika && (nyt - h.aika) / 60000 > a.havaintoVanhaMin) tulos.syyt.push(h.nimi + ': havainto yli ' + a.havaintoVanhaMin + ' min vanha');
    }
    for (const h of tuoreet) {
      if (h.ws >= a.rajaKeskituuli) nosta(2, h.nimi + ': keskituuli ' + h.ws.toFixed(1) + ' m/s ≥ ' + a.rajaKeskituuli);
      if (h.wg >= a.rajaPuuska) nosta(2, h.nimi + ': puuska ' + h.wg.toFixed(1) + ' m/s ≥ ' + a.rajaPuuska);
      if (isFinite(h.vis) && h.vis < a.nakyvyysRaja) nosta(1, h.nimi + ': näkyvyys ' + Math.round(h.vis) + ' m (sumu?)');
      if (isFinite(h.ennWs) && isFinite(h.ws) && h.ws - h.ennWs >= a.alakanttiEro) {
        nosta(1, h.nimi + ' mittaa ' + h.ws.toFixed(1) + ' m/s, ennuste aseman kohdalla ' + h.ennWs.toFixed(1) + ' m/s: ennuste alakanttiin');
      }
    }
    const ennuste = (syote.ennuste || []).filter(r => r.t.getTime() >= nyt.getTime() - 3600000);
    if (ennuste.length) {
      const nysta = ennusteNysta(ennuste, nyt);   // v74
      const tWs = ylitysHetki(nysta, 'ws', a.rajaKeskituuli), tWg = ylitysHetki(nysta, 'wg', a.rajaPuuska);
      let t = null, syy = null;
      if (tWs && (!tWg || tWs <= tWg)) { t = tWs; syy = 'keskituuli ' + a.rajaKeskituuli + ' m/s'; }
      else if (tWg) { t = tWg; syy = 'puuska ' + a.rajaPuuska + ' m/s'; }
      tulos.ylitys = t; tulos.ylitysSyy = syy;
      if (t) {
        const min = (t - nyt) / 60000;
        if (min <= 0) nosta(2, 'Ennusteen mukaan ' + syy + ' ylittyy nyt');
        else if (min <= ennakko) nosta(1, 'Ennusteen mukaan ' + syy + ' ylittyy ' + Math.round(min) + ' min kuluttua');
      }
    }
    const tiedossa = ennuste.length || tuoreet.length;
    const puutteet = ennusteenPuutteet(ennuste, syote.ennusteHaettu, nyt, a, Math.max(180, ennakko));   // v73
    if (tiedossa && puutteet.length && taso === 0) { taso = 1; tulos.vajaa = true; }
    tulos.syyt = puutteet.concat(tulos.syyt);
    tulos.tila = !tiedossa ? 'tuntematon' : ['vihrea', 'keltainen', 'punainen'][taso];
    return tulos;
  }

  /** Alue, jonka rajojen sisällä (reunus marginaaliKm) piste on; ALUEET-taulukosta. */
  function alueSijainnille(alueet, lat, lon, marginaaliKm) {
    if (!alueet || !isFinite(lat) || !isFinite(lon)) return null;
    const m = (marginaaliKm || 0) / 111;
    for (const al of alueet) {
      const r = al.rajat, mLon = m / Math.cos(lat * Math.PI / 180);
      if (lat >= r.lat_min - m && lat <= r.lat_max + m && lon >= r.lon_min - mLon && lon <= r.lon_max + mLon) return al;
    }
    return null;
  }

  /** Paluukohteet asetuksista: [{ nimi, lat, lon }]; toinen vain, jos sillä on nimi ja koordinaatit. */
  function paluukohteet(a) {
    const k = [{ nimi: a.kohdeNimi, lat: a.kohdeLat, lon: a.kohdeLon }];
    if (a.kohde2Nimi && String(a.kohde2Nimi).trim() && onLuku(a.kohde2Lat) && onLuku(a.kohde2Lon))
      k.push({ nimi: String(a.kohde2Nimi).trim(), lat: a.kohde2Lat, lon: a.kohde2Lon });
    return k;
  }
  /** Asetukset, joissa kohde = sijaintia lähin paluukohde (v23). Ilman sijaintia ensimmäinen kohde. */
  function lahinKohde(a, sijainti) {
    const k = paluukohteet(kelpoAsetukset(a));
    let paras = k[0];
    if (sijainti && isFinite(sijainti.lat) && isFinite(sijainti.lon))
      for (const x of k) if (etaisyysKm(sijainti.lat, sijainti.lon, x.lat, x.lon) < etaisyysKm(sijainti.lat, sijainti.lon, paras.lat, paras.lon)) paras = x;
    return Object.assign({}, a, { kohdeNimi: paras.nimi, kohdeLat: paras.lat, kohdeLon: paras.lon });
  }
  /** Paikannimi illatiivissa: "Köpmanholmen" → "Köpmanholmeniin", "Ohtakari" → "Ohtakariin". */
  function illatiivi(nimi) {
    const n = String(nimi || '').trim(), v = n.slice(-1).toLowerCase();
    if (!n) return n;
    return 'aeiouyäö'.includes(v) ? n + n.slice(-1) + 'n' : n + 'iin';
  }

  /**
   * v27 (Hannu 14.11.2026: "Nousun alku seuraa lämpötilaa ja kalenteria"): alueen pintaveden lämmön ja rajan ylitys.
   * sarja = hakemiston phy.pinta { ajat: [ISO], p10, p50, p90 } (meriruutujen prosenttipisteet), raja °C, nytMs.
   * Ylitys ja alitus mediaanista (p50), väliltä lineaarisesti. Palauttaa null (ei dataa) tai
   * { nyt: {p10, p50, p90}, yli, edellinen: {t, suunta} | null, seuraava: {t, suunta} | null, loppu: Date,
   *   trendi: °C/vrk viimeiseltä 72 h:lta ennen nykyhetkeä (null, jos alle 24 h dataa), osaYli: p90 ≥ raja }.
   * suunta = 'ylos' (nousee rajan yli) tai 'alas' (laskee alle).
   */
  function lampoYlitys(sarja, raja, nytMs) {
    if (!sarja || !sarja.ajat || !sarja.ajat.length || !isFinite(raja)) return null;
    const t = sarja.ajat.map(a => Date.parse(a)), n = t.length;
    const arvo = (k, ms) => {
      const v = sarja[k];
      if (ms <= t[0]) return v[0];
      if (ms >= t[n - 1]) return v[n - 1];
      let i = 0; while (i + 1 < n && t[i + 1] <= ms) i++;
      const w = (ms - t[i]) / (t[i + 1] - t[i]);
      return v[i] + w * (v[i + 1] - v[i]);
    };
    const p = sarja.p50, ylitykset = [];
    for (let i = 0; i + 1 < n; i++) {
      const a = p[i] - raja, b = p[i + 1] - raja;
      if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) {
        const w = a === b ? 0 : a / (a - b);
        ylitykset.push({ t: new Date(t[i] + w * (t[i + 1] - t[i])), suunta: b >= 0 ? 'ylos' : 'alas' });
      }
    }
    const nyt = { p10: arvo('p10', nytMs), p50: arvo('p50', nytMs), p90: arvo('p90', nytMs) };
    const ennen = ylitykset.filter(y => y.t.getTime() <= nytMs), jalkeen = ylitykset.filter(y => y.t.getTime() > nytMs);
    let trendi = null;
    const alku = Math.max(t[0], nytMs - 72 * 3600000), loppuT = Math.min(nytMs, t[n - 1]);
    if (loppuT - alku >= 24 * 3600000) trendi = (arvo('p50', loppuT) - arvo('p50', alku)) / ((loppuT - alku) / 86400000);
    return { nyt, yli: nyt.p50 >= raja, edellinen: ennen.length ? ennen[ennen.length - 1] : null, seuraava: jalkeen[0] || null,
             loppu: new Date(t[n - 1]), trendi, osaYli: nyt.p90 >= raja };
  }

  const Malli = { OLETUKSET, etaisyysKm, aikaMin, ylitysHetki, arvoHetkella, yhdistaEnnusteet, arvioi, tuulihalytys, alueSijainnille,
                  paluukohteet, lahinKohde, illatiivi, lampoYlitys, kovaKeli, kelpoAsetukset, kelpaako, ikaTeksti };
  if (typeof module !== 'undefined' && module.exports) module.exports = Malli;
  else root.Malli = Malli;
})(typeof window !== 'undefined' ? window : this);
