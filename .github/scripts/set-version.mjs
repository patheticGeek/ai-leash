// Ends the version in a tauri.conf.json with a build's number, for a release:
//
//   node set-version.mjs <tauri.conf.json> <build number>    0.2.0 -> 0.2.<n>
import fs from "node:fs";

const [file, number] = process.argv.slice(2);
if (!/^[1-9]\d*$/.test(number ?? "")) {
  throw new Error(`Not a build number: ${number}`);
}
const conf = JSON.parse(fs.readFileSync(file, "utf8"));
conf.version = conf.version.replace(/\d+$/, number);
fs.writeFileSync(file, `${JSON.stringify(conf, null, 2)}\n`);
console.log(conf.version);
