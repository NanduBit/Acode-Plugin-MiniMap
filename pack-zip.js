const path = require('path');
const fs = require('fs');
const jszip = require('jszip');

const iconFile = path.join(__dirname, 'icon.png');
const pluginJSON = path.join(__dirname, 'plugin.json');
const licenseFile = path.join(__dirname, 'LICENSE');
const noticeFile = path.join(__dirname, 'NOTICE');
const distFolder = path.join(__dirname, 'dist');
let readmeDotMd = path.join(__dirname, 'readme.md');
let changelogDotMd = path.join(__dirname, 'changelogs.md');

if (!fs.existsSync(readmeDotMd)) {
  readmeDotMd = path.join(__dirname, 'README.md');
}

function addIfExists(zip, name, filePath) {
  if (fs.existsSync(filePath)) {
    zip.file(name, fs.readFileSync(filePath));
  } else {
    console.warn(`Skipping missing file: ${path.basename(filePath)}`);
  }
}

// create zip file of dist folder
const zip = new jszip();

addIfExists(zip, 'icon.png', iconFile);
addIfExists(zip, 'plugin.json', pluginJSON);
addIfExists(zip, 'LICENSE', licenseFile);
addIfExists(zip, 'NOTICE', noticeFile);

if (readmeDotMd && fs.existsSync(readmeDotMd)) {
  zip.file('readme.md', fs.readFileSync(readmeDotMd));
}
if (changelogDotMd && fs.existsSync(changelogDotMd)) {
  zip.file('changelogs.md', fs.readFileSync(changelogDotMd));
}

if (fs.existsSync(distFolder)) {
  loadFile('', distFolder);
} else {
  console.warn('Skipping missing dist folder.');
}

zip
  .generateNodeStream({ type: 'nodebuffer', streamFiles: true })
  .pipe(fs.createWriteStream(path.join(__dirname, 'plugin.zip')))
  .on('finish', () => {
    console.log('Plugin plugin.zip written.');
  });

function loadFile(root, folder) {
  const distFiles = fs.readdirSync(folder);
  distFiles.forEach((file) => {
    const stat = fs.statSync(path.join(folder, file));

    if (stat.isDirectory()) {
      zip.folder(file);
      loadFile(path.join(root, file), path.join(folder, file));
      return;
    }

    if (!/LICENSE.txt/.test(file)) {
      zip.file(path.join(root, file), fs.readFileSync(path.join(folder, file)));
    }
  });
}
