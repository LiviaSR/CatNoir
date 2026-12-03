var BlackHoleData = [];

/** Citation numbers that already own a Ref_<n> element, keeping those ids unique. */
var emittedRefAnchors = new Set();

function initCatalog(callback) {
  fetch('/js/BH_Catalog.json')
    .then(function(res) {
      if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
      return res.text();
    })
    .then(function(text) {
      text = text.replace(/^\uFEFF/, '');
      if (/^\s*</.test(text)) {
        console.error(
          'Catalog response looks like HTML, not JSON. Serve the site via Vite (npm run dev) so /js/BH_Catalog.json resolves.'
        );
        return;
      }
      var data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        console.error('Failed to load catalog:', e);
        var msg = String(e.message || e);
        var posMatch = /position (\d+)/i.exec(msg);
        if (posMatch) {
          var pos = parseInt(posMatch[1], 10);
          var start = Math.max(0, pos - 100);
          var end = Math.min(text.length, pos + 100);
          console.error('JSON near error (pos ' + pos + '):\n' + text.slice(start, end));
          var before = text.slice(0, pos);
          var line = before.split('\n').length;
          var lastNl = before.lastIndexOf('\n');
          var col = pos - lastNl;
          console.error('Location: line ' + line + ', column ' + col);
          console.error(
            'Hint: JSON is invalid near the NGC 300 X-1 → K_cp block (~line 2434 in a full catalog). ' +
              'Common causes: trailing comma before "}", truncated file, or merge conflict. ' +
              'Fix: restore site/public/js/BH_Catalog.json from git or re-run convertion_to_json.py; validate with: python3 -m json.tool site/public/js/BH_Catalog.json'
          );
        }
        return;
      }
      BlackHoleData = data;
      if (callback) callback();
    })
    .catch(function(err) {
      console.error('Failed to load catalog:', err);
    });
}

/** Decimal places of a number's least significant digit (0.9 → 1, 2e-5 → 5, 2.4e-6 → 7). */
function decimalPlacesOfNumber(n) {
  var num = Math.abs(typeof n === 'number' ? n : parseFloat(n));
  if (!Number.isFinite(num) || num === 0) return 0;
  var s = String(num);
  var m = /^([+-]?\d*\.?\d+)[eE]([+-]?\d+)$/.exec(s);
  if (m) {
    var mant = m[1];
    var exp = parseInt(m[2], 10);
    var mantDec = mant.indexOf('.') >= 0 ? mant.split('.')[1].length : 0;
    return Math.max(0, mantDec - exp);
  }
  if (s.indexOf('.') < 0) return 0;
  return s.split('.')[1].length;
}

/** Convert a finite number to TeX math body; scientific JS strings become 10^{exp} or m\\times10^{exp}. */
function numberToTexBody(n) {
  if (n == null || n === '') return '';
  var num = typeof n === 'number' ? n : parseFloat(n);
  if (!Number.isFinite(num)) return String(n);
  var s = String(num);
  var m = /^([+-]?\d*\.?\d+)[eE]([+-]?\d+)$/.exec(s);
  if (!m) return s;
  var mant = parseFloat(m[1]);
  var exp = m[2];
  if (Math.abs(Math.abs(mant) - 1) < 1e-12) {
    return (mant < 0 ? '-' : '') + '10^{' + exp + '}';
  }
  var mantStr = m[1].replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return mantStr + '\\times 10^{' + exp + '}';
}

/**
 * Type-n compact display: value(σ).
 * For σ < 1, use last-digit form with value decimals padded/scaled as needed
 * (51 ± 0.9 → 51.0(9); 3.453014 ± 2e-5 → 3.453014(20)).
 * For σ ≥ 1, keep σ literal in parentheses (108.9 ± 5.7 → 108.9(5.7), not 108.9(57)).
 */
function formatNormalCompact(value, uncUp) {
  var num = typeof value === 'number' ? value : parseFloat(value);
  var u = Math.abs(typeof uncUp === 'number' ? uncUp : parseFloat(uncUp));
  if (!Number.isFinite(num)) return String(value);
  if (!Number.isFinite(u)) {
    return numberToTexBody(num) + '(' + String(uncUp) + ')';
  }

  // Uncertainties ≥ 1: show the value as written (avoid 108.9(57) for ±5.7).
  if (u >= 1) {
    return numberToTexBody(num) + '(' + numberToTexBody(u) + ')';
  }

  var places = Math.max(decimalPlacesOfNumber(num), decimalPlacesOfNumber(u));
  var s = String(num);
  var valStr;
  if (/[eE]/.test(s)) {
    valStr = numberToTexBody(num);
  } else {
    var have = s.indexOf('.') < 0 ? 0 : s.split('.')[1].length;
    valStr = places > have ? num.toFixed(places) : s;
  }

  var sigmaDigits = Math.round(u * Math.pow(10, places));
  return valStr + '(' + sigmaDigits + ')';
}

/** Wrap TeX body in inline math delimiters for MathJax (SVG output). */
function mathInline(texBody) {
  return '\\(' + texBody + '\\)';
}

/** True if s is a non-empty http(s) URL (safe href for catalogue SIMBAD links). */
function isSafeCatalogExternalUrl(s) {
  if (s == null || typeof s !== 'string') return false;
  var t = s.trim();
  if (!t) return false;
  return /^https?:\/\//i.test(t);
}

/** Fill span with the system name; if data.simbad is set, wrap in a new-tab link. */
function appendCatalogNameSpan(span, data) {
  var href = data.simbad != null ? String(data.simbad).trim() : '';
  if (isSafeCatalogExternalUrl(href)) {
    var a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'catalog-simbad-link';
    a.textContent = data.name;
    span.appendChild(a);
  } else {
    span.innerHTML = data.name;
  }
}

/**
 * Run fn once MathJax is usable (script loaded + startup finished).
 * Retries briefly while the async CDN script is still loading; on timeout
 * still invokes fn so plots/UI are not blocked if MathJax never arrives.
 */
function whenMathJaxReady(fn) {
  if (typeof fn !== 'function') return;
  var attempts = 0;
  var maxAttempts = 75; // ~6s at 80ms

  function run() {
    try {
      fn();
    } catch (err) {
      console.error('CatNoir: MathJax-ready callback failed.', err);
    }
  }

  function attempt() {
    var mj = window.MathJax;
    if (mj && mj.startup && mj.startup.promise) {
      mj.startup.promise.then(run).catch(run);
      return;
    }
    if (mj && (mj.typesetPromise || mj.typeset)) {
      run();
      return;
    }
    if (++attempts < maxAttempts) {
      setTimeout(attempt, 80);
      return;
    }
    run();
  }

  attempt();
}

/** Typeset one or more DOM roots with MathJax (no-op if unavailable). */
function typesetMathJax(elements) {
  var mj = window.MathJax;
  if (!mj) return;
  var roots = (Array.isArray(elements) ? elements : [elements]).filter(Boolean);
  if (!roots.length) return;
  if (mj.typesetPromise) {
    mj.typesetPromise(roots).catch(function() {});
    return;
  }
  if (mj.typeset) {
    try {
      mj.typeset(roots);
    } catch (e) { /* still starting up */ }
  }
}

function typesetBhCatalogMathJax() {
  whenMathJaxReady(function() {
    typesetMathJax(document.getElementById('BH-catalogue'));
  });
}

//function mergeRows(systemName) {
  // Verify if a row with property double-system="systemName" already exists
//let systemRow = document.querySelectorAll(`[double-system="${systemName}"]`);
  
  //if ( systemRow.length > 0 ) { // row found
    // Loop through existing td elements in row and append values with a <br> tag 
   // for ( let i = 0; i < systemRow[0].childElementCount / 2; i++ ) {
   //   if ( systemRow[0].childNodes[i].innerHTML === systemRow[0].childNodes[i + systemRow[0].childElementCount / 2].innerHTML) { continue; }
   //   systemRow[0].childNodes[i].innerHTML += '<br>' + systemRow[0].childNodes[i + systemRow[0].childElementCount / 2].innerHTML;
  //  }

    // Remove unecessary <tds> when repeated
//    for ( let i = systemRow[0].childElementCount / 2; i < systemRow[0].childElementCount; ) {
//      systemRow[0].removeChild(systemRow[0].childNodes[i]);
//    }
//  }
//}

function enumarateReferences(BlackHoleData) {
  // Enumaretes all references following the order they appear (rows, than columns)//
  // Numbers are keyed by link, so one paper cited by many systems keeps a single number.
  const numberByLink = new Map();
  emittedRefAnchors.clear();

  function numberAll(references) {
    for ( let reference of references ) {
      let link = String(reference.link);
      if ( ! numberByLink.has(link) ) { numberByLink.set(link, numberByLink.size + 1); }
      reference['ref-number'] = numberByLink.get(link);
    }
  }

  for ( let data of BlackHoleData ) {
    if ( data.hasReferences ) {
      numberAll(data.references);
    }
    let keys = Object.keys(data)
    keys.sort()
    for ( let key of keys ) {
      if ( key === "hasReferences" ) {continue}
      if ( typeof data[key] === 'object' && data[key] !== null )
      if ( data[key].hasOwnProperty("hasReferences") ) {
        if ( data[key].hasReferences ) {
          numberAll(data[key].references);
        }
      }
    }
  }
}

function addReferences(references, td) {
  const div = document.createElement('div');
  for ( let reference of references ) {
    let sup = document.createElement('sup');
    let a = document.createElement('a');

    sup.className = 'reference';
    // A number can now be cited from many rows; only the first carries the id so it stays unique.
    if ( ! emittedRefAnchors.has(reference['ref-number']) ) {
      emittedRefAnchors.add(reference['ref-number']);
      sup.id = 'Ref_' + reference['ref-number'];
    }

    a.innerHTML = '[' + reference['ref-number'] + ']';
    a.setAttribute('target', 'papers');
    a.setAttribute('href', reference.link);

    sup.appendChild(a);
    div.appendChild(sup);
    td.appendChild(div);
  }
}

/** Scalar used for table sorting (nominal value, or midpoint for uniform ranges). */
function catalogFieldSortNumber(field) {
  if (!field) return null;
  var unc = field.uncertainty;
  var hasUnc = unc && unc.up != null && unc.down != null;
  if (field.type === 'u') {
    if (hasUnc) {
      var lo = parseFloat(unc.down);
      var hi = parseFloat(unc.up);
      if (isFinite(lo) && isFinite(hi)) return (lo + hi) / 2;
    }
    return null;
  }
  if (field.value != null && field.value !== '') {
    var v = typeof field.value === 'number' ? field.value : parseFloat(field.value);
    if (isFinite(v)) return v;
  }
  return null;
}

function setNumericDataOrder(td, field) {
  var n = catalogFieldSortNumber(field);
  td.setAttribute('data-order', n != null ? String(n) : '');
}

function fillFieldCell(field, td) {
  var type  = field.type;
  var value = field.value;
  var unc   = field.uncertainty;
  var hasUnc = unc && unc.up != null;

  if (type === 'u') {
    if (hasUnc) {
      td.innerHTML = mathInline(
        '{\\cal U} (' + numberToTexBody(unc.down) + ', ' + numberToTexBody(unc.up) + ')'
      );
    } else {
      td.innerHTML = mathInline('-');
    }
  } else if (value != null) {
    if (hasUnc) {
      if (type === 'n') {
        td.innerHTML = mathInline(formatNormalCompact(value, unc.up));
      } else {
        td.innerHTML = mathInline(
          numberToTexBody(value) +
            '^{+' +
            numberToTexBody(unc.up) +
            '}_{-' +
            numberToTexBody(unc.down) +
            '}'
        );
      }
    } else {
      td.innerHTML = mathInline(numberToTexBody(value));
    }
  } else {
    td.innerHTML = mathInline('-');
  }
}

function addComment(comment, tdName, span) {
  span.setAttribute('data-bs-toggle', 'tooltip');
  span.setAttribute('data-bs-placement', 'right');
  span.setAttribute('title', comment);

  tdName.appendChild(span);
}

function buildBlackHoleTable() {
  const tableAnchor = document.getElementById('BH-catalogue-tbody');

  for ( let data of BlackHoleData ) {
    let tr = document.createElement('tr');

    // Name
    let tdName = document.createElement('td');
    tdName.setAttribute('data-order', data.name);
    let divName = document.createElement('div');
    let span = document.createElement('span');

    appendCatalogNameSpan(span, data);
    divName.appendChild(span);
    tdName.appendChild(divName);
    
    // Add comments
    if ( data.comments ) { addComment(data.comments, tdName, span); }
    // References
    if ( data.hasReferences ) { 
      addReferences(data.references, tdName); 
    }
    tdName.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping

    // Type 
    let tdType = document.createElement('td');
    tdType.setAttribute('data-order', data.Type || '');
    tdType.innerHTML = data.Type;
    tdType.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping


    // Pb (orbital period)
    let tdPb = document.createElement('td');
    fillFieldCell(data.P_orb, tdPb);
    setNumericDataOrder(tdPb, data.P_orb);
    if (data.P_orb.hasReferences) { addReferences(data.P_orb.references, tdPb); }
    tdPb.setAttribute('style', 'white-space: nowrap');

    // K_cp (Companion star radial velocity semi-amplitude)
    let tdKcp = document.createElement('td');
    fillFieldCell(data.K_cp, tdKcp);
    setNumericDataOrder(tdKcp, data.K_cp);
    if (data.K_cp.hasReferences) { addReferences(data.K_cp.references, tdKcp); }
    tdKcp.setAttribute('style', 'white-space: nowrap');

    // e
    let tdE = document.createElement('td');
    fillFieldCell(data.e, tdE);
    setNumericDataOrder(tdE, data.e);
    if (data.e.hasReferences) { addReferences(data.e.references, tdE); }
    tdE.setAttribute('style', 'white-space: nowrap');

    // Orbital inclination
    let tdOrbAng = document.createElement('td');
    fillFieldCell(data.orb_angle, tdOrbAng);
    setNumericDataOrder(tdOrbAng, data.orb_angle);
    if (data.orb_angle.hasReferences) { addReferences(data.orb_angle.references, tdOrbAng); }
    tdOrbAng.setAttribute('style', 'white-space: nowrap');

    // Mass ratio
    let tdQ = document.createElement('td');
    fillFieldCell(data.q, tdQ);
    setNumericDataOrder(tdQ, data.q);
    if (data.q.hasReferences) { addReferences(data.q.references, tdQ); }
    tdQ.setAttribute('style', 'white-space: nowrap');

    // M_lit
    let tdMlit = document.createElement('td');
    fillFieldCell(data.m_literat, tdMlit);
    setNumericDataOrder(tdMlit, data.m_literat);
    if (data.m_literat.hasReferences) { addReferences(data.m_literat.references, tdMlit); }
    tdMlit.setAttribute('style', 'white-space: nowrap');

    // Mbh
    let tdMbh = document.createElement('td');
    fillFieldCell(data.m_bh, tdMbh);
    setNumericDataOrder(tdMbh, data.m_bh);
    if (data.m_bh.hasReferences) { addReferences(data.m_bh.references, tdMbh); }
    tdMbh.setAttribute('style', 'white-space: nowrap');

    // Append columns to row
    tr.appendChild(tdName);
    tr.appendChild(tdType);
    tr.appendChild(tdPb);
    tr.appendChild(tdKcp);
    tr.appendChild(tdE);
    tr.appendChild(tdOrbAng);
    tr.appendChild(tdQ);
    tr.appendChild(tdMlit);
    tr.appendChild(tdMbh);

    // Append only values to row when "DoubleSystem" property is true
   // if ( data.DoubleSystem ) { mergeRows(data.systemName); }

    // Append row to table
    tableAnchor.appendChild(tr);
  }

  typesetBhCatalogMathJax();
}

function buildSecondTable() {
  const tableAnchor = document.getElementById('DNS-kinematics-tbody');

  let skipNextCompanion = false;

  for ( let data of BlackHoleData ) {
      if ( ! data.mul.value ) { continue; } // Plot only systems with proprer motion measurement
      if ( skipNextCompanion ) { skipNextCompanion = false; continue; }  // Remove companion of Double Neutron Star Systems
      else if ( data.DoubleSystem ) { skipNextCompanion = true; } 

      let tr = document.createElement('tr');

    // Name
    let tdName = document.createElement('td');
    tdName.setAttribute('data-order', data.name);
    let divName = document.createElement('div');
    let span = document.createElement('span');

    appendCatalogNameSpan(span, data);
      divName.appendChild(span);
      tdName.appendChild(divName);
      tdName.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping


      // Distance
      let tdD = document.createElement('td');
      tdD.innerHTML = data.dist.value;
      // D Uncertainty
      if ( data.dist.hasUncertainty ) { addUncertainty(data.dist.uncertainty, tdD) }
      // D References
      if ( data.dist.hasReferences ) { addReferences(data.dist.references, tdD); }
      tdD.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping

      // Galactic longitude
      let tdL = document.createElement('td');
      tdL.innerHTML = data.l.value;
      // Galactic longitude References
      if ( data.l.hasReferences ) { addReferences(data.l.references, tdL); }
      tdL.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping
      
      // Galactic latitude
      let tdB = document.createElement('td');
      tdB.innerHTML = data.b.value;
      // Galactic latitude References
      if ( data.b.hasReferences ) { addReferences(data.b.references, tdB); }
      tdB.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping

      // Galactic altitude
      let tdZ = document.createElement('td');
      if ( data.z.value){
      tdZ.innerHTML = data.z.value;
      // Galactic altitude References
      if ( data.z.hasReferences ) { addReferences(data.z.references, tdZ); }
      tdZ.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping
      } else {
        tdZ.innerHTML = '-'
      }

      // Proper motion in l
      let tdMuL = document.createElement('td');
      tdMuL.innerHTML = data.mul.value;
      // Proper motion in l uncertainties
      if (data.mul.hasUncertainty) { addUncertainty(data.mul.uncertainty, tdMuL)}
      // Proper motion in l References
      if ( data.mul.hasReferences ) { addReferences(data.mul.references, tdMuL); }
      tdMuL.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping

      // Proper motion in l
      let tdMuB = document.createElement('td');
      tdMuB.innerHTML = data.mub.value;
      // Proper motion in l uncertainties
      if (data.mub.hasUncertainty) { addUncertainty(data.mub.uncertainty, tdMuB)}
      // Proper motion in l References
      if ( data.mub.hasReferences ) { addReferences(data.mub.references, tdMuB); }
      tdMuB.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping

      // Transversal velocity interval
      let tdV_t = document.createElement('td');
      tdV_t.innerHTML =  data.v_t.value[0] + '-' + data.v_t.value[1];
      // Transversal velocity uncertainties
      if (data.v_t.hasUncertainty) { addUncertainty(data.v_t.uncertainty, tdV_t)}
      // Transversal velocity References
      if ( data.v_t.hasReferences ) { addReferences(data.v_t.references, tdV_t); }
      tdV_t.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping

      // Transversal velocity interval
      let tdV_1sig = document.createElement('td');
      tdV_1sig.innerHTML =  data.v_1sig.value[0] + '-' + data.v_1sig.value[1];
      // Transversal velocity uncertainties
      if (data.v_1sig.hasUncertainty) { addUncertainty(data.v_1sig.uncertainty, tdV_1sig)}
      // Transversal velocity References
      if ( data.v_1sig.hasReferences ) { addReferences(data.v_1sig.references, tdV_1sig); }
      tdV_t.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping

      // 90% upper limit of systemic velocity
      let tdV_90perct = document.createElement('td');
      tdV_90perct.innerHTML =  data.v_90perct.value;
      // 90% upper limit of systemic uncertainties
      if (data.v_90perct.hasUncertainty) { addUncertainty(data.v_90perct.uncertainty, tdV_90perct)}
      // 90% upper limit of systemic References
      if ( data.v_90perct.hasReferences ) { addReferences(data.v_90perct.references, tdV_90perct); }
      tdV_t.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping

      // Median kick velocity
      let tdKick_med = document.createElement('td');
      if (data.kick_median.value) {
        tdKick_med.innerHTML =  data.kick_median.value;
      }
      else tdKick_med.innerHTML = '-'
      // 90% upper limit of systemic uncertainties
      if (data.kick_median.hasUncertainty) { addUncertainty(data.kick_median.uncertainty, tdKick_med)}
      // 90% upper limit of systemic References
      if ( data.kick_median.hasReferences ) { addReferences(data.kick_median.references, tdKick_med); }
      tdV_t.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping

      // Median kick velocity
      let tdKick_interv = document.createElement('td');
      if (data.kick_interv.value) {
        tdKick_interv.innerHTML =  data.kick_interv.value[0] + '-' + data.kick_interv.value[1];
      }
      else tdKick_interv.innerHTML =  '-';
      // 90% upper limit of systemic uncertainties
      if (data.kick_interv.hasUncertainty) { addUncertainty(data.kick_interv.uncertainty, tdKick_interv)}
      // 90% upper limit of systemic References
      if ( data.kick_interv.hasReferences ) { addReferences(data.kick_interv.references, tdKick_interv); }
      tdV_t.setAttribute('style', 'white-space: nowrap') // Prevent references from wrapping
              
      tr.appendChild(tdName);
      tr.appendChild(tdD);
      tr.appendChild(tdL);
      tr.appendChild(tdB);
      tr.appendChild(tdZ);
      tr.appendChild(tdMuL);
      tr.appendChild(tdMuB);
      tr.appendChild(tdV_t);
      tr.appendChild(tdV_1sig);
      tr.appendChild(tdV_90perct);
      tr.appendChild(tdKick_med);
      tr.appendChild(tdKick_interv);

      tableAnchor.appendChild(tr);
        
    } 
}

function referencesList() {
  const div = document.getElementById('references-list');

  // One entry per paper, listed in citation-number order.
  const seen = new Set();
  const unique = [];

  for ( let data of BlackHoleData ) {
    if ( data.hasReferences ) { 
      for ( let reference of data.references ) {
        if ( reference.hasOwnProperty('descrip') ) { 
          let link = String(reference.link);
          if ( seen.has(link) ) { continue; }
          seen.add(link);
          unique.push(reference);
        }
      }
    } 
  }

  unique.sort(function(a, b) { return a['ref-number'] - b['ref-number']; });

  for ( let reference of unique ) {
    let p = document.createElement('p');
    let a = document.createElement('a');

    a.innerHTML = reference['ref-number'] + '. ' +  reference.descrip ;
    a.setAttribute('target', 'papers');
    a.setAttribute('href', reference.link);

    p.appendChild(a);
    div.appendChild(p);
  }
}