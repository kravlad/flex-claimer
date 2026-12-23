// Reading of the preferences this browser stores for the driver; app.js holds the object and writes it back. Web APIs
// are read from root at call time so tests can replace them. Needs templating.js and own-templates.js.
(root => {
  'use strict';

  // The preferences stored as JSON under storageKey. A damaged or unexpected value is left out, and storage that is
  // empty or unavailable gives only an empty list of own templates.
  function read(storageKey, {builtins, translationConfig}) {
    const preferences = {ownTemplates: []};
    try {
      const saved = JSON.parse(root.localStorage.getItem(storageKey) || 'null');
      if (saved && typeof saved === 'object') {
        preferences.ownTemplates = root.FlexOwnTemplates.parse(saved.ownTemplates, builtins);
        if (typeof saved.name === 'string') preferences.name = saved.name;
        if (saved.language === 'en' || saved.language === 'ru') preferences.language = saved.language;
        if (translationConfig.languages.includes(saved.translationLanguage)) preferences.translationLanguage = saved.translationLanguage;
        if (saved.addresses && typeof saved.addresses === 'object') {
          preferences.addresses = {};
          if (typeof saved.addresses.custom === 'string') preferences.addresses.custom = saved.addresses.custom.slice(0, 254);
        }
      }
    } catch {}
    return preferences;
  }

  root.FlexPreferences = {read};
})(window);
