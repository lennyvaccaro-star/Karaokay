// Tourne dans chaque cadre de la fenêtre. Dans le lecteur YouTube, installe le module anti-pub.
const { webFrame } = require('electron');
const fs = require('fs');
const path = require('path');

try {
  if (/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)) {
    const code = fs.readFileSync(path.join(__dirname, 'yt-noads.js'), 'utf8');
    webFrame.executeJavaScript(code);
  }
} catch (e) {
  console.error('Module anti-pub non chargé :', e);
}
