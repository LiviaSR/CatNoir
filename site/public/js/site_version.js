/** Fill empty [data-site-version*] placeholders (build already injects when possible). */
function applySiteVersion() {
  var needsFetch = false;
  document.querySelectorAll('[data-site-version], [data-site-version-plain]').forEach(function (el) {
    if (!el.textContent.trim()) needsFetch = true;
  });
  if (!needsFetch) return;

  fetch('/js/site_version.json')
    .then(function (res) {
      if (!res.ok) throw new Error(res.status);
      return res.json();
    })
    .then(function (data) {
      var v = data && data.version ? String(data.version) : '';
      if (!v) return;
      var label = 'v' + v;
      document.querySelectorAll('[data-site-version]').forEach(function (el) {
        if (!el.textContent.trim()) el.textContent = label;
      });
      document.querySelectorAll('[data-site-version-plain]').forEach(function (el) {
        if (!el.textContent.trim()) el.textContent = v;
      });
    })
    .catch(function () {});
}

document.addEventListener('DOMContentLoaded', applySiteVersion);
