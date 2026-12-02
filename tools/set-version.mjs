import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),version=process.argv[2];
if(!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version??''))throw Error('Usage: node tools/set-version.mjs MAJOR.MINOR.PATCH');
async function writeIfChanged(target,nextText){
 const current=await readFile(target,'utf8');
 if(current===nextText)return false;
 await writeFile(target,nextText);
 return true;
}
let changed=0;
for(const file of ['desktop/package.json','desktop/package-lock.json','desktop/src-tauri/tauri.conf.json']){
 const target=path.join(root,file),raw=await readFile(target,'utf8'),value=JSON.parse(raw);value.version=version;
 if(file.endsWith('package-lock.json'))value.packages[''].version=version;
 const eol=raw.includes('\r\n')?'\r\n':'\n';
 const nextText=JSON.stringify(value,null,2).replace(/\n/g,eol)+eol;
 if(await writeIfChanged(target,nextText))changed+=1;
}
for(const file of ['desktop/src-tauri/Cargo.toml','desktop/src-tauri/Cargo.lock']){
 const target=path.join(root,file),text=await readFile(target,'utf8');
 const pattern=file.endsWith('Cargo.toml')?/(\[package\]\s*name\s*=\s*"myframe-desktop"\s*version\s*=\s*")[^"]+("?)/:/(\[\[package\]\]\s*name\s*=\s*"myframe-desktop"\s*version\s*=\s*")[^"]+("?)/;
 if(!pattern.test(text))throw Error('Desktop version entry missing: '+file);
 const nextText=text.replace(pattern,(_,prefix,suffix)=>prefix+version+suffix);
 if(await writeIfChanged(target,nextText))changed+=1;
}
console.log(changed?`Desktop source versions set to ${version} (${changed} files updated)`:`Desktop source versions already at ${version}`);
