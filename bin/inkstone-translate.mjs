#!/usr/bin/env node
import {readFileSync,copyFileSync,constants} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const entry=resolve(root,'发布文件','Inkstone-Translate.html');
const opts=process.argv.slice(2);
function main(){
  if(opts.length>1||!['--verify','--export','--help','--version',undefined].includes(opts[0])){
    console.error('Run inkstone-translate --help');return 2;
  }
  if(opts[0]==='--version'){console.log(JSON.parse(readFileSync(resolve(root,'package.json'),'utf8')).version);return 0}
  if(opts[0]==='--help'){
    console.log('inkstone-translate  打开 HTML 入口 / Open the HTML launcher on Windows x64\n--verify  检查文件 / Check the bundled file\n--export  将 HTML 复制到当前目录 / Copy HTML to this folder\n--version  显示版本 / Show version');
    return 0;
  }
  const expected=readFileSync(resolve(root,'SHA256SUMS.txt'),'utf8').trim().split(/\s+/)[0];
  if(createHash('sha256').update(readFileSync(entry)).digest('hex')!==expected)throw Error('HTML integrity check failed');
  if(opts[0]==='--verify'){console.log('Inkstone Translate HTML SHA-256 OK',expected);return 0}
  if(opts[0]==='--export'){
    const output=resolve('Inkstone-Translate.html');
    copyFileSync(entry,output,constants.COPYFILE_EXCL);
    console.log(output);return 0;
  }
  if(process.platform!=='win32'||process.arch!=='x64')throw Error('Windows x64 required');
  console.log('砚台译稿 · 在浏览器中保存并核对通信桥，然后手动启动。');
  console.log(entry);
  const r=spawnSync(resolve(process.env.SystemRoot,'explorer.exe'),[entry],{windowsHide:true,stdio:'ignore'});
  if(r.error)throw r.error;
  return 0;
}
try{process.exitCode=main()}catch(e){console.error('Inkstone Translate:',e.message);process.exitCode=1}
