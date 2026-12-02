function buildAxisLabel(fieldKey) {
  var meta = fieldMeta[fieldKey];
  if (!meta) return fieldKey;
  if (meta.unit) return '$' + meta.symbol + ' \\; (' + meta.unit + ')$';
  return '$' + meta.symbol + '$';
}

function plotlyAxisTitle(fieldKey, standoff, fontSize) {
  var title = {
    text: buildAxisLabel(fieldKey),
    standoff: standoff,
  };
  if (fontSize) {
    title.font = { size: fontSize };
  }
  return title;
}

/** Extra left margin so the y-axis title clears log-scale tick labels. */
function plotlyLayoutMargins(yIsLog, yField) {
  var left = 108;
  if (yIsLog) left += 14;
  var meta = fieldMeta[yField];
  if (meta && meta.unit) left += 10;
  return { t: 36, r: 16, b: 56, l: left };
}

function buildHoverLabel(fieldKey) {
  var meta = fieldMeta[fieldKey];
  if (!meta) return fieldKey;
  return meta.hoverLabel || meta.symbol;
}

/** HTML fragment: scientific JS strings → ×10<sup>exp</sup> (and mantissa 1 → 10<sup>…</sup>). */
function numberToHoverHtml(n) {
  if (n == null || n === '') return '';
  var num = typeof n === 'number' ? n : parseFloat(n);
  if (!Number.isFinite(num)) return String(n);
  var s = String(num);
  var m = /^([+-]?\d*\.?\d+)[eE]([+-]?\d+)$/.exec(s);
  if (!m) return s;
  var mant = parseFloat(m[1]);
  var exp = m[2];
  if (Math.abs(Math.abs(mant) - 1) < 1e-12) {
    return (mant < 0 ? '−' : '') + '10<sup>' + exp + '</sup>';
  }
  var mantStr = m[1].replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return mantStr + '×10<sup>' + exp + '</sup>';
}

function formatFieldMath(field) {
  if (!field) return '-';
  var hasValue = typeof field.value === 'number' && Number.isFinite(field.value);
  var unc = field.uncertainty || {};
  var hasUnc = typeof unc.up === 'number' && Number.isFinite(unc.up) &&
               typeof unc.down === 'number' && Number.isFinite(unc.down);

  if (field.type === 'u' && hasUnc) {
    return (
      'U(' +
      numberToHoverHtml(unc.down) +
      ', ' +
      numberToHoverHtml(unc.up) +
      ')'
    );
  }

  if (!hasValue) return '-';

  if ((field.type === 'a' || field.type === 'an') && hasUnc) {
    return (
      numberToHoverHtml(field.value) +
      '<sup>+' +
      numberToHoverHtml(unc.up) +
      '</sup><sub>-' +
      numberToHoverHtml(unc.down) +
      '</sub>'
    );
  }

  if (field.type === 'n' && hasUnc) {
    return numberToHoverHtml(field.value) + '(' + numberToHoverHtml(unc.up) + ')';
  }

  return numberToHoverHtml(field.value);
}

function bindPlotlyHoverMathJax(el) {
  if (!el || el.__mathJaxHoverBound) return;
  el.__mathJaxHoverBound = true;
  el.on('plotly_hover', function() {
    if (!window.MathJax) return;
    var hoverLayer = el.querySelector('.hoverlayer');
    if (!hoverLayer) return;
    requestAnimationFrame(function() {
      if (MathJax.typesetPromise) {
        MathJax.typesetPromise([hoverLayer]).catch(function() {});
      } else if (MathJax.typeset) {
        MathJax.typeset([hoverLayer]);
      }
    });
  });
}

/** Compact axis ticks: keep Plotly’s 0.1, 0.2, … 10, 20, … except these bands. */
var TICK_COMPACT_SCI_MIN = 0.001;
var TICK_COMPACT_SCI_MAX = 1000;

function parseTickLabelText(text) {
  var t = String(text).trim().replace(/\u2212/g, '-').replace(/\s+/g, '');
  if (!t) return Number.NaN;
  return parseFloat(t.replace(/,/g, ''));
}

/**
 * Readable compact scientific: 1e3, 2.5e3, 1e-3 (no + in exponent, trim mantissa).
 */
function toCompactScientificTick(v) {
  if (v === 0) return '0';
  if (!Number.isFinite(v)) return '';
  var sign = v < 0 ? '-' : '';
  var x = Math.abs(v);
  var exp = Math.floor(Math.log10(x));
  var man = x / Math.pow(10, exp);
  var manStr = String(Math.round(man * 1e9) / 1e9);
  manStr = manStr.replace(/(\.\d*?[1-9])0+$/, '$1');
  manStr = manStr.replace(/\.0+$/, '');
  return sign + manStr + 'e' + String(exp);
}

function applyCompactSciTickLabels(el) {
  if (!el || !el.querySelectorAll) return;
  var skipY = plotlyState.y === 'e';
  ['x', 'y'].forEach(function(axis) {
    if (axis === 'y' && skipY) return;
    el.querySelectorAll('.' + axis + 'tick text').forEach(function(node) {
      var v = parseTickLabelText(node.textContent);
      if (!Number.isFinite(v)) return;
      var av = Math.abs(v);
      if (av >= TICK_COMPACT_SCI_MAX || (av > 0 && av <= TICK_COMPACT_SCI_MIN)) {
        node.textContent = toCompactScientificTick(v);
      }
    });
  });
}

function bindPlotlyCompactSciTicks(el) {
  if (!el || el._catnoirCompactSciTicksBound) return;
  el._catnoirCompactSciTicksBound = true;
  el.on('plotly_afterplot', function() {
    applyCompactSciTickLabels(el);
  });
}

function scheduleCompactSciTickLabels(el) {
  requestAnimationFrame(function() {
    applyCompactSciTickLabels(el);
    thinEccentricityLogYTicks(el);
  });
}

/** Decade tick positions for eccentricity on a log y-axis (e ∈ (0, 1)). */
function getEccentricityLogYTickvals() {
  var data = getFilteredData();
  var vals = [];
  data.forEach(function(d) {
    var f = d.e;
    if (!f) return;
    if (typeof f.value === 'number' && f.value > 0) vals.push(f.value);
    if (f.type === 'u' && f.uncertainty) {
      var lo = f.uncertainty.down;
      var hi = f.uncertainty.up;
      if (typeof lo === 'number' && lo > 0) vals.push(lo);
      if (typeof hi === 'number' && hi > 0) vals.push(hi);
    }
  });
  var minVal = vals.length ? Math.min.apply(null, vals) : 0.001;
  var maxVal = vals.length ? Math.max.apply(null, vals) : 1;
  var loPow = Math.floor(Math.log10(Math.max(minVal * 0.8, 1e-4)));
  var hiPow = Math.ceil(Math.log10(Math.min(maxVal * 1.2, 0.9999)));
  if (hiPow > 0) hiPow = 0;
  if (loPow < -4) loPow = -4;
  var tickvals = [];
  for (var p = loPow; p <= hiPow; p++) tickvals.push(Math.pow(10, p));
  return tickvals.length >= 2 ? tickvals : [0.001, 0.01, 0.1, 1];
}

function getEccentricityLogYAxisAttrs() {
  return {
    tickmode: 'array',
    tickvals: getEccentricityLogYTickvals(),
    exponentformat: 'none',
    showexponent: 'none',
    tickformat: '.0g',
    minorloglabels: 'none',
    minor: {
      ticks: '',
      ticklen: 0,
    },
  };
}

/** Hide y tick labels whose bounding boxes overlap (fallback for crowded log-e axis). */
function thinEccentricityLogYTicks(el) {
  if (!el || plotlyState.y !== 'e' || plotlyState.scaleY !== 'log') return;
  var nodes = Array.prototype.slice.call(el.querySelectorAll('.ytick text'));
  if (nodes.length < 2) return;
  nodes.sort(function(a, b) {
    return a.getBoundingClientRect().top - b.getBoundingClientRect().top;
  });
  var lastBottom = -Infinity;
  nodes.forEach(function(node) {
    var rect = node.getBoundingClientRect();
    if (rect.top < lastBottom - 1) {
      node.style.visibility = 'hidden';
    } else {
      node.style.visibility = '';
      lastBottom = rect.bottom;
    }
  });
}

function bindEccentricityLogYTickThinning(el) {
  if (!el || el._catnoirEccLogYTicksBound) return;
  el._catnoirEccLogYTicksBound = true;
  el.on('plotly_afterplot', function() {
    thinEccentricityLogYTicks(el);
  });
}

function getFilteredData() {
  var data = BlackHoleData;

  if (plotlyState.confirmedOnly) {
    data = data.filter(function(d) { return d.Confirmed; });
  }

  return data.filter(function(d) {
    var type = d.Type || '';
    return plotlyState.types[type] === true;
  });
}

function buildPlotlyTraces(data) {
  function getFieldValueForPlot(field) {
    if (!field) return null;
    if (typeof field.value === 'number' && Number.isFinite(field.value)) return field.value;
    if (field.type !== 'u' || !field.uncertainty) return null;
    var lower = field.uncertainty.down;
    var upper = field.uncertainty.up;
    if (typeof lower !== 'number' || typeof upper !== 'number') return null;
    if (!Number.isFinite(lower) || !Number.isFinite(upper)) return null;
    return (lower + upper) / 2;
  }

  function getFieldUncertainty(field) {
    if (!field || !field.uncertainty) return null;
    var center = getFieldValueForPlot(field);
    if (typeof center !== 'number' || !Number.isFinite(center)) return null;
    var up = field.uncertainty.up;
    var down = field.uncertainty.down;
    if (typeof up !== 'number' || typeof down !== 'number') return null;
    if (!Number.isFinite(up) || !Number.isFinite(down)) return null;

    if (field.type === 'u') {
      var lower = down;
      var upper = up;
      var plus = upper - center;
      var minus = center - lower;
      if (!Number.isFinite(plus) || !Number.isFinite(minus)) return null;
      if (plus < 0 || minus < 0) return null;
      return { plus: plus, minus: minus, uniform: true, lower: lower, upper: upper };
    }

    return { plus: up, minus: down, uniform: false };
  }

  var groups = {};
  var uniformXSegments = {};
  var uniformYSegments = {};
  var regularXSegments = {};
  var regularYSegments = {};

  data.forEach(function(d) {
    var xField = d[plotlyState.x];
    var yField = d[plotlyState.y];
    if (!xField || !yField) return;

    var xVal = getFieldValueForPlot(xField);
    var yVal = getFieldValueForPlot(yField);
    if (xVal == null || yVal == null) return;
    if (typeof xVal !== 'number' || typeof yVal !== 'number') return;

    var xUnc = getFieldUncertainty(xField);
    var yUnc = getFieldUncertainty(yField);
    var xIsUniform = xField.type === 'u';
    var yIsUniform = yField.type === 'u';

    var type = d.Type || '';
    // Draw central marker unless both plotted coordinates are uniform.
    // If both are uniform, represent the system only by interval segments.
    if (!(xIsUniform && yIsUniform)) {
      if (!groups[type]) {
        groups[type] = {
          x: [],
          y: [],
          names: [],
        xMath: [],
        yMath: [],
          xPlus: [],
          xMinus: [],
          yPlus: [],
          yMinus: [],
          hasXErr: false,
          hasYErr: false,
        };
      }
      groups[type].x.push(xVal);
      groups[type].y.push(yVal);
      groups[type].names.push(d.name);
      groups[type].xMath.push(formatFieldMath(xField));
      groups[type].yMath.push(formatFieldMath(yField));
      groups[type].xPlus.push(xUnc ? xUnc.plus : 0);
      groups[type].xMinus.push(xUnc ? xUnc.minus : 0);
      groups[type].yPlus.push(yUnc ? yUnc.plus : 0);
      groups[type].yMinus.push(yUnc ? yUnc.minus : 0);
      groups[type].hasXErr = groups[type].hasXErr || !!xUnc;
      groups[type].hasYErr = groups[type].hasYErr || !!yUnc;
    }

    if (xUnc && xUnc.uniform) {
      if (!uniformXSegments[type]) uniformXSegments[type] = { x: [], y: [] };
      uniformXSegments[type].x.push(xUnc.lower, xUnc.upper, null);
      uniformXSegments[type].y.push(yVal, yVal, null);
    } else if (xUnc) {
      if (!regularXSegments[type]) regularXSegments[type] = { x: [], y: [] };
      regularXSegments[type].x.push(xVal - xUnc.minus, xVal + xUnc.plus, null);
      regularXSegments[type].y.push(yVal, yVal, null);
    }
    if (yUnc && yUnc.uniform) {
      if (!uniformYSegments[type]) uniformYSegments[type] = { x: [], y: [] };
      uniformYSegments[type].x.push(xVal, xVal, null);
      uniformYSegments[type].y.push(yUnc.lower, yUnc.upper, null);
    } else if (yUnc) {
      if (!regularYSegments[type]) regularYSegments[type] = { x: [], y: [] };
      regularYSegments[type].x.push(xVal, xVal, null);
      regularYSegments[type].y.push(yVal - yUnc.minus, yVal + yUnc.plus, null);
    }
  });

  var traces = [];
  var useDarkTheme = (typeof isDarkTheme === 'function' ? isDarkTheme() : localStorage.getItem('catnoir-ui-theme') !== 'theme-light');
  var allTypes = new Set(
    Object.keys(groups)
      .concat(Object.keys(regularXSegments))
      .concat(Object.keys(regularYSegments))
      .concat(Object.keys(uniformXSegments))
      .concat(Object.keys(uniformYSegments))
  );

  var errorBarStyle = {
    color: 'rgba(153, 153, 153, 0.85)',
    thickness: 1.7,
    width: 3,
  };

  Array.from(allTypes).forEach(function(type) {
    var g = groups[type];
    var color = getTypeColors()[type] || '#c084fc';
    if (g && g.x.length) {
      if (g.hasXErr || g.hasYErr) {
        traces.push({
          x: g.x,
          y: g.y,
          mode: 'markers',
          type: 'scatter',
          showlegend: false,
          hoverinfo: 'skip',
          marker: { opacity: 0, size: 1 },
          error_x: {
            type: 'data',
            symmetric: false,
            array: g.xPlus,
            arrayminus: g.xMinus,
            visible: g.hasXErr,
            color: errorBarStyle.color,
            thickness: errorBarStyle.thickness,
            width: errorBarStyle.width,
          },
          error_y: {
            type: 'data',
            symmetric: false,
            array: g.yPlus,
            arrayminus: g.yMinus,
            visible: g.hasYErr,
            color: errorBarStyle.color,
            thickness: errorBarStyle.thickness,
            width: errorBarStyle.width,
          },
        });
      }
    }

    if (regularXSegments[type] && regularXSegments[type].x.length) {
      traces.push({
        x: regularXSegments[type].x,
        y: regularXSegments[type].y,
        mode: 'lines',
        type: 'scatter',
        showlegend: false,
        hoverinfo: 'skip',
        line: {
          color: 'rgba(153, 153, 153, 0.85)',
          width: 1.7,
          dash: 'solid',
        },
        opacity: 0.9,
      });
    }

    if (regularYSegments[type] && regularYSegments[type].x.length) {
      traces.push({
        x: regularYSegments[type].x,
        y: regularYSegments[type].y,
        mode: 'lines',
        type: 'scatter',
        showlegend: false,
        hoverinfo: 'skip',
        line: {
          color: 'rgba(153, 153, 153, 0.85)',
          width: 1.7,
          dash: 'solid',
        },
        opacity: 0.9,
      });
    }

    if (uniformXSegments[type] && uniformXSegments[type].x.length) {
      traces.push({
        x: uniformXSegments[type].x,
        y: uniformXSegments[type].y,
        mode: 'lines',
        type: 'scatter',
        showlegend: false,
        hoverinfo: 'skip',
        line: {
          color: color,
          width: 1.7,
          dash: 'solid',
        },
        opacity: 0.9,
      });
    }

    if (uniformYSegments[type] && uniformYSegments[type].x.length) {
      traces.push({
        x: uniformYSegments[type].x,
        y: uniformYSegments[type].y,
        mode: 'lines',
        type: 'scatter',
        showlegend: false,
        hoverinfo: 'skip',
        line: {
          color: color,
          width: 1.7,
          dash: 'solid',
        },
        opacity: 0.9,
      });
    }

    if (g && g.x.length) {
      traces.push({
        x: g.x,
        y: g.y,
        text: g.names,
        customdata: g.xMath.map(function(v, i) { return [v, g.yMath[i]]; }),
        mode: 'markers',
        type: 'scatter',
        name: typeLabels[type] || type || 'Other',
        marker: {
          color: color,
          size: 11,
          opacity: 0.92,
          line: { width: 1.25, color: 'rgba(0,0,0,0.35)' },
        },
        hoverlabel: {
          bgcolor: useDarkTheme ? '#fffdf8' : '#1a1814',
          bordercolor: color,
          font: {
            color: useDarkTheme ? '#141210' : '#f8f4ec',
            family: 'Source Sans 3, system-ui, sans-serif',
            size: 16,
          },
          align: 'left',
        },
        hovertemplate:
          '<b>%{text}</b><br>' +
          '%{fullData.name}<br>' +
          buildHoverLabel(plotlyState.x) + ': %{customdata[0]}<br>' +
          buildHoverLabel(plotlyState.y) + ': %{customdata[1]}' +
          '<extra></extra>',
      });
    }
  });

  return traces;
}

function getPlotlyEmptyAnnotation() {
  var isDark = (typeof isDarkTheme === 'function' ? isDarkTheme() : localStorage.getItem('catnoir-ui-theme') !== 'theme-light');
  var fontColor = isDark ? '#e8e2d9' : '#1a1814';
  return {
    text: 'No systems match the current filters.',
    xref: 'paper',
    yref: 'paper',
    x: 0.5,
    y: 0.5,
    showarrow: false,
    font: { size: 18, color: fontColor, family: 'Source Sans 3, sans-serif' },
  };
}

var plotlyEmptyTrace = {
  type: 'scatter',
  x: [null],
  y: [null],
  mode: 'markers',
  marker: { opacity: 0, size: 1 },
  showlegend: false,
  hoverinfo: 'skip',
};

function getPlotlyLayout() {
  var isDark = (typeof isDarkTheme === 'function' ? isDarkTheme() : localStorage.getItem('catnoir-ui-theme') !== 'theme-light');

  var bgColor = isDark ? '#0d1117' : '#f2eee4';
  var paperColor = isDark ? '#0d1117' : '#f2eee4';
  var fontColor = isDark ? '#e8e2d9' : '#12100c';
  var gridColor = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(18,16,12,0.2)';

  // Default hover styling (marker traces set their own border = system type color).
  var hoverlabelDefaults = {
    align: 'left',
    namelength: -1,
    font: {
      family: 'Source Sans 3, system-ui, sans-serif',
      size: 16,
    },
  };

  // Log axes: D2 = 1–2–5–10 grid; exponentformat not 'power' (avoids 10^n row).
  // 'complete' on minor ticks prints every value (0.002, 0.003, …) → unreadable on
  // shallow ranges (e.g. eccentricity). Use 'small digits' on x: only 2 and 5 between decades.
  var logTickAttrsCommon = {
    dtick: 'D2',
    tickmode: 'auto',
    exponentformat: 'none',
    tickformat: '.9~g',
  };
  var logTickAttrsX = Object.assign({}, logTickAttrsCommon, {
    minorloglabels: 'small digits',
  });

  // Eccentricity is in [0, 1). On a log axis, 'complete' minor labels crowd the axis;
  // hide them for e while keeping the user’s log/linear scale choice.
  var xIsEccentricity = plotlyState.x === 'e';
  var yIsEccentricity = plotlyState.y === 'e';
  var xAxisType = xIsEccentricity ? 'linear' : plotlyState.scaleX;
  var yAxisType = plotlyState.scaleY;
  var xIsLog = xAxisType === 'log';
  var yIsLog = yAxisType === 'log';

  // e on log y: do not inherit D2/auto ticks — use explicit decade tickvals only.
  var logTickAttrsYForField = yIsEccentricity && yIsLog
    ? getEccentricityLogYAxisAttrs()
    : Object.assign({}, logTickAttrsCommon, { minorloglabels: 'complete' });

  var linearEccentricityAttrs = {
    tickformat: '.2f',
    dtick: 0.1,
    rangemode: 'tozero',
  };

  var axisBase = {
    showline: true,
    linecolor: fontColor,
    linewidth: 1.5,
    ticks: 'outside',
    ticklen: 5,
    tickwidth: 1,
    tickcolor: fontColor,
    gridcolor: gridColor,
    zerolinecolor: gridColor,
    color: fontColor,
    tickfont: { size: 18 },
  };

  return {
    xaxis: Object.assign({}, axisBase, {
      title: plotlyAxisTitle(plotlyState.x, 8, 19),
      type: xAxisType,
      automargin: true,
    },
      xIsLog ? logTickAttrsX : {},
      xIsEccentricity ? linearEccentricityAttrs : {}),
    yaxis: Object.assign({}, axisBase, {
      title: plotlyAxisTitle(plotlyState.y, 32, 20),
      type: yAxisType,
      automargin: true,
      ticklabelstandoff: 6,
    }, yIsLog ? logTickAttrsYForField : {},
      yIsEccentricity && !yIsLog ? linearEccentricityAttrs : {}),
    plot_bgcolor: bgColor,
    paper_bgcolor: paperColor,
    font: { color: fontColor, family: 'inherit', size: 16 },
    legend: {
      orientation: 'h',
      yanchor: 'bottom',
      y: 1.02,
      xanchor: 'center',
      x: 0.5,
      font: { color: fontColor, size: 15 },
    },
    margin: plotlyLayoutMargins(yIsLog, plotlyState.y),
    autosize: true,
    hovermode: 'closest',
    hoverdistance: 44,
    hoverlabel: hoverlabelDefaults,
  };
}

var plotlyConfig = {
  responsive: true,
  displaylogo: false,
  modeBarButtonsToRemove: ['select2d', 'lasso2d'],
};

function schedulePlotlyResize(el) {
  if (!el || typeof Plotly === 'undefined') return;
  requestAnimationFrame(function() {
    requestAnimationFrame(function() {
      if (el.classList && el.classList.contains('js-plotly-plot')) {
        Plotly.Plots.resize(el);
      }
    });
  });
}

function applyPlotlyContainerSize(layout, el) {
  if (!el) return layout;
  var rect = el.getBoundingClientRect();
  var height = rect.height || el.offsetHeight;
  var width = rect.width || el.offsetWidth;
  if (height > 0) layout.height = height;
  if (width > 0) layout.width = width;
  return layout;
}

function syncPlotlyScaleButtonUI() {
  var group = document.getElementById('plotly-scale-btns');
  if (!group) return;
  var sx = plotlyState.scaleX;
  var sy = plotlyState.scaleY;
  group.querySelectorAll('button').forEach(function(btn) {
    var match = btn.dataset.sx === sx && btn.dataset.sy === sy;
    btn.classList.toggle('active', match);
  });
}

/** True when MathJax can typeset (Plotly $...$ axis titles need this). */
function isPlotMathJaxReady() {
  var mj = window.MathJax;
  return !!(mj && (mj.typesetPromise || mj.typeset));
}

/** After the first wait (ready or timed out), never defer again — avoids a loop if CDN fails. */
var plotMathJaxWaitDone = false;

/**
 * Defer plot draw until MathJax is ready so axis titles are not left as raw $...$.
 * Returns true if the call was deferred.
 */
function deferPlotForMathJax(retryFn) {
  if (plotMathJaxWaitDone || isPlotMathJaxReady()) {
    plotMathJaxWaitDone = true;
    return false;
  }
  if (typeof whenMathJaxReady !== 'function') {
    plotMathJaxWaitDone = true;
    return false;
  }
  whenMathJaxReady(function() {
    plotMathJaxWaitDone = true;
    retryFn();
  });
  return true;
}

function buildPlotlyPlot() {
  if (deferPlotForMathJax(buildPlotlyPlot)) return;

  var el = document.getElementById('plotly-chart');
  if (!el) return;
  if (typeof Plotly === 'undefined') {
    console.error('CatNoir: Plotly library is not loaded.');
    return;
  }

  var data = getFilteredData();
  var traces = buildPlotlyTraces(data);
  var layout = applyPlotlyContainerSize(getPlotlyLayout(), el);

  if (traces.length === 0) {
    layout.annotations = [getPlotlyEmptyAnnotation()];
    traces = [plotlyEmptyTrace];
  } else {
    layout.annotations = [];
  }

  function afterPlot() {
    bindPlotlyHoverMathJax(el);
    bindPlotlyCompactSciTicks(el);
    bindEccentricityLogYTickThinning(el);
    scheduleCompactSciTickLabels(el);
    syncPlotlyScaleButtonUI();
    schedulePlotlyResize(el);
  }

  var plotted = Plotly.newPlot(el, traces, layout, plotlyConfig);
  if (plotted && typeof plotted.then === 'function') {
    plotted.then(afterPlot).catch(function(err) {
      console.error('CatNoir: Plotly.newPlot failed.', err);
    });
    return;
  }
  afterPlot();
}

function updatePlotlyPlot() {
  if (deferPlotForMathJax(updatePlotlyPlot)) return;

  var el = document.getElementById('plotly-chart');
  if (!el) return;
  if (typeof Plotly === 'undefined') {
    console.error('CatNoir: Plotly library is not loaded.');
    return;
  }

  var data = getFilteredData();
  var traces = buildPlotlyTraces(data);
  var layout = applyPlotlyContainerSize(getPlotlyLayout(), el);

  if (traces.length === 0) {
    layout.annotations = [getPlotlyEmptyAnnotation()];
    traces = [plotlyEmptyTrace];
  } else {
    layout.annotations = [];
  }

  function afterPlot() {
    bindPlotlyHoverMathJax(el);
    bindPlotlyCompactSciTicks(el);
    bindEccentricityLogYTickThinning(el);
    scheduleCompactSciTickLabels(el);
    syncPlotlyScaleButtonUI();
    schedulePlotlyResize(el);
  }

  var updated = Plotly.react(el, traces, layout, plotlyConfig);
  if (updated && typeof updated.then === 'function') {
    updated.then(afterPlot).catch(function(err) {
      console.error('CatNoir: Plotly.react failed.', err);
    });
    return;
  }
  afterPlot();
}

function ensureLinearScaleForEccentricity() {
  // e on the x-axis only spans [0, 1); log there is not meaningful — keep linear x.
  if (plotlyState.x === 'e' && plotlyState.scaleX === 'log') {
    plotlyState.scaleX = 'linear';
  }
}

function setPlotlyAxis(axis, value) {
  plotlyState[axis] = value;
  ensureLinearScaleForEccentricity();
  updatePlotlyPlot();
}

function setPlotlyScale(scaleKey, value) {
  plotlyState[scaleKey] = value;
  ensureLinearScaleForEccentricity();
  updatePlotlyPlot();
}

function togglePlotlyType(type, checked) {
  plotlyState.types[type] = checked;
  if (typeof refreshLinkedPlots === 'function') {
    refreshLinkedPlots();
  } else {
    updatePlotlyPlot();
  }
}

function setPlotlyConfirmed(confirmedOnly) {
  plotlyState.confirmedOnly = confirmedOnly;
  if (typeof refreshLinkedPlots === 'function') {
    refreshLinkedPlots();
  } else {
    updatePlotlyPlot();
  }
}
