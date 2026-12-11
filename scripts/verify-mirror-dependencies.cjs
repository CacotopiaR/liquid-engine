const fs = require('node:fs');
const path = require('node:path');
const root = fs.realpathSync(process.cwd()).toLowerCase() + path.sep;
for (const name of ['@liquid/core','@liquid/state','@liquid/types','react-native','expo','expo-sharing','expo-document-picker','expo-file-system','@react-native/gradle-plugin']) {
  const file = fs.realpathSync(require.resolve(name + '/package.json', { paths: [process.cwd()] }));
  if (!file.toLowerCase().startsWith(root)) throw new Error(name + ' resolves outside mirror: ' + file);
  console.log(name + ' => ' + file);
}
