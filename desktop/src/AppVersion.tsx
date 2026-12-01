import {useEffect,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {getVersion} from '@tauri-apps/api/app';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import type {UpdateConfiguration} from './applicationUpdate';
import metadata from '../package.json';
export default function AppVersion(){
 const {i18n}=useTranslation();
 const [version,setVersion]=useState(metadata.version);
 const [portable,setPortable]=useState(false);
 useEffect(()=>{let alive=true;if(native){void getVersion().then(v=>{if(alive)setVersion(v);}).catch(()=>{});void invoke<UpdateConfiguration>('update_configuration').then(c=>{if(alive)setPortable(Boolean(c.portable));}).catch(()=>{});}return()=>{alive=false;};},[]);
 const mode=portable?(i18n.language.startsWith('en')?' · Portable':' · 便携版'):'';
 return <small>v{version} · Windows{mode}</small>;
}
