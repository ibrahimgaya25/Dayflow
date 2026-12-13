const fs = require('node:fs');
const crypto = require('node:crypto');
let page = fs.readFileSync('../index.html', 'utf8');

function replaceOnce(source, replacement) {
  if (page.split(source).length !== 2) throw new Error('DayFlow bundle anchor changed: ' + source);
  page = page.replace(source, () => replacement);
}

// Only replace integration points. Screens, styling and local storage come from the site.
replaceOnce('<script>\n(function(){\n', '<script>\n(function(){\n' + fs.readFileSync('adapter.js', 'utf8') + '\n');
replaceOnce('  queuePushSync();\n  if (cloud.ref', '  androidSync();\n  if (cloud.ref');
replaceOnce("const hosted = !window.claude && /^https?:$/.test(location.protocol);", 'const hosted = false;');
replaceOnce("const saveTimer = () => timer ? lsSet(LST, timer) : lsDel(LST);",
  'const saveTimer = () => { if (timer) lsSet(LST, timer); else lsDel(LST); androidSync(); };');
replaceOnce("  return '<div class=\"set-group\" id=\"setNotifications\"><h3>Notifications</h3><p class=\"note\">' + status + '</p>' + action + pushSettings() + '</div>';",
  '  return androidNotificationSettings();');
replaceOnce('async function doExport(){',
  "async function doExport(){ AndroidDayFlow.exportBackup(JSON.stringify(exportPayload(), null, 2), today()); }\nasync function browserExport(){");
replaceOnce("if (b.dataset.x === 'file') return $('#impFile').click();",
  "if (b.dataset.x === 'file') return AndroidDayFlow.importBackup();");
replaceOnce('initCloud();\nwindow.addEventListener', 'androidSync();\nwindow.addEventListener');
const script = page.match(/<script>([\s\S]*?)<\/script>/)[1];
const hash = crypto.createHash('sha256').update(script).digest('base64');
replaceOnce('<meta charset="utf-8">', '<meta charset="utf-8">\n' +
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'sha256-' + hash +
  '\'; style-src \'unsafe-inline\'; font-src \'self\'; img-src \'self\' data:; frame-src \'none\'; base-uri \'none\'; form-action \'none\'">');
page = page.replace(/<link [^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>\n/g, '');
{
  for (const name of ['font-dm-sans.woff2','font-outfit.woff2','DM-Sans-OFL.txt','Outfit-OFL.txt'])
    fs.copyFileSync('fonts/' + name, 'build/assets/' + name);
  replaceOnce('<style>', '<style>\n' +
    '@font-face{font-family:"DM Sans";src:url(font-dm-sans.woff2) format("woff2");font-weight:400 700;font-display:swap}\n' +
    '@font-face{font-family:Outfit;src:url(font-outfit.woff2) format("woff2");font-weight:500 700;font-display:swap}');
}
fs.writeFileSync('build/assets/index.html', page);
for (const icon of ['icon-180.png', 'icon-192.png', 'icon-512.png']) fs.copyFileSync('../' + icon, 'build/assets/' + icon);
