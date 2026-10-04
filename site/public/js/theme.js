var THEME_STORAGE_KEY = 'catnoir-ui-theme';

function getStoredTheme() {
    try {
        return localStorage.getItem(THEME_STORAGE_KEY) === 'theme-light'
            ? 'theme-light'
            : 'theme-dark';
    } catch (e) {
        return 'theme-dark';
    }
}

function isDarkTheme() {
    return getStoredTheme() !== 'theme-light';
}

// Function to set a given theme/color-scheme
function setTheme(themeName) {
    var theme = themeName === 'theme-light' ? 'theme-light' : 'theme-dark';
    try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
        // Drop legacy keys so an old light preference cannot win again
        localStorage.removeItem('catnoir-theme');
        localStorage.removeItem('theme');
    } catch (e) { /* private mode / blocked storage */ }
    document.documentElement.setAttribute('data-theme', theme);
}

function syncThemeSwitch() {
    var btn = document.getElementById('toggle-theme-button');
    if (!btn) return;
    var isDark = isDarkTheme();
    btn.setAttribute('aria-checked', isDark ? 'true' : 'false');
    btn.classList.toggle('theme-switch--dark', isDark);
    btn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
}

function toggleTheme() {
    if (isDarkTheme()) {
        setTheme('theme-light');
    } else {
        setTheme('theme-dark');
    }
    syncThemeSwitch();
    if (typeof refreshLinkedPlots === 'function') {
        refreshLinkedPlots();
    } else {
        if (typeof updatePlotlyPlot === 'function') updatePlotlyPlot();
        if (typeof updateSkyMapPlot === 'function') updateSkyMapPlot();
    }
}

(function () {
    try {
        // Ignore legacy sticky light prefs; dark is the site default.
        localStorage.removeItem('catnoir-theme');
        localStorage.removeItem('theme');
    } catch (e) { /* private mode / blocked storage */ }
    setTheme(getStoredTheme());
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', syncThemeSwitch);
    } else {
        syncThemeSwitch();
    }
})();
