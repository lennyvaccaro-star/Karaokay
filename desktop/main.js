// Karaokay pour Mac · concept de Lenny Vaccaro · © 2026 Lenny Vaccaro
// Ouvre le jeu en ligne dans une fenêtre dédiée, avec un bloqueur de pubs intégré.
const { app, BrowserWindow, session, shell, systemPreferences, Menu } = require('electron');
const path = require('path');

const APP_URL = 'https://lennyvaccaro-star.github.io/Karaokay/';
app.setName('Karaokay');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

async function setupBlocker(ses) {
  // Listes de filtres pubs + pisteurs (Ghostery), appliquées à tout ce que charge l'appli.
  try {
    const { ElectronBlocker } = require('@ghostery/adblocker-electron');
    const fetch = require('cross-fetch');
    const blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch);
    blocker.enableBlockingInSession(ses);
  } catch (e) {
    console.error('Bloqueur indisponible :', e);
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 560,
    title: 'Karaokay',
    backgroundColor: '#f6f1e7',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegrationInSubFrames: true, // le module anti-pub doit aussi tourner dans le lecteur YouTube
      contextIsolation: true,
      sandbox: false,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false,
    },
  });
  // liens externes (console Google, etc.) dans le navigateur par défaut
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(APP_URL)) { e.preventDefault(); shell.openExternal(url); }
  });
  win.loadURL(APP_URL);
  return win;
}

app.whenReady().then(async () => {
  const ses = session.defaultSession;
  // micro, plein écran, presse-papiers, écran allumé : autorisés pour le jeu
  const allowed = new Set(['media', 'fullscreen', 'clipboard-sanitized-write', 'clipboard-read', 'wakeLock', 'audioCapture']);
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(allowed.has(perm)));
  ses.setPermissionCheckHandler((wc, perm) => allowed.has(perm));
  if (process.platform === 'darwin') { try { await systemPreferences.askForMediaAccess('microphone'); } catch {} }

  await setupBlocker(ses);

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Karaokay', submenu: [
      { role: 'about', label: 'À propos de Karaokay' },
      { type: 'separator' },
      { role: 'hide', label: 'Masquer Karaokay' },
      { role: 'quit', label: 'Quitter Karaokay' },
    ] },
    { label: 'Édition', submenu: [
      { role: 'undo', label: 'Annuler' }, { role: 'redo', label: 'Rétablir' }, { type: 'separator' },
      { role: 'cut', label: 'Couper' }, { role: 'copy', label: 'Copier' }, { role: 'paste', label: 'Coller' }, { role: 'selectAll', label: 'Tout sélectionner' },
    ] },
    { label: 'Présentation', submenu: [
      { role: 'reload', label: 'Recharger' }, { role: 'togglefullscreen', label: 'Plein écran' },
      { role: 'resetZoom', label: 'Taille réelle' }, { role: 'zoomIn', label: 'Zoom avant' }, { role: 'zoomOut', label: 'Zoom arrière' },
    ] },
    { label: 'Fenêtre', submenu: [{ role: 'minimize', label: 'Réduire' }, { role: 'close', label: 'Fermer' }] },
  ]));
  app.setAboutPanelOptions({
    applicationName: 'Karaokay',
    applicationVersion: app.getVersion(),
    copyright: 'Concept imaginé et créé par Lenny Vaccaro · © 2026 Lenny Vaccaro. Tous droits réservés.',
  });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
