import {analyticsPieData,analyticsPieRadius} from './analyticsPie';
import {useEffect,useRef} from 'react';
import * as echarts from './echartsLite';
import {useMotion} from './MotionProvider';
import {chartAnimationConfig} from './motionModel';
export default function MarketCategoryPie({rows,zh}:{rows:{type:string;value:number}[];zh:boolean}){
 const ref=useRef<HTMLDivElement>(null);
 const chartRef=useRef<echarts.ECharts|null>(null);
 const motion=useMotion();
 useEffect(()=>{
  const el=ref.current;
  if(!el)return;
  const chart=echarts.init(el);
  chartRef.current=chart;
  const observer=new ResizeObserver(()=>{if(!chart.isDisposed())chart.resize();});
  observer.observe(el);
  return()=>{
   observer.disconnect();
   chartRef.current=null;
   if(!chart.isDisposed())chart.dispose();
  };
 },[]);
 useEffect(()=>{
  const chart=chartRef.current;
  if(!chart||chart.isDisposed())return;
  const labels:Record<string,string>=zh?{riven:'未揭示紫卡',prime:'Prime 部件',set:'套装',arcane:'赋能',mod:'模组',relic:'遗物',other:'其他'}:{riven:'Riven (Veiled)',prime:'Prime part',set:'Set',arcane:'Arcane',mod:'Mod',relic:'Relic',other:'Other'};
  chart.setOption({...chartAnimationConfig(motion),tooltip:{trigger:'item',confine:true},series:[{type:'pie',radius:analyticsPieRadius,label:{show:false},stillShowZeroSum:false,data:analyticsPieData(rows.map(row=>({...row,name:labels[row.type]??row.type})))}]},{notMerge:true});
 },[rows,zh,motion.reduced,motion.config.chartAnimations,motion.config.speed]);
 return <div className="tradeStatementPie" ref={ref} role="img" aria-label={zh?'全市场类别占比':'Whole market category proportions'}/>;
}
