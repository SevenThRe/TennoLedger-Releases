import './layoutCorrections.css';
import {useEscapeHandler} from './escapeStack';

const FOUNDRY_CATEGORIES:readonly (readonly [id:string,zh:string,en:string,icon:string,titleEn?:string])[]=[
 ['all','全部','All','infinity.png'],
 ['warframe','战甲','Warframe','warframe.png'],
 ['primary','主武器','Primary','primary.png'],
 ['secondary','副武器','Secondary','pistol.png'],
 ['melee','近战','Melee','melee.png'],
 ['modular','模块化','Modular','Modular.png'],
 ['amp','增幅器','Amps','tenno.webp','Operator Amps'],
 ['archwing','Archwing','Arch','arch.png','Archwing'],
 ['pet','同伴','Companions','companion.png'],
];

export default function FoundryCategories({category,onChange,en}:{category:string;onChange:(id:string)=>void;en:boolean}){
 useEscapeHandler(false,()=>false);

 return (
  <div className="categoryTabs foundryCategories" role="toolbar" aria-label={en?'Foundry categories':'铸造厂分类'}>
   {FOUNDRY_CATEGORIES.map(([id,zh,labelEn,icon,titleEn])=>{
    const label=en?labelEn:zh;
    const active=category===id;
    return (
     <button
      key={id}
      type="button"
      aria-pressed={active}
      title={en?(titleEn??labelEn):zh}
      className={active?'selected':undefined}
      onClick={()=>onChange(id)}
     >
      <img src={'/reference/ui/'+icon} alt=""/>
      {label}
     </button>
    );
   })}
  </div>
 );
}
